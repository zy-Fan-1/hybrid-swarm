import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";

/**
 * AGY 内部模型 Telemetry 只读解析模块（零第三方依赖）
 * ---------------------------------------------------------------
 * 目标：直接读取 Antigravity 本地会话库（conversations/<id>.db）里的
 *       gen_metadata / steps 表，解析 Protobuf wire 记录，还原真实
 *       Token / 上下文 / 缓存消耗；并可选读取 agy-powertools 的 5h/周限额快照。
 *
 * 设计铁律：
 *   - 全程只读，绝不写库；
 *   - 任何异常一律静默兜底返回 null，绝不向上抛错打断主流程；
 *   - 兼容无 node:sqlite 的运行环境（此时相关函数直接返回 null）。
 */

// ---------------------------------------------------------------------------
// node:sqlite 兼容加载（缺失时降级为 null）
// ---------------------------------------------------------------------------
let DatabaseSync = null;
try {
  const sqlite = await import("node:sqlite");
  DatabaseSync = sqlite.DatabaseSync || (sqlite.default && sqlite.default.DatabaseSync) || null;
} catch {
  DatabaseSync = null;
}

// ---------------------------------------------------------------------------
// 内置常见 modelEnum -> 模型名 映射（当缺 f21 modelName / f19 responseModel 时兜底）
// 注意：优先使用记录里自带的 modelName(f21) / responseModel(f19)，本表仅作最后兜底。
// ---------------------------------------------------------------------------
export const KNOWN_MODEL_ENUMS = {
  1526: "Gemini 4 Hydrogen (Medium)",
  1525: "Gemini 4 Hydrogen",
  1500: "Gemini 4 Neon",
  1501: "Gemini 4 Neon (High)",
  1502: "Gemini 4 Neon (Medium)",
  1510: "Gemini 4 Carbon",
  1511: "Gemini 4 Carbon (High)",
  1512: "Gemini 4 Carbon (Medium)",
  1520: "Gemini 4 Argon",
  1521: "Gemini 4 Argon (High)",
  1600: "Claude Opus 5.5",
  1601: "Claude Opus 5.5 (High)",
  1602: "Claude Opus 5.5 (Medium)",
  1610: "Claude Sonnet 5.5",
  1611: "Claude Sonnet 5.5 (High)",
  1612: "Claude Sonnet 5.5 (Medium)",
};

// ---------------------------------------------------------------------------
// 轻量 LRU 缓存：key = `${dbPath}:${mtimeMs}:${size}:${walSize}`，上限 64 条
// ---------------------------------------------------------------------------
const TELEMETRY_CACHE = new Map();
const TELEMETRY_CACHE_MAX = 64;

function rememberCache(key, value) {
  try {
    if (TELEMETRY_CACHE.has(key)) TELEMETRY_CACHE.delete(key);
    TELEMETRY_CACHE.set(key, value);
    while (TELEMETRY_CACHE.size > TELEMETRY_CACHE_MAX) {
      const oldest = TELEMETRY_CACHE.keys().next().value;
      TELEMETRY_CACHE.delete(oldest);
    }
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// 路径定位
// ---------------------------------------------------------------------------
function resolveAppDataDir(options = {}) {
  return (
    (options && options.appDataDir) ||
    process.env.AGY_DATA_DIR ||
    path.join(os.homedir(), ".gemini", "antigravity")
  );
}

// ---------------------------------------------------------------------------
// 极简 Protobuf wire 解析（BigInt 累加 varint，避免 uint64 溢出到 double）
// ---------------------------------------------------------------------------
function readVarint(buf, start) {
  let result = 0n;
  let shift = 0n;
  let pos = start;
  while (pos < buf.length) {
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, pos };
    }
    shift += 7n;
    if (shift > 63n) return null;
  }
  return null;
}

/**
 * 解析一段 Protobuf 字节，返回 [{field, wire, varint?, bytes?, u32?, u64?}]。
 * 解析失败（非法 wire / 越界）返回 null。
 */
