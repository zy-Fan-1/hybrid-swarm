import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  ".cache",
]);

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".svgz",
  ".pdf", ".zip", ".tar", ".gz", ".7z", ".rar", ".jar", ".war",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".wasm", ".class", ".pyc",
  ".mp3", ".mp4", ".wav", ".avi", ".mov", ".woff", ".woff2", ".ttf", ".eot", ".otf",
  ".sqlite", ".db", ".lockb",
]);

const MAX_READ_LINES = 600;
const MAX_READ_BYTES = 48 * 1024;
const MAX_SINGLE_LINE_BYTES = 16 * 1024;
const MAX_READ_FILE_SIZE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_CMD_OUTPUT_BYTES = 16 * 1024;
const MAX_GREP_FILE_BYTES = 2 * 1024 * 1024;

const IMAGE_MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

/**
 * 按 UTF-8 字节长度安全截断字符串，避免切断多字节字符并保证总字节数不超过 maxBytes
 */
function truncateUtf8Bytes(str, maxBytes, suffix = "") {
  const input = String(str ?? "");
  if (maxBytes <= 0) return "";
  if (Buffer.byteLength(input, "utf8") <= maxBytes) return input;

  const suffixBuf = Buffer.from(suffix, "utf8");
  if (suffixBuf.length >= maxBytes) {
    return truncateUtf8Bytes(suffix, maxBytes, "");
  }

  const budget = maxBytes - suffixBuf.length;
  const buf = Buffer.from(input, "utf8");
  let end = Math.min(buf.length, budget);

  if (end > 0 && end < buf.length) {
    // 若切点落在 UTF-8 续字节（10xxxxxx）或未完整的多字节序列中间，向前退回至字符起始字节
    let start = end - 1;
    while (start > 0 && (buf[start] & 0xc0) === 0x80) {
      start--;
    }
    const lead = buf[start];
    let expectedLen = 1;
    if ((lead & 0x80) === 0x00) expectedLen = 1;
    else if ((lead & 0xe0) === 0xc0) expectedLen = 2;
    else if ((lead & 0xf0) === 0xe0) expectedLen = 3;
    else if ((lead & 0xf8) === 0xf0) expectedLen = 4;

    if (start + expectedLen > end) {
      end = start;
    }
  }

  return buf.subarray(0, end).toString("utf8") + suffix;
}

/**
 * 校验并解析位于 workdir 内的安全路径，严格拒绝任何越界（含 .. 与符号链接逃逸）
 */
export function resolveSafePath(workdir, inputPath = ".") {
  if (!workdir) throw new Error("workdir 不能为空");
  const resolvedRoot = fs.existsSync(workdir) ? fs.realpathSync(workdir) : path.resolve(workdir);
  const targetInput = inputPath === undefined || inputPath === null || String(inputPath).trim() === ""
    ? "."
    : String(inputPath);

  const candidate = path.isAbsolute(targetInput)
    ? path.resolve(targetInput)
    : path.resolve(resolvedRoot, targetInput);

  assertInsideRoot(resolvedRoot, candidate, targetInput);

  // 若路径本身存在，校验 realpath 防止 symlink 逃逸
  if (fs.existsSync(candidate)) {
    const realCandidate = fs.realpathSync(candidate);
    assertInsideRoot(resolvedRoot, realCandidate, targetInput);
    return { absPath: realCandidate, relPath: toPosixRelative(resolvedRoot, realCandidate) };
  }

  // 若路径尚未创建，向上寻找最近已存在的祖先目录并校验 realpath
  let ancestor = path.dirname(candidate);
  while (!fs.existsSync(ancestor)) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  if (fs.existsSync(ancestor)) {
    const realAncestor = fs.realpathSync(ancestor);
    assertInsideRoot(resolvedRoot, realAncestor, targetInput);
  }

  return { absPath: candidate, relPath: toPosixRelative(resolvedRoot, candidate) };
}

function assertInsideRoot(root, target, originalInput) {
  const rel = path.relative(root, target);
  const isOutside =
    rel === ".." ||
    rel.startsWith(`..${path.sep}`) ||
    rel.startsWith("../") ||
    path.isAbsolute(rel);

  if (isOutside) {
    throw new Error(`路径越界已被拒绝 (Path traversal rejected): "${originalInput}" 超出工作目录范围`);
  }
}

function toPosixRelative(root, absPath) {
  const rel = path.relative(root, absPath);
  if (!rel) return ".";
  return rel.split(path.sep).join("/");
}

function isBinaryBuffer(buf) {
  const checkLen = Math.min(buf.length, 4096);
  for (let i = 0; i < checkLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function listDirTool(workdir, args = {}) {
  const { absPath, relPath } = resolveSafePath(workdir, args.path || ".");
  if (!fs.existsSync(absPath)) {
    throw new Error(`目录不存在: ${relPath}`);
  }
  const stat = fs.statSync(absPath);
  if (!stat.isDirectory()) {
    throw new Error(`目标不是目录: ${relPath}`);
  }

  const maxDepth = Math.max(1, Math.min(5, Number(args.maxDepth) || 2));
  const maxEntries = 300;
  const entries = [];
  let truncated = false;

  function walk(currentAbs, depth) {
    if (entries.length >= maxEntries) {
      truncated = true;
      return;
    }
    let dirEntries;
    try {
      dirEntries = fs.readdirSync(currentAbs, { withFileTypes: true });
    } catch {
      return;
    }
    dirEntries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const ent of dirEntries) {
      if (entries.length >= maxEntries) {
        truncated = true;
        return;
      }
      if (ent.isDirectory() && IGNORED_DIRS.has(ent.name)) continue;

      const childAbs = path.join(currentAbs, ent.name);
      const childRel = toPosixRelative(fs.realpathSync(workdir), childAbs);
      if (ent.isDirectory()) {
        entries.push(`${childRel}/`);
        if (depth < maxDepth) {
          walk(childAbs, depth + 1);
        }
      } else {
        let sizeStr = "";
        try {
          const st = fs.statSync(childAbs);
          sizeStr = ` (${st.size}B)`;
        } catch {
          // ignore
        }
        entries.push(`${childRel}${sizeStr}`);
      }
    }
  }

  walk(absPath, 1);

  const header = `Directory: ${relPath} (maxDepth=${maxDepth}, entries=${entries.length}${truncated ? ", truncated" : ""})`;
  return [header, ...entries].join("\n");
}

function readFileTool(workdir, args = {}) {
  if (!args.path) throw new Error("read_file 需要提供 path 参数");
  const { absPath, relPath } = resolveSafePath(workdir, args.path);
  if (!fs.existsSync(absPath)) {
    throw new Error(`文件不存在: ${relPath}`);
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    throw new Error(`目标不是文件: ${relPath}`);
  }

  const ext = path.extname(absPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    throw new Error(`跳过二进制文件: ${relPath}`);
  }

  if (stat.size > MAX_READ_FILE_SIZE_BYTES) {
    const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
    throw new Error(
      `文件过大 (${sizeMb} MB > 20 MB)，为防止内存溢出拒绝读取: ${relPath}。请改用 grep_search 定位局部内容。`
    );
  }

  const rawBuf = fs.readFileSync(absPath);
  if (isBinaryBuffer(rawBuf)) {
    throw new Error(`文件包含二进制内容，无法按文本读取: ${relPath}`);
  }

  const text = rawBuf.toString("utf8");
  const allLines = text.split(/\r?\n/);
  const totalLines = allLines.length;

  const startLine = Math.max(1, Math.floor(Number(args.startLine) || 1));
  const requestedEnd = args.endLine ? Math.floor(Number(args.endLine)) : startLine + MAX_READ_LINES - 1;
  const endLine = Math.min(totalLines, startLine + MAX_READ_LINES - 1, Math.max(startLine, requestedEnd));

  if (startLine > totalLines) {
    return `File: ${relPath} (totalLines=${totalLines})\n[提示] 起始行 ${startLine} 超过文件总行数 ${totalLines}`;
  }

  // 为头部说明预留字节预算，确保最终返回字符串总字节数严格不超过 MAX_READ_BYTES
  const worstCaseHeader = `File: ${relPath} (lines ${startLine}-${endLine} of ${totalLines}) [达到 48KB 上限截断，可传 startLine=${endLine + 1} 继续读取]\n`;
  const headerReserve = Math.min(MAX_READ_BYTES - 1024, Buffer.byteLength(worstCaseHeader, "utf8") + 32);
  const maxBodyBytes = Math.max(1024, MAX_READ_BYTES - headerReserve);

  const linesOut = [];
  let bytesUsed = 0;
  let actualEnd = startLine - 1;
  let byteTruncated = false;

  for (let ln = startLine; ln <= endLine; ln++) {
    let formatted = `${ln}: ${allLines[ln - 1]}`;
    if (Buffer.byteLength(formatted, "utf8") > MAX_SINGLE_LINE_BYTES) {
      formatted = truncateUtf8Bytes(formatted, MAX_SINGLE_LINE_BYTES, "... [单行超长已截断]");
    }
    const sepBytes = linesOut.length > 0 ? 1 : 0;
    const lineBytes = Buffer.byteLength(formatted, "utf8") + sepBytes;

    if (bytesUsed + lineBytes > maxBodyBytes) {
      if (linesOut.length === 0) {
        const capped = truncateUtf8Bytes(formatted, maxBodyBytes, "... [单行超长已截断]");
        linesOut.push(capped);
        bytesUsed += Buffer.byteLength(capped, "utf8");
        actualEnd = ln;
      }
      byteTruncated = true;
      break;
    }

    linesOut.push(formatted);
    bytesUsed += lineBytes;
    actualEnd = ln;
  }

  const moreLines = actualEnd < totalLines;
  const note = byteTruncated
    ? ` [达到 48KB 上限截断，可传 startLine=${actualEnd + 1} 继续读取]`
    : moreLines
      ? ` [可传 startLine=${actualEnd + 1} 继续读取]`
      : "";

  const result = `File: ${relPath} (lines ${startLine}-${actualEnd} of ${totalLines})${note}\n${linesOut.join("\n")}`;
  if (Buffer.byteLength(result, "utf8") > MAX_READ_BYTES) {
    return truncateUtf8Bytes(result, MAX_READ_BYTES, "\n... [达到 48KB 上限已截断]");
  }
  return result;
}

/**
 * 沙箱化加载工作区内的图片文件，供 read_image 工具与 start_relay_worker(images) 共用
 */
export function loadWorkspaceImage(workdir, imgPath) {
  if (!imgPath || typeof imgPath !== "string" || !imgPath.trim()) {
    throw new Error("图片路径不能为空");
  }
  const { absPath, relPath } = resolveSafePath(workdir, imgPath.trim());
  if (!fs.existsSync(absPath)) {
    throw new Error(`图片文件不存在: ${relPath}`);
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    throw new Error(`目标不是文件: ${relPath}`);
  }

  const ext = path.extname(absPath).toLowerCase();
  const mimeType = IMAGE_MIME_TYPES[ext];
  if (!mimeType) {
    throw new Error(
      `不支持的图片格式 (${ext || "无扩展名"}): ${relPath}。仅支持 .png、.jpg、.jpeg、.webp、.gif`
    );
  }

  if (stat.size > MAX_IMAGE_FILE_SIZE_BYTES) {
    const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
    throw new Error(`图片文件过大 (${sizeMb} MB > 10 MB): ${relPath}`);
  }

  const buf = fs.readFileSync(absPath);
  const dataUrl = `data:${mimeType};base64,${buf.toString("base64")}`;
  return {
    relPath,
    mimeType,
    bytes: buf.length,
    dataUrl,
  };
}

function readImageTool(workdir, args = {}) {
  if (!args.path) throw new Error("read_image 需要提供 path 参数");
  const img = loadWorkspaceImage(workdir, args.path);
  const kb = (img.bytes / 1024).toFixed(1);
  return {
    __isImageResult: true,
    relPath: img.relPath,
    mimeType: img.mimeType,
    bytes: img.bytes,
    dataUrl: img.dataUrl,
    text: `已加载图片 ${img.relPath} (${kb} KB, ${img.mimeType})，请查看紧随其后的图片内容。`,
  };
}

function grepSearchTool(workdir, args = {}) {
  const pattern = String(args.pattern ?? "");
  if (!pattern) throw new Error("grep_search 需要提供 pattern 参数");

  const { absPath, relPath } = resolveSafePath(workdir, args.path || ".");
  if (!fs.existsSync(absPath)) {
    throw new Error(`搜索路径不存在: ${relPath}`);
  }

  const maxMatches = Math.max(1, Math.min(200, Number(args.maxMatches) || 50));
  let regex;
  try {
    regex = new RegExp(pattern, "i");
  } catch {
    // 若非合法正则，回退为字面量大小写不敏感匹配
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    regex = new RegExp(escaped, "i");
  }

  const realRoot = fs.realpathSync(workdir);
  const matches = [];
  let filesScanned = 0;
  let truncated = false;

  function scanFile(fileAbs) {
    if (matches.length >= maxMatches) {
      truncated = true;
      return;
    }
    const ext = path.extname(fileAbs).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) return;

    let st;
    try {
      st = fs.statSync(fileAbs);
    } catch {
      return;
    }
    if (!st.isFile() || st.size > MAX_GREP_FILE_BYTES) return;

    let buf;
    try {
      buf = fs.readFileSync(fileAbs);
    } catch {
      return;
    }
    if (isBinaryBuffer(buf)) return;

    filesScanned++;
    const fileRel = toPosixRelative(realRoot, fileAbs);
    const lines = buf.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (regex.test(lines[i])) {
        const snippet = lines[i].length > 300 ? lines[i].slice(0, 300) + "..." : lines[i];
        matches.push(`${fileRel}:${i + 1}: ${snippet}`);
        if (matches.length >= maxMatches) {
          truncated = true;
          return;
        }
      }
    }
  }

  function walk(currentAbs) {
    if (matches.length >= maxMatches) {
      truncated = true;
      return;
    }
    const st = fs.statSync(currentAbs);
    if (st.isFile()) {
      scanFile(currentAbs);
      return;
    }
    if (!st.isDirectory()) return;

    let entries;
    try {
      entries = fs.readdirSync(currentAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const ent of entries) {
      if (matches.length >= maxMatches) {
        truncated = true;
        return;
      }
      if (ent.isDirectory() && IGNORED_DIRS.has(ent.name)) continue;
      const childAbs = path.join(currentAbs, ent.name);
      if (ent.isDirectory()) {
        walk(childAbs);
      } else if (ent.isFile()) {
        scanFile(childAbs);
      }
    }
  }

  walk(absPath);

  if (matches.length === 0) {
    return `No matches for "${pattern}" in ${relPath} (scanned ${filesScanned} files).`;
  }

  return `Matches (${matches.length}${truncated ? ", truncated at maxMatches" : ""}, scanned ${filesScanned} files):\n${matches.join("\n")}`;
}