export function decodeFields(input) {
  const buf = input instanceof Uint8Array ? Buffer.from(input) : input;
  if (!Buffer.isBuffer(buf)) return null;
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    if (!tag) return null;
    pos = tag.pos;
    const key = Number(tag.value);
    const field = key >>> 3;
    const wire = key & 7;
    if (field === 0) return null;

    if (wire === 0) {
      const v = readVarint(buf, pos);
      if (!v) return null;
      pos = v.pos;
      fields.push({ field, wire, varint: v.value });
    } else if (wire === 2) {
      const len = readVarint(buf, pos);
      if (!len) return null;
      pos = len.pos;
      const byteLen = Number(len.value);
      if (!Number.isFinite(byteLen) || byteLen < 0 || pos + byteLen > buf.length) return null;
      fields.push({ field, wire, bytes: buf.subarray(pos, pos + byteLen) });
      pos += byteLen;
    } else if (wire === 5) {
      if (pos + 4 > buf.length) return null;
      fields.push({ field, wire, u32: buf.readUInt32LE(pos) });
      pos += 4;
    } else if (wire === 1) {
      if (pos + 8 > buf.length) return null;
      fields.push({ field, wire, u64: buf.readBigUInt64LE(pos) });
      pos += 8;
    } else {
      return null;
    }
  }
  return fields;
}

function getVarint(fields, field) {
  if (!Array.isArray(fields)) return undefined;
  const f = fields.find((x) => x.field === field && x.wire === 0);
  return f ? Number(f.varint) : undefined;
}

function getBytes(fields, field) {
  if (!Array.isArray(fields)) return undefined;
  const f = fields.find((x) => x.field === field && x.wire === 2);
  return f ? f.bytes : undefined;
}

function getMessage(fields, field) {
  const bytes = getBytes(fields, field);
  if (!bytes) return undefined;
  return decodeFields(bytes);
}

function getString(fields, field) {
  const bytes = getBytes(fields, field);
  if (!bytes) return undefined;
  try {
    return Buffer.from(bytes).toString("utf8");
  } catch {
    return undefined;
  }
}