/** 统计字符串内容行数（空串按 0 行计，否则按换行切分） */
function countContentLines(str) {
  if (typeof str !== "string" || str.length === 0) return 0;
  return str.split(/\r?\n/).length;
}

/**
 * 将某文件的增删行数累加到 fileStats（Map<relPath, { path, added, removed }>）。
 * 未传入 fileStats（或非 Map）时静默跳过，保证向后兼容。
 */
function accumulateFileStat(fileStats, relPath, added, removed) {
  if (!(fileStats instanceof Map) || !relPath) return;
  const cur = fileStats.get(relPath) || { path: relPath, added: 0, removed: 0 };
  cur.path = relPath;
  cur.added += Math.max(0, Math.round(Number(added) || 0));
  cur.removed += Math.max(0, Math.round(Number(removed) || 0));
  fileStats.set(relPath, cur);
}

function writeFileTool(workdir, args = {}, modifiedFiles, fileStats) {
  if (!args.path) throw new Error("write_file 需要提供 path 参数");
  if (typeof args.content !== "string") throw new Error("write_file 需要提供字符串类型的 content 参数");

  const { absPath, relPath } = resolveSafePath(workdir, args.path);
  const parentDir = path.dirname(absPath);
  fs.mkdirSync(parentDir, { recursive: true });
  // 创建目录后再二次校验路径安全性
  resolveSafePath(workdir, args.path);

  // 写入前读取旧内容行数，用于估算增删行数
  const existed = fs.existsSync(absPath);
  let oldLines = 0;
  if (existed) {
    try {
      oldLines = countContentLines(fs.readFileSync(absPath, "utf8"));
    } catch {
      oldLines = 0;
    }
  }
  const newLines = countContentLines(args.content);

  fs.writeFileSync(absPath, args.content, "utf8");
  modifiedFiles.add(relPath);

  // 统计行级增删：新文件按新增行数累加；已存在文件按行数差估算 added/removed
  if (existed) {
    accumulateFileStat(fileStats, relPath, Math.max(0, newLines - oldLines), Math.max(0, oldLines - newLines));
  } else {
    accumulateFileStat(fileStats, relPath, newLines, 0);
  }

  const lineCount = newLines;
  return `Successfully wrote ${relPath} (${Buffer.byteLength(args.content, "utf8")} bytes, ${lineCount} lines).`;
}

function applySingleTextEdit(content, relPath, rawEdit, labelPrefix = "") {
  const target = rawEdit?.target;
  const replacement = rawEdit?.replacement;
  if (typeof target !== "string" || target.length === 0) {
    throw new Error(`${labelPrefix}edit_file 的 target 不能为空`);
  }
  if (typeof replacement !== "string") {
    throw new Error(`${labelPrefix}edit_file 需要提供字符串类型的 replacement 参数`);
  }

  let searchTarget = target;
  let replaceWith = replacement;
  let idx = content.indexOf(searchTarget);

  if (idx === -1 && content.includes("\r\n") && !searchTarget.includes("\r\n") && searchTarget.includes("\n")) {
    const crlfTarget = searchTarget.replace(/\n/g, "\r\n");
    const crlfIdx = content.indexOf(crlfTarget);
    if (crlfIdx !== -1) {
      searchTarget = crlfTarget;
      replaceWith = replaceWith.replace(/\r?\n/g, "\r\n");
      idx = crlfIdx;
    }
  }

  if (idx === -1) {
    throw new Error(
      `${labelPrefix}edit_file 失败：在 ${relPath} 中未找到完全匹配的 target 文本。请先 read_file 核对精确上下文与缩进。`
    );
  }

  const secondIdx = content.indexOf(searchTarget, idx + searchTarget.length);
  let nextContent;
  let replacedCount = 1;
  if (secondIdx !== -1 && rawEdit.replaceAll !== true) {
    throw new Error(
      `${labelPrefix}edit_file 失败：target 在 ${relPath} 中出现多处匹配，为避免误改请补充更多上下文行，或传 replaceAll: true。`
    );
  } else if (secondIdx !== -1 && rawEdit.replaceAll === true) {
    const parts = content.split(searchTarget);
    replacedCount = parts.length - 1;
    nextContent = parts.join(replaceWith);
  } else {
    nextContent = content.slice(0, idx) + replaceWith + content.slice(idx + searchTarget.length);
  }

  const searchLines = countContentLines(searchTarget);
  const replaceLines = countContentLines(replaceWith);
  const added = Math.max(0, replaceLines - searchLines) * replacedCount;
  const removed = Math.max(0, searchLines - replaceLines) * replacedCount;
  return { nextContent, replacedCount, added, removed };
}