function numOr0(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 解析单条 generation（gen_metadata.data）。
 * generation: f1=chat, f2=stepIndices, f4=executionId, f5=error
 * chat: f3=modelEnum, f4=usage, f9=start, f11=ttft, f12=streaming, f19=responseModel, f21=modelName
 * usage: f2=input, f3=output, f5=cacheRead, f9=thinking, f10=response
 * start: f10=context -> f1=usedTokens, f4=maxTokens
 */
function parseGeneration(input) {
  const gen = decodeFields(input);
  if (!gen) return null;
  const chat = getMessage(gen, 1);
  const base = {
    executionId: getString(gen, 4) || null,
    error: getString(gen, 5) || null,
    hasChat: Boolean(chat),
  };
  if (!chat) return base;

  const modelEnum = getVarint(chat, 3);
  const modelName = getString(chat, 21) || null;
  const responseModel = getString(chat, 19) || null;

  // usage
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let thinkingTokens = 0;
  let responseTokens = 0;
  const usageMsg = getMessage(chat, 4);
  if (usageMsg) {
    inputTokens = numOr0(getVarint(usageMsg, 2));
    outputTokens = numOr0(getVarint(usageMsg, 3));
    cacheReadTokens = numOr0(getVarint(usageMsg, 5));
    thinkingTokens = numOr0(getVarint(usageMsg, 9));
    responseTokens = numOr0(getVarint(usageMsg, 10));
  }

  // start -> context（usedTokens / maxTokens）
  let usedTokens = 0;
  let maxTokens = 0;
  const start = getMessage(chat, 9);
  if (start) {
    const context = getMessage(start, 10);
    if (context) {
      usedTokens = numOr0(getVarint(context, 1));
      maxTokens = numOr0(getVarint(context, 4));
    }
  }

  // ttft / streaming（Timestamp: f1=sec, f2=nanos）
  let ttftMs = 0;
  const ttft = getMessage(chat, 11);
  if (ttft) {
    const sec = numOr0(getVarint(ttft, 1));
    const nanos = numOr0(getVarint(ttft, 2));
    ttftMs = sec * 1000 + nanos / 1e6;
  }
  let streamingMs = 0;
  const streaming = getMessage(chat, 12);
  if (streaming) {
    const sec = numOr0(getVarint(streaming, 1));
    const nanos = numOr0(getVarint(streaming, 2));
    streamingMs = sec * 1000 + nanos / 1e6;
  }

  const resolvedModel =
    modelName ||
    responseModel ||
    (modelEnum != null ? KNOWN_MODEL_ENUMS[modelEnum] || null : null) ||
    null;

  return {
    ...base,
    modelEnum: modelEnum != null ? modelEnum : null,
    modelName,
    responseModel,
    resolvedModel,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    thinkingTokens,
    responseTokens,
    usedTokens,
    maxTokens,
    ttftMs,
    streamingMs,
  };
}

/**
 * 汇总多条 generation blob -> 统一消耗统计（导出以便单测）。
 * @param {Array<Uint8Array|Buffer>} genBlobs
 * @param {number} compactionCount
 */
export function summarizeGenerations(genBlobs, compactionCount = 0) {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let thinkingTokens = 0;
  let requestCount = 0;
  let totalDurationMs = 0;
  let actualModel = null;
  let responseModel = null;
  let lastPromptTokens = 0;
  let contextWindow = 0;

  const list = Array.isArray(genBlobs) ? genBlobs : [];
  for (const raw of list) {
    if (!raw) continue;
    const g = parseGeneration(raw);
    if (!g || !g.hasChat) continue;

    requestCount += 1;
    inputTokens += g.inputTokens;
    outputTokens += g.outputTokens;
    cacheReadTokens += g.cacheReadTokens;
    thinkingTokens += g.thinkingTokens;
    totalDurationMs += (g.ttftMs || 0) + (g.streamingMs || 0);

    if (g.resolvedModel) actualModel = g.resolvedModel;
    if (g.responseModel) responseModel = g.responseModel;

    // 最新一轮（按 idx 升序迭代，后写覆盖前写）
    const roundInput = numOr0(g.inputTokens) + numOr0(g.cacheReadTokens);
    const roundPrompt = roundInput > 0 ? roundInput : numOr0(g.usedTokens);
    if (roundPrompt > 0) lastPromptTokens = roundPrompt;
    if (g.maxTokens > 0) contextWindow = g.maxTokens;
  }

  const promptTokens = inputTokens + cacheReadTokens;
  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const cacheHitPercent =
    promptTokens > 0 ? Number(((cacheReadTokens / promptTokens) * 100).toFixed(1)) : null;

  return {
    actualModel,
    responseModel,
    requestCount,
    compactionCount: numOr0(compactionCount),
    totalDurationMs: Math.round(totalDurationMs),
    usage: {
      inputTokens,
      cacheReadTokens,
      promptTokens,
      completionTokens: outputTokens,
      thinkingTokens,
      totalTokens,
      cacheHitPercent,
    },
    lastPromptTokens,
    contextWindow,
  };
}

// ---------------------------------------------------------------------------
// 安全只读打开 SQLite
// ---------------------------------------------------------------------------
function openReadOnly(dbPath, useImmutable) {
  if (!DatabaseSync) return null;
  // 场景 1：-wal 不存在或为空 —— 直接以 immutable 只读方式打开
  if (useImmutable) {
    try {
      const uri = pathToFileURL(dbPath).href + "?mode=ro&immutable=1";
      const db = new DatabaseSync(uri);
      try {
        db.exec("PRAGMA query_only=ON;");
        db.exec("PRAGMA busy_timeout=1000;");
      } catch {
        /* pragma 失败不影响读取 */
      }
      return db;
    } catch {
      /* 部分 Node 版本不接受 file URL，回落到 readOnly 选项 */
    }
  }
  // 场景 2：普通只读打开（或 immutable 打开失败时的兜底）
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA query_only=ON;");
      db.exec("PRAGMA busy_timeout=1000;");
    } catch {
      /* ignore */
    }
    return db;
  } catch {
    return null;
  }
}