function editFileTool(workdir, args = {}, modifiedFiles, fileStats) {
  if (!args.path) throw new Error("edit_file 需要提供 path 参数");

  const hasBatch = Array.isArray(args.edits) && args.edits.length > 0;
  const editItems = hasBatch
    ? args.edits
    : [{ target: args.target, replacement: args.replacement, replaceAll: args.replaceAll }];

  const { absPath, relPath } = resolveSafePath(workdir, args.path);
  if (!fs.existsSync(absPath)) {
    throw new Error(`文件不存在: ${relPath}`);
  }
  const originalContent = fs.readFileSync(absPath, "utf8");

  // 原子批量应用：任一条校验失败则整体不落盘，避免留下半成品文件
  let workingContent = originalContent;
  let totalReplaced = 0;
  let totalAdded = 0;
  let totalRemoved = 0;

  for (let i = 0; i < editItems.length; i++) {
    const prefix = hasBatch ? `[第 ${i + 1}/${editItems.length} 处] ` : "";
    const applied = applySingleTextEdit(workingContent, relPath, editItems[i], prefix);
    workingContent = applied.nextContent;
    totalReplaced += applied.replacedCount;
    totalAdded += applied.added;
    totalRemoved += applied.removed;
  }

  fs.writeFileSync(absPath, workingContent, "utf8");
  modifiedFiles.add(relPath);

  if (fileStats instanceof Map) {
    accumulateFileStat(fileStats, relPath, totalAdded, totalRemoved);
  }

  if (hasBatch) {
    return `Successfully applied ${editItems.length} edits to ${relPath} (replaced ${totalReplaced} occurrence${totalReplaced > 1 ? "s" : ""}, +${totalAdded}/-${totalRemoved} lines).`;
  }
  return `Successfully edited ${relPath} (replaced ${totalReplaced} occurrence${totalReplaced > 1 ? "s" : ""}).`;
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      child.kill("SIGKILL");
    }
  } catch {
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}