/**
 * 读取指定会话的真实 AGY 消耗 telemetry（只读）。
 * @param {string} conversationId
 * @param {{ appDataDir?: string }} [options]
 * @returns {object|null}
 */
export function readAgyConversationTelemetry(conversationId, options = {}) {
  try {
    const convId = String(conversationId || "").trim();
    if (!convId) return null;

    const appDataDir = resolveAppDataDir(options);
    const dbPath = path.join(appDataDir, "conversations", `${convId}.db`);
    if (!fs.existsSync(dbPath)) return null;

    let dbStat;
    try {
      dbStat = fs.statSync(dbPath);
    } catch {
      return null;
    }

    const walPath = dbPath + "-wal";
    let walSize = 0;
    try {
      if (fs.existsSync(walPath)) {
        const walStat = fs.statSync(walPath);
        walSize = walStat.size || 0;
      }
    } catch {
      walSize = 0;
    }

    const cacheKey = `${dbPath}:${dbStat.mtimeMs}:${dbStat.size}:${walSize}`;
    if (TELEMETRY_CACHE.has(cacheKey)) {
      return TELEMETRY_CACHE.get(cacheKey);
    }

    let db = null;
    let tmpDir = null;
    let genBlobs = [];
    let compactionCount = 0;

    try {
      if (walSize > 0) {
        // 存在非空 WAL：复制 .db / .db-wal / .db-shm 到临时目录再打开，避免锁冲突读到旧数据
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tel-"));
        const tmpDb = path.join(tmpDir, "conversation.db");
        fs.copyFileSync(dbPath, tmpDb);
        try {
          fs.copyFileSync(walPath, tmpDb + "-wal");
        } catch {
          /* ignore */
        }
        try {
          const shmPath = dbPath + "-shm";
          if (fs.existsSync(shmPath)) fs.copyFileSync(shmPath, tmpDb + "-shm");
        } catch {
          /* ignore */
        }
        db = openReadOnly(tmpDb, false);
      } else {
        db = openReadOnly(dbPath, true);
      }

      if (!db) return null;

      const genRows = db.prepare("SELECT idx, data FROM gen_metadata ORDER BY idx").all();
      genBlobs = genRows.map((r) => r.data).filter(Boolean);

      try {
        const c = db.prepare("SELECT COUNT(*) AS c FROM steps WHERE step_type = 23").get();
        compactionCount = c ? numOr0(c.c) : 0;
      } catch {
        compactionCount = 0;
      }
    } finally {
      try {
        if (db) db.close();
      } catch {
        /* ignore */
      }
      if (tmpDir) {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }

    if (!genBlobs || genBlobs.length === 0) return null;

    const summary = summarizeGenerations(genBlobs, compactionCount);

    const result = {
      conversationId: convId,
      source: "agy-sqlite",
      actualModel: summary.actualModel,
      responseModel: summary.responseModel,
      requestCount: summary.requestCount,
      compactionCount: summary.compactionCount,
      totalDurationMs: summary.totalDurationMs,
      usage: summary.usage,
      lastPromptTokens: summary.lastPromptTokens,
      contextWindow: summary.contextWindow,
      contextStats: {
        source: "agy-sqlite",
        compactionCount: summary.compactionCount,
        requestCount: summary.requestCount,
        totalDurationMs: summary.totalDurationMs,
      },
    };

    rememberCache(cacheKey, result);
    return result;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 账号 5h / 周限额快照（可选只读）
// ---------------------------------------------------------------------------

function toTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    // 兼容秒 / 毫秒
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim()) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

function maskEmail(email) {
  const raw = String(email || "").trim();
  if (!raw) return "";
  const at = raw.indexOf("@");
  if (at <= 0) return raw.slice(0, 2) + "***";
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  return local.slice(0, 2) + "***@" + domain;
}

function normalizePercent(bucket) {
  if (!bucket || typeof bucket !== "object") return null;
  if (bucket.remainingPercent != null) {
    const n = Number(bucket.remainingPercent);
    return Number.isFinite(n) ? n : null;
  }
  if (bucket.remainingFraction != null) {
    const f = Number(bucket.remainingFraction);
    return Number.isFinite(f) ? Number((f * 100).toFixed(1)) : null;
  }
  return null;
}

/**
 * 读取账号 5h / 周限额快照（可选只读）。探测顺序：
 *   1. process.env.AGY_QUOTA_SNAPSHOT_PATH
 *   2. <appDataDir>/plugin_data/agy-powertools/quota-snapshots.json
 *   3. ~/.gemini/config/plugins/agy-powertools/.data/quota-snapshots.json
 * options.snapshotPath 可显式指定唯一路径（用于测试）。
 * @returns {object|null}
 */
export function readAgyQuotaSnapshot(options = {}) {
  try {
    const appDataDir = resolveAppDataDir(options);
    const candidates = [];
    if (options && options.snapshotPath) {
      candidates.push(options.snapshotPath);
    } else {
      if (process.env.AGY_QUOTA_SNAPSHOT_PATH) candidates.push(process.env.AGY_QUOTA_SNAPSHOT_PATH);
      candidates.push(path.join(appDataDir, "plugin_data", "agy-powertools", "quota-snapshots.json"));
      candidates.push(
        path.join(os.homedir(), ".gemini", "config", "plugins", "agy-powertools", ".data", "quota-snapshots.json")
      );
    }

    let snapshot = null;
    for (const p of candidates) {
      if (!p) continue;
      try {
        if (!fs.existsSync(p)) continue;
        const raw = fs.readFileSync(p, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          snapshot = parsed;
          break;
        }
      } catch {
        /* 尝试下一个候选 */
      }
    }
    if (!snapshot) return null;

    // 归一化候选账号条目：{ [email]: {...} } / 单对象 / accounts[]
    let entries = [];
    if (Array.isArray(snapshot.accounts)) {
      entries = snapshot.accounts;
    } else if (snapshot.groups || snapshot.email || snapshot.observedAt) {
      entries = [snapshot];
    } else {
      entries = Object.values(snapshot).filter((v) => v && typeof v === "object");
    }
    if (entries.length === 0) return null;

    let best = null;
    let bestTs = -Infinity;
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const ts = toTimestamp(entry.observedAt);
      if (ts >= bestTs) {
        bestTs = ts;
        best = entry;
      }
    }
    if (!best) return null;

    const groups = Array.isArray(best.groups)
      ? best.groups.map((g) => ({
          displayName: String((g && (g.displayName || g.name)) || ""),
          buckets: Array.isArray(g && g.buckets)
            ? g.buckets.map((b) => ({
                bucketId: (b && (b.bucketId ?? b.id)) ?? "",
                window: (b && b.window) ?? "",
                remainingPercent: normalizePercent(b),
                resetTimeMs: (b && b.resetTimeMs) ?? null,
              }))
            : [],
        }))
      : [];

    return {
      emailMasked: maskEmail(best.email || ""),
      observedAt: best.observedAt != null ? best.observedAt : null,
      groups,
    };
  } catch {
    return null;
  }
}

export default {
  readAgyConversationTelemetry,
  readAgyQuotaSnapshot,
  summarizeGenerations,
  decodeFields,
  KNOWN_MODEL_ENUMS,
};