function runCommandTool(workdir, args = {}, signal) {
  const command = String(args.command ?? "").trim();
  if (!command) throw new Error("run_command 需要提供 command 参数");

  const timeoutMs = Math.max(1000, Math.min(300000, Number(args.timeoutMs) || 60000));
  const resolvedRoot = fs.realpathSync(workdir);

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("命令已取消 (aborted)"));
      return;
    }

    const isWin = process.platform === "win32";
    const shellBin = isWin ? "powershell.exe" : "/bin/sh";
    const shellArgs = isWin
      ? ["-NoProfile", "-NonInteractive", "-Command", command]
      : ["-c", command];

    const child = spawn(shellBin, shellArgs, {
      cwd: resolvedRoot,
      env: { ...process.env },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const chunks = [];
    let totalBytes = 0;
    let truncated = false;
    let timedOut = false;
    let aborted = false;

    const appendOutput = (chunk) => {
      if (truncated) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
      if (totalBytes + buf.length > MAX_CMD_OUTPUT_BYTES) {
        const remaining = MAX_CMD_OUTPUT_BYTES - totalBytes;
        if (remaining > 0) {
          chunks.push(buf.subarray(0, remaining));
          totalBytes += remaining;
        }
        truncated = true;
      } else {
        chunks.push(buf);
        totalBytes += buf.length;
      }
    };

    child.stdout?.on("data", appendOutput);
    child.stderr?.on("data", appendOutput);

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    child.on("error", (err) => {
      cleanup();
      reject(new Error(`启动命令失败: ${err.message}`));
    });

    child.on("close", (code, sig) => {
      cleanup();
      const output = Buffer.concat(chunks).toString("utf8");
      if (aborted) {
        reject(new Error("命令执行已被中止 (aborted)"));
        return;
      }
      const statusLine = timedOut
        ? `Exit: TIMEOUT after ${timeoutMs}ms`
        : `Exit code: ${code ?? "null"}${sig ? ` (signal: ${sig})` : ""}`;
      const truncNote = truncated ? "\n... [输出已超过 16KB 被截断]" : "";
      resolve(`${statusLine}\n${output || "(无输出)"}${truncNote}`);
    });
  });
}

const READ_ONLY_TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "list_dir",
      description: "列出工作目录内的文件和子目录（自动忽略 .git、node_modules、dist 等目录）。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "相对于工作目录的路径，默认为 '.'" },
          maxDepth: { type: "integer", description: "最大递归深度（1-5），默认为 2" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "按行号读取工作目录内的文本文件（单次最多 600 行 / 48KB）。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "文件路径（相对于工作目录）" },
          startLine: { type: "integer", description: "起始行号（从 1 开始，默认 1）" },
          endLine: { type: "integer", description: "结束行号（含）" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "grep_search",
      description: "在工作目录内递归搜索匹配正则或关键词的文本行，返回 relativePath:line: text。",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "正则表达式或搜索关键词" },
          path: { type: "string", description: "限定搜索的子目录或文件，默认 '.'" },
          maxMatches: { type: "integer", description: "最大返回条数（1-200），默认 50" },
        },
        required: ["pattern"],
      },
    },
  },
];

const READ_IMAGE_TOOL_SCHEMA = {
  type: "function",
  function: {
    name: "read_image",
    description: "读取工作目录内的图片文件（支持 .png/.jpg/.jpeg/.webp/.gif，上限 10MB），用于查看截图、设计稿、UI 渲染图或图表内容。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "图片文件路径（相对于工作目录）" },
      },
      required: ["path"],
    },
  },
};

const WRITE_TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "write_file",
      description: "在工作目录内创建或覆盖写入文本文件（自动创建父目录）。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "文件路径（相对于工作目录）" },
          content: { type: "string", description: "完整文件内容" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "对工作目录内的文本文件执行精确文本替换；支持单处 target/replacement 或传 edits 数组原子批量修改同一文件的多处位置（任一失败则整文件回滚）。",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "文件路径（相对于工作目录）" },
          target: { type: "string", description: "单处修改时：需要被替换的原文片段（需精确匹配）" },
          replacement: { type: "string", description: "单处修改时：替换后的新内容" },
          replaceAll: { type: "boolean", description: "是否替换全部匹配，默认 false" },
          edits: {
            type: "array",
            description: "多处修改时：按顺序原子应用的编辑列表（优先用于同一文件多处改动以节省步数）",
            items: {
              type: "object",
              properties: {
                target: { type: "string", description: "原文片段（需精确匹配）" },
                replacement: { type: "string", description: "替换后的新内容" },
                replaceAll: { type: "boolean", description: "是否替换全部匹配，默认 false" },
              },
              required: ["target", "replacement"],
            },
          },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "在工作目录内执行 shell 命令（Windows 使用 PowerShell，POSIX 使用 sh），输出上限 16KB。",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "要执行的命令字符串" },
          timeoutMs: { type: "integer", description: "超时毫秒数（1000-300000），默认 60000" },
        },
        required: ["command"],
      },
    },
  },
];

const WRITE_ONLY_NAMES = new Set(["write_file", "edit_file", "run_command"]);

export function getOpenAiToolSchemas(mode, options = {}) {
  const supportsVision = options?.supportsVision !== false;
  const readSchemas = supportsVision
    ? [...READ_ONLY_TOOL_SCHEMAS, READ_IMAGE_TOOL_SCHEMA]
    : [...READ_ONLY_TOOL_SCHEMAS];
  if (mode === "workspace-write") {
    return [...readSchemas, ...WRITE_TOOL_SCHEMAS];
  }
  return readSchemas;
}

export async function executeWorkspaceTool({
  mode,
  workdir,
  toolName,
  args,
  signal,
  modifiedFiles,
  fileStats,
  supportsVision = true,
}) {
  if (WRITE_ONLY_NAMES.has(toolName) && mode !== "workspace-write") {
    throw new Error(`权限拒绝: 当前 worker 处于 read-only 模式，禁止调用 ${toolName}`);
  }

  switch (toolName) {
    case "list_dir":
      return listDirTool(workdir, args);
    case "read_file":
      return readFileTool(workdir, args);
    case "read_image":
      if (supportsVision === false) {
        throw new Error("当前中转站已禁用多模态视觉支持 (supportsVision=false)，无法调用 read_image");
      }
      return readImageTool(workdir, args);
    case "grep_search":
      return grepSearchTool(workdir, args);
    case "write_file":
      return writeFileTool(workdir, args, modifiedFiles, fileStats);
    case "edit_file":
      return editFileTool(workdir, args, modifiedFiles, fileStats);
    case "run_command":
      return await runCommandTool(workdir, args, signal);
    default:
      throw new Error(`未知的工作区工具: ${toolName}`);
  }
}
