import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { getOpenAiToolSchemas, executeWorkspaceTool, loadWorkspaceImage } from "./workspace-tools.mjs";
import { VALID_REASONING_EFFORTS, VALID_WORKER_MODES } from "./store.mjs";

const REASONING_SEND_VALUES = new Set(["low", "high", "max"]);
const RETRYABLE_STATUS_CODES = new Set([429, 502, 503, 504, 524]);
const RETRY_DELAYS_MS = [1500, 3500, 7000];
const KEEP_RECENT_TOOL_MESSAGES = 12;
const TOOL_FOLD_CHAR_THRESHOLD = 14000;
const KEEP_RECENT_IMAGE_STEPS = 4;
const COMPACTION_THRESHOLD_RATIO = 0.8;
const IMAGE_ESTIMATED_CHARS = 3000;
const READ_IMAGE_INJECTION_HEADER = "以下是刚通过 read_image 加载的图片内容：";

function buildSystemPrompt(mode, workdir, supportsVision = true) {
  const readToolsList = supportsVision
    ? "list_dir、read_file、read_image、grep_search"
    : "list_dir、read_file、grep_search";

  if (mode === "read-only") {
    return [
      "你是 Hybrid Swarm 底层只读探路与分析工人（Read-Only Coding Agent）。",
      `当前工作目录（严格沙箱）：${workdir}`,
      `可用工具：${readToolsList}（严禁尝试修改文件或运行命令）。`,
      "核心要求：",
      "1. 所有结论必须基于工具实际读取到的源码或图片事实，绝不可凭空猜测文件名、符号名或行号。",
      "2. 输出结构化的坐标地图（Coordinate Map）：精确列出相关文件路径、起止行号（file:line-line）、核心符号签名、调用关系，以及排查后确认无关的目录/文件。",
      "3. 保持精炼、高信息密度，方便上层架构师直接定位并亲读核心源码段落。",
    ].join("\n");
  }

  return [
    "你是 Hybrid Swarm 底层实操改码工人（Workspace-Write Coding Agent）。",
    `当前工作目录（严格沙箱）：${workdir}`,
    `可用工具：${readToolsList}、write_file、edit_file、run_command。`,
    "核心要求：",
    "1. 修改任何文件前先用 read_file / grep_search 核对上下文与项目约定，严禁盲改。",
    "2. 优先使用 edit_file 执行精准定向修改；若同一文件有多处改动，优先传 edits 数组一次原子改完，节省工具步数。",
    "3. 修改完成后，尽量通过 run_command（如语法检查、构建、单测）或 read_file 核验改动结果。",
    "4. 最终回复中清晰列出：修改的文件列表、关键改动摘要、验证命令与结果。",
  ].join("\n");
}

function makeId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

function summarizeToolCall(name, args) {
  if (!args || typeof args !== "object") return name;
  switch (name) {
    case "list_dir":
      return `list_dir(${args.path || "."})`;
    case "read_file":
      return `read_file(${args.path || ""}${args.startLine ? `:${args.startLine}-${args.endLine || ""}` : ""})`;
    case "read_image":
      return `read_image(${args.path || ""})`;
    case "grep_search":
      return `grep_search("${args.pattern || ""}" in ${args.path || "."})`;
    case "write_file":
      return `write_file(${args.path || ""})`;
    case "edit_file":
      return Array.isArray(args.edits) && args.edits.length > 0
        ? `edit_file(${args.path || ""}, ${args.edits.length} edits)`
        : `edit_file(${args.path || ""})`;
    case "run_command":
      return `run_command(${String(args.command || "").slice(0, 80)})`;
    default:
      return name;
  }
}

function extractReasoningText(msg) {
  if (!msg || typeof msg !== "object") return "";
  if (typeof msg.reasoning_content === "string" && msg.reasoning_content.trim()) {
    return msg.reasoning_content.trim();
  }
  if (typeof msg.reasoning === "string" && msg.reasoning.trim()) {
    return msg.reasoning.trim();
  }
  return "";
}

function extractRawReasoningContent(msg, fallbackTrimmed) {
  if (msg && typeof msg.reasoning_content === "string" && msg.reasoning_content.length > 0) {
    return msg.reasoning_content;
  }
  if (msg && typeof msg.reasoning === "string" && msg.reasoning.length > 0) {
    return msg.reasoning;
  }
  return fallbackTrimmed || "";
}

function extractMessageContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part.text === "string") return part.text;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/**
 * 清除历史轮次上的 reasoning_content（开启新一轮用户对话时遵循 DeepSeek Thinking 协议并节省 Token）
 */
function stripReasoningContent(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.map((m) => {
    if (m && typeof m === "object" && Object.prototype.hasOwnProperty.call(m, "reasoning_content")) {
      const copy = { ...m };
      delete copy.reasoning_content;
      return copy;
    }
    return m;
  });
}

/**
 * 清理消息尾部未闭合的 tool_calls / 孤立 tool 回复，确保断点会话可安全续跑
 */
function sanitizeMessagesForSave(messages) {
  if (!Array.isArray(messages)) return [];
  const out = [...messages];

  while (out.length > 0) {
    const last = out[out.length - 1];
    if (!last || typeof last !== "object") {
      out.pop();
      continue;
    }

    // 情况 1：尾部是带 tool_calls 的 assistant 且没有任何 tool 回复
    if (last.role === "assistant" && Array.isArray(last.tool_calls) && last.tool_calls.length > 0) {
      out.pop();
      continue;
    }

    // 情况 2：尾部是一段 role: "tool" 消息，校验其前置 assistant(tool_calls) 是否全部闭合
    if (last.role === "tool") {
      let firstToolIdx = out.length - 1;
      while (firstToolIdx > 0 && out[firstToolIdx - 1]?.role === "tool") {
        firstToolIdx--;
      }
      const prev = firstToolIdx > 0 ? out[firstToolIdx - 1] : null;
      if (prev && prev.role === "assistant" && Array.isArray(prev.tool_calls) && prev.tool_calls.length > 0) {
        const expectedIds = prev.tool_calls.map((tc) => tc?.id).filter(Boolean);
        const repliedIds = new Set(out.slice(firstToolIdx).map((t) => t?.tool_call_id).filter(Boolean));
        const allMatched =
          expectedIds.length > 0
            ? expectedIds.every((id) => repliedIds.has(id))
            : out.length - firstToolIdx >= prev.tool_calls.length;
        if (!allMatched) {
          out.length = firstToolIdx - 1;
          continue;
        }
        break;
      } else {
        // 孤立 tool 消息（缺少前置 assistant tool_calls）
        out.length = firstToolIdx;
        continue;
      }
    }

    break;
  }

  return out;
}

function isReadImageInjectionMessage(msg) {
  if (!msg || msg.role !== "user" || !Array.isArray(msg.content) || msg.content.length === 0) {
    return false;
  }
  const first = msg.content[0];
  return first?.type === "text" && typeof first.text === "string" && first.text.startsWith(READ_IMAGE_INJECTION_HEADER);
}

/**
 * 估算单条消息的字符量（图片按固定等价字符计，避免原始 base64 导致误判爆窗）
 */
function estimateMessageChars(msg) {
  if (!msg || typeof msg !== "object") return 0;
  let chars = 16;
  if (typeof msg.content === "string") {
    chars += msg.content.length;
  } else if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (!part) continue;
      if (typeof part === "string") {
        chars += part.length;
      } else if (part.type === "image_url") {
        chars += IMAGE_ESTIMATED_CHARS;
      } else if (typeof part.text === "string") {
        chars += part.text.length;
      }
    }
  }
  if (typeof msg.reasoning_content === "string") {
    chars += msg.reasoning_content.length;
  }
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
    try {
      chars += JSON.stringify(msg.tool_calls).length;
    } catch {
      chars += 256;
    }
  }
  return chars;
}

function sumMessagesChars(messages) {
  if (!Array.isArray(messages)) return 0;
  let total = 0;
  for (const m of messages) {
    total += estimateMessageChars(m);
  }
  return total;
}

/**
 * 第一层零成本自适应轻折叠（每步 API 调用前执行）：
 * 1. 按当前上下文占用率自适应保留工具原文（轻载 <35% 保留最近 12 条/14KB，中载 <60% 保留 8 条/6KB，高压 >=60% 保留 4 条/2.5KB）
 * 2. 对 read_file 原文给予额外 1.5x 保留窗口，避免刚读完源码准备 edit_file 就被折掉
 * 3. 跟踪多模态 image_url 块：仅保留最近 maxRequestImages 张且距离当前不超过 4 步的图片，其余折叠为文本占位符
 */
function foldOldMessages(messages, optionsOrMaxImages = 16) {
  if (!Array.isArray(messages) || messages.length === 0) return { foldedCount: 0, foldedChars: 0 };

  const opts =
    typeof optionsOrMaxImages === "object" && optionsOrMaxImages !== null
      ? optionsOrMaxImages
      : { maxRequestImages: optionsOrMaxImages };
  const maxRequestImages = Math.max(1, Number(opts.maxRequestImages) || 16);
  const contextWindow = Number(opts.contextWindow) || 800000;
  const beforeChars = sumMessagesChars(messages);
  const currentTokens = Number(opts.currentTokens) > 0 ? Number(opts.currentTokens) : Math.round(beforeChars / 3.2);
  const ratio = contextWindow > 0 ? currentTokens / contextWindow : 0;

  let keepRecent = KEEP_RECENT_TOOL_MESSAGES;
  let charThreshold = TOOL_FOLD_CHAR_THRESHOLD;
  if (ratio >= 0.6) {
    keepRecent = 4;
    charThreshold = 2500;
  } else if (ratio >= 0.35) {
    keepRecent = 8;
    charThreshold = 6000;
  }
  const readFileKeepRecent = Math.round(keepRecent * 1.5);

  let foldedCount = 0;

  // 1) 折叠早期长工具输出（优先保护近期 read_file 原文）
  const toolIndices = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]?.role === "tool") {
      toolIndices.push(i);
    }
  }
  const totalTools = toolIndices.length;
  for (let pos = 0; pos < totalTools; pos++) {
    const idx = toolIndices[pos];
    const msg = messages[idx];
    const toolName = msg?.name || "tool";
    const distanceFromEnd = totalTools - 1 - pos;
    const effectiveKeep = toolName === "read_file" ? readFileKeepRecent : keepRecent;
    if (distanceFromEnd < effectiveKeep) continue;

    if (
      typeof msg?.content === "string" &&
      msg.content.length > charThreshold &&
      !msg.content.startsWith("[历史工具输出已折叠:")
    ) {
      const firstNonEmpty =
        msg.content
          .split(/\r?\n/)
          .find((l) => l.trim().length > 0)
          ?.trim()
          .slice(0, 120) || "";
      messages[idx] = {
        ...msg,
        content: `[历史工具输出已折叠: ${toolName} 原长 ${msg.content.length} 字符 | 首行: ${firstNonEmpty}；如需原文请重新调用工具]`,
      };
      foldedCount++;
    }
  }

  // 2) 折叠超过 4 步或超过单请求张数上限的历史图片
  const assistantCountAfter = new Array(messages.length).fill(0);
  let seenAssistants = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    assistantCountAfter[i] = seenAssistants;
    if (messages[i]?.role === "assistant") {
      seenAssistants++;
    }
  }

  const imageRefs = [];
  for (let i = 0; i < messages.length; i++) {
    const content = messages[i]?.content;
    if (!Array.isArray(content)) continue;
    for (let j = 0; j < content.length; j++) {
      const part = content[j];
      if (part && typeof part === "object" && part.type === "image_url") {
        let label = "image";
        if (j > 0 && content[j - 1]?.type === "text" && typeof content[j - 1].text === "string") {
          const prevText = content[j - 1].text.trim();
          if (prevText.startsWith("图片:")) {
            label = prevText.slice(3).trim() || "image";
          } else if (prevText.startsWith("图片：")) {
            label = prevText.slice(3).trim() || "image";
          }
        }
        imageRefs.push({
          msgIdx: i,
          partIdx: j,
          label,
          assistantStepsAfter: assistantCountAfter[i],
        });
      }
    }
  }

  if (imageRefs.length === 0) {
    return { foldedCount, foldedChars: beforeChars - sumMessagesChars(messages) };
  }

  const toFold = new Set();
  const recentRefs = [];
  for (const ref of imageRefs) {
    if (ref.assistantStepsAfter >= KEEP_RECENT_IMAGE_STEPS) {
      toFold.add(ref);
    } else {
      recentRefs.push(ref);
    }
  }

  const maxKeep = Math.max(1, Number(maxRequestImages) || 16);
  if (recentRefs.length > maxKeep) {
    const overflowCount = recentRefs.length - maxKeep;
    for (let k = 0; k < overflowCount; k++) {
      toFold.add(recentRefs[k]);
    }
  }

  if (toFold.size === 0) {
    return { foldedCount, foldedChars: beforeChars - sumMessagesChars(messages) };
  }

  const clonedMessages = new Set();
  for (const ref of toFold) {
    if (!clonedMessages.has(ref.msgIdx)) {
      messages[ref.msgIdx] = {
        ...messages[ref.msgIdx],
        content: [...messages[ref.msgIdx].content],
      };
      clonedMessages.add(ref.msgIdx);
    }
    messages[ref.msgIdx].content[ref.partIdx] = {
      type: "text",
      text: `[历史图片已折叠: ${ref.label}，如需复看请重新调用 read_image]`,
    };
    foldedCount++;
  }

  return { foldedCount, foldedChars: beforeChars - sumMessagesChars(messages) };
}

/**
 * 将 system 之后的消息拆分为原子轮次，确保 assistant(tool_calls) 与其对应 tool 结果永不被拆散
 */
function splitIntoAtomicTurns(nonSystemMessages) {
  const turns = [];
  let i = 0;
  while (i < nonSystemMessages.length) {
    const m = nonSystemMessages[i];
    if (m?.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      const group = [m];
      i++;
      while (i < nonSystemMessages.length && nonSystemMessages[i]?.role === "tool") {
        group.push(nonSystemMessages[i]);
        i++;
      }
      if (i < nonSystemMessages.length && isReadImageInjectionMessage(nonSystemMessages[i])) {
        group.push(nonSystemMessages[i]);
        i++;
      }
      turns.push(group);
    } else {
      turns.push([m]);
      i++;
    }
  }
  return turns;
}

function serializeMessagesForCompaction(msgs, maxChars = 120000) {
  const lines = [];
  let used = 0;
  for (const m of msgs) {
    if (!m || typeof m !== "object") continue;
    let body = "";
    if (typeof m.content === "string") {
      body = m.content;
    } else if (Array.isArray(m.content)) {
      body = m.content
        .map((p) => {
          if (!p) return "";
          if (typeof p === "string") return p;
          if (p.type === "image_url") return "[图片]";
          if (typeof p.text === "string") return p.text;
          return "";
        })
        .filter(Boolean)
        .join("\n");
    }

    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      const callsDesc = m.tool_calls
        .map((tc) => `${tc?.function?.name || "tool"}(${String(tc?.function?.arguments || "").slice(0, 240)})`)
        .join("; ");
      body = body ? `${body}\n[tool_calls]: ${callsDesc}` : `[tool_calls]: ${callsDesc}`;
    }

    if (m.role === "tool" && body.length > 1500) {
      body = `${body.slice(0, 1500)} ... [截断，原长 ${body.length} 字符]`;
    }

    const header = m.role === "tool" ? `[TOOL:${m.name || "unknown"}]` : `[${String(m.role || "unknown").toUpperCase()}]`;
    const entry = `${header}\n${body}`;
    if (used + entry.length > maxChars) {
      const remain = maxChars - used;
      if (remain > 200) {
        lines.push(entry.slice(0, remain) + "\n... [历史记录超出压缩输入预算已截断]");
      }
      break;
    }
    lines.push(entry);
    used += entry.length + 2;
  }
  return lines.join("\n\n");
}

function isRetryableError(err) {
  if (!err) return false;
  if (err.isAbort || err.name === "AbortError") return false;
  if (typeof err.status === "number") {
    return RETRYABLE_STATUS_CODES.has(err.status);
  }
  if (err.isTransient === true) return true;

  const code = String(err.code || err.cause?.code || "").toUpperCase();
  if (
    code === "ECONNRESET" ||
    code === "ETIMEDOUT" ||
    code === "ECONNREFUSED" ||
    code === "EPIPE" ||
    code === "UND_ERR_SOCKET" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "UND_ERR_BODY_TIMEOUT" ||
    code === "UND_ERR_HEADERS_TIMEOUT" ||
    code === "ERR_STREAM_PREMATURE_CLOSE"
  ) {
    return true;
  }

  const msg = String(err.message || "");
  return /fetch failed|network|socket hang up|econnreset|etimedout|epipe|econnrefused|terminated|premature|other side closed|stream reset|流式响应提前中断/i.test(
    msg
  );
}

function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error("任务已被用户或编排器中止"), { isAbort: true }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("任务已被用户或编排器中止"), { isAbort: true }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class RelayAgentManager {
  constructor(store) {
    this.store = store;
    this.events = new EventEmitter();
    this.events.setMaxListeners(100);
    // workerId -> { controller: AbortController, promise: Promise<void> }
    this.activeJobs = new Map();
    this.runningCount = 0;
    this.waitQueue = [];
  }

  _acquireSlot(signal) {
    const limit = Math.max(1, this.store.config.bottomTier.maxConcurrency || 4);
    if (this.runningCount < limit) {
      this.runningCount++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error("任务在排队期间已中止"));
        return;
      }
      const entry = {
        resolve: () => {
          signal?.removeEventListener("abort", onAbort);
          this.runningCount++;
          resolve();
        },
        reject,
      };
      const onAbort = () => {
        const idx = this.waitQueue.indexOf(entry);
        if (idx >= 0) this.waitQueue.splice(idx, 1);
        reject(new Error("任务在排队期间已中止"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waitQueue.push(entry);
    });
  }

  _releaseSlot() {
    this.runningCount = Math.max(0, this.runningCount - 1);
    const limit = Math.max(1, this.store.config.bottomTier.maxConcurrency || 4);
    while (this.runningCount < limit && this.waitQueue.length > 0) {
      const next = this.waitQueue.shift();
      next.resolve();
    }
  }

  /**
   * 测试中转站连通性（GET /models，可选极简 POST /chat/completions），绝不泄露明文密钥
   */
  async testProvider({ providerId, pingChat = false, model } = {}) {
    const provider = this.store.getProviderById(providerId);
    if (!provider) {
      throw new Error(`未找到中转站: ${providerId}`);
    }

    const { hasApiKey, keySource } = this.store.getKeyStatus(provider);
    const apiKey = this.store.resolveApiKey(provider);
    const base = provider.baseURL.replace(/\/+$/, "");

    const headers = { Accept: "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const startedAt = Date.now();
    let statusCode = 0;
    let ok = false;
    let modelsCount = 0;
    let sampleModels = [];
    let error = null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(`${base}/models`, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      statusCode = res.status;
      const bodyText = await res.text();
      if (res.ok) {
        ok = true;
        try {
          const json = JSON.parse(bodyText);
          const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
          modelsCount = list.length;
          sampleModels = list
            .slice(0, 30)
            .map((m) => (typeof m === "string" ? m : m?.id || m?.name || ""))
            .filter(Boolean);
        } catch {
          // 某些中转站 /models 返回非标准 JSON，但状态码 200 仍视为连通
        }
      } else {
        error = `HTTP ${res.status}: ${bodyText.slice(0, 300)}`;
      }
    } catch (err) {
      error = err?.name === "AbortError" ? "请求 /models 超时（15s）" : `连接失败: ${err.message}`;
    } finally {
      clearTimeout(timer);
    }
    const latencyMs = Date.now() - startedAt;

    const result = {
      ok,
      providerId: provider.id,
      hasApiKey,
      keySource,
      statusCode,
      latencyMs,
      modelsCount,
      sampleModels,
      message: ok
        ? `连通正常 (HTTP ${statusCode}, ${latencyMs}ms${modelsCount ? `, 发现 ${modelsCount} 个模型` : ""})`
        : error || `连通失败 (HTTP ${statusCode})`,
      ...(error ? { error } : {}),
    };

    if (pingChat) {
      const targetModel = String(model || provider.defaultModel || provider.models[0] || "").trim();
      const chatStart = Date.now();
      const chatCtrl = new AbortController();
      const chatTimer = setTimeout(() => chatCtrl.abort(), 20000);
      try {
        const chatRes = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: targetModel,
            messages: [{ role: "user", content: "Reply with OK only." }],
            max_tokens: 16,
          }),
          signal: chatCtrl.signal,
        });
        result.chatStatusCode = chatRes.status;
        result.chatLatencyMs = Date.now() - chatStart;
        const chatText = await chatRes.text();
        if (chatRes.ok) {
          result.chatOk = true;
          result.ok = true;
          result.message = `${result.message}；对话测试通过 (HTTP ${chatRes.status}, ${result.chatLatencyMs}ms)`;
        } else {
          result.chatOk = false;
          result.chatError = `HTTP ${chatRes.status}: ${chatText.slice(0, 300)}`;
          result.ok = false;
          result.message = `对话测试失败: ${result.chatError}`;
        }
      } catch (err) {
        result.chatOk = false;
        result.chatStatusCode = 0;
        result.chatLatencyMs = Date.now() - chatStart;
        result.chatError = err?.name === "AbortError" ? "对话测试超时（20s）" : err.message;
        result.ok = false;
        result.message = `对话测试失败: ${result.chatError}`;
      } finally {
        clearTimeout(chatTimer);
      }
    }

    return result;
  }

  /**
   * 启动一个底层 Coding Agent Worker
   */
  startWorker(params) {
    const name = String(params?.name || "").trim();
    const task = String(params?.task || "").trim();
    const workdirRaw = String(params?.workdir || "").trim();

    if (!name) throw new Error("start_relay_worker 缺少必填参数 name");
    if (!task) throw new Error("start_relay_worker 缺少必填参数 task");
    if (!workdirRaw) throw new Error("start_relay_worker 缺少必填参数 workdir");

    const workdir = path.resolve(workdirRaw);
    if (!fs.existsSync(workdir) || !fs.statSync(workdir).isDirectory()) {
      throw new Error(`workdir 不存在或不是目录: ${workdir}`);
    }

    const tier = params?.tier === "mid" ? "mid" : "bottom";
    const bt = this.store.config.bottomTier;
    const mt = this.store.config.midTier;
    const useMidDefaults = tier === "mid" && mt?.backend === "relay";
    const providerId = String(
      params.providerId || (useMidDefaults ? mt.providerId : "") || bt.providerId || ""
    ).trim();
    const provider = this.store.getProviderById(providerId);
    if (!provider) {
      throw new Error(`未找到中转站 providerId="${providerId}"，请在 Hybrid Swarm 面板中配置。`);
    }

    const apiKey = this.store.resolveApiKey(provider);
    if (!apiKey) {
      const err = new Error(
        `MISSING_API_KEY: 中转站 "${provider.displayName}" (${provider.id}) 尚未配置 API Key。请调用 open_dashboard 让用户在插件面板中安全输入密钥，或设置环境变量 ${provider.apiKeyEnv || "(未指定)"}。`
      );
      err.code = "MISSING_API_KEY";
      err.providerId = provider.id;
      throw err;
    }

    const mode = VALID_WORKER_MODES.has(params.mode) ? params.mode : bt.defaultMode;
    const model = String(
      params.model ||
        (useMidDefaults ? mt.relayModel : "") ||
        bt.model ||
        provider.defaultModel ||
        provider.models[0] ||
        ""
    ).trim();
    if (!model) {
      throw new Error(`中转站 "${provider.id}" 未指定可用模型，请传入 model 或在面板配置默认模型。`);
    }

    const reasoningEffort = VALID_REASONING_EFFORTS.has(params.reasoningEffort)
      ? params.reasoningEffort
      : useMidDefaults && VALID_REASONING_EFFORTS.has(mt.reasoningEffort)
        ? mt.reasoningEffort
        : bt.reasoningEffort;

    const maxSteps = Math.max(1, Math.min(60, Math.round(Number(params.maxSteps) || bt.maxSteps || 20)));
    const rawSessionId = String(params.sessionId || "").trim();
    const isRework = Boolean(rawSessionId && this.store.loadSession(rawSessionId));
    const sessionId = rawSessionId || makeId("sess");
    const workerId = makeId("w");
    const startedAt = new Date().toISOString();
    const contextWindow = Number(provider.contextWindow) || 800000;
    const supportsVision = provider.supportsVision !== false;

    // 预加载并沙箱校验初始图片（若中转站开启多模态）
    const initialImages = [];
    if (Array.isArray(params.images) && params.images.length > 0 && supportsVision) {
      const maxAllowed = Math.max(1, Number(provider.maxRequestImages) || 16);
      if (params.images.length > maxAllowed) {
        throw new Error(
          `传入图片数量 (${params.images.length}) 超过中转站单请求上限 (${maxAllowed})`
        );
      }
      for (const imgPath of params.images) {
        initialImages.push(loadWorkspaceImage(workdir, imgPath));
      }
    }

    const targetSwarmId = this.store.resolveSwarmId(params.swarmId);
    if (params.swarmId) {
      this.store.ensureSwarm(targetSwarmId, {
        title: params.swarmTitle,
        activate: true,
      });
    } else if (params.swarmTitle) {
      this.store.ensureSwarm(targetSwarmId, { title: params.swarmTitle, activate: false });
    }

    const threadId = typeof params.threadId === "string" && params.threadId.trim() ? params.threadId.trim() : null;

    const worker = {
      id: workerId,
      swarmId: targetSwarmId,
      ...(threadId ? { threadId } : {}),
      tier,
      name,
      task,
      status: "running",
      mode,
      providerId: provider.id,
      model,
      reasoningEffort,
      workdir,
      sessionId,
      startedAt,
      finishedAt: null,
      elapsedMs: 0,
      steps: 0,
      maxSteps,
      contextWindow,
      lastPromptTokens: 0,
      contextUsagePct: 0,
      compactions: 0,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      modifiedFiles: [],
      finalOutput: "",
      error: null,
      trace: [],
    };

    this.store.addWorker(worker);

    // v0.3.0 自动记账：底层工人派发或带 sessionId 续聊返工自动写入 topology.events
    const taskFirstLine =
      task
        .split(/\r?\n/)
        .find((l) => l.trim().length > 0)
        ?.trim()
        .slice(0, 140) || name;
    this.store.appendTopologyEvent({
      swarmId: worker.swarmId,
      from: "coordinator",
      to: name,
      kind: isRework ? "rework" : "dispatch",
      text: isRework
        ? `基于会话 ${sessionId} 发起返工（${model} / ${reasoningEffort}）：${taskFirstLine}`
        : `派发${mode === "workspace-write" ? "改码" : "只读"}任务（${model} / ${reasoningEffort}）：${taskFirstLine}`,
      workerId,
      ...(threadId ? { threadId } : {}),
    });

    const controller = new AbortController();
    const promise = this._runWorkerLoop({
      worker,
      provider,
      apiKey,
      controller,
      initialImages,
    });
    this.activeJobs.set(workerId, { controller, promise });

    return { worker, promise };
  }

  async _compactMessages({
    messages,
    worker,
    provider,
    endpoint,
    apiKey,
    signal,
    pushTrace,
    estimatedTokens,
    contextWindow,
  }) {
    const systemMsg = messages[0];
    const nonSystem = messages.slice(1);
    const turns = splitIntoAtomicTurns(nonSystem);

    // 至少保留最新 2 个原子轮次；若总轮次不足以拆分则跳过压缩
    const keepTurnsCount = turns.length > 2 ? 2 : turns.length === 2 ? 1 : 0;
    if (keepTurnsCount === 0 || turns.length - keepTurnsCount <= 0) {
      return null;
    }

    const middleMessages = turns.slice(0, turns.length - keepTurnsCount).flat();
    let tailMessages = turns.slice(-keepTurnsCount).flat();

    // 防御性确保 tailMessages 不以孤立 tool 消息开头
    while (tailMessages.length > 0 && tailMessages[0]?.role === "tool") {
      middleMessages.push(tailMessages.shift());
    }

    if (middleMessages.length === 0) {
      return null;
    }

    const transcript = serializeMessagesForCompaction(middleMessages);
    const compactionBody = {
      model: worker.model,
      messages: [
        {
          role: "system",
          content:
            "你是上下文压缩器。请将历史执行记录压缩为精炼、高密度的结构化交接摘要，严禁编造未出现的事实、文件名或行号。",
        },
        {
          role: "user",
          content: [
            "请将以下代理执行历史整理为结构化交接摘要，必须覆盖：",
            "1. 原始任务目标与核心约束",
            "2. 已修改的文件列表与关键改动",
            "3. 已核实的代码坐标（file:line）与核心结论",
            "4. 尚未解决的问题与下一步计划",
            "",
            "--- 历史记录 ---",
            transcript,
          ].join("\n"),
        },
      ],
    };

    if (Number.isInteger(provider.maxTokens) && provider.maxTokens > 0) {
      compactionBody.max_tokens = Math.min(provider.maxTokens, 8192);
    }

    const beforePct = Math.min(100, Math.round((estimatedTokens / contextWindow) * 1000) / 10);
    const compRes = await this._callChatCompletionsWithRetry(
      endpoint,
      apiKey,
      compactionBody,
      signal,
      pushTrace
    );

    if (compRes.usage) {
      worker.usage.promptTokens += Number(compRes.usage.prompt_tokens || 0);
      worker.usage.completionTokens += Number(compRes.usage.completion_tokens || 0);
      worker.usage.totalTokens += Number(
        compRes.usage.total_tokens ||
          Number(compRes.usage.prompt_tokens || 0) + Number(compRes.usage.completion_tokens || 0)
      );
    }

    const summaryText = extractMessageContent(compRes.choices?.[0]?.message?.content).trim();
    if (!summaryText) {
      return null;
    }

    const summaryUserMsg = {
      role: "user",
      content: `[上下文已自动压缩 - 历史阶段交接摘要]\n\n${summaryText}\n\n请基于以上交接摘要以及紧随其后的近期工具记录继续完成任务。`,
    };

    const nextMessages = [systemMsg, summaryUserMsg];
    if (tailMessages.length > 0 && tailMessages[0]?.role === "user") {
      nextMessages.push({
        role: "assistant",
        content: "已收到历史阶段交接摘要，将继续执行后续任务。",
      });
    }
    nextMessages.push(...tailMessages);

    const afterTokens = Math.ceil(sumMessagesChars(nextMessages) / 3);
    const afterPct = Math.min(100, Math.round((afterTokens / contextWindow) * 1000) / 10);

    worker.compactions = (worker.compactions || 0) + 1;
    worker.lastPromptTokens = afterTokens;
    worker.contextUsagePct = afterPct;

    pushTrace({
      type: "compaction",
      summary: `上下文触及 80% 阈值，自动压缩 ${middleMessages.length} 条历史消息（第 ${worker.compactions} 次）`,
      detail: `压缩前估算 ${estimatedTokens} tokens (${beforePct}%) -> 压缩后估算 ${afterTokens} tokens (${afterPct}%)。\n摘要预览：${summaryText.slice(0, 400)}`,
    });

    return nextMessages;
  }

  async _runWorkerLoop({ worker, provider, apiKey, controller, initialImages = [] }) {
    const startTs = Date.now();
    const modifiedFiles = new Set(worker.modifiedFiles);
    // 真实指标采集：fileStats 记录每个文件的增删行数；contextStats 记录折叠/压缩统计
    const fileStats = new Map();
    worker.fileStats = [];
    worker.contextStats = {
      foldedCount: 0,
      foldedChars: 0,
      preFoldPeakTokens: 0,
      compactedFromTokens: 0,
    };
    const supportsVision = provider.supportsVision !== false;
    const contextWindow = Number(provider.contextWindow) || 800000;
    const maxRequestImages = Number(provider.maxRequestImages) || 16;
    let slotAcquired = false;
    let messages = null;

    const pushTrace = (entry) => {
      worker.trace.push({
        ts: new Date().toISOString(),
        step: worker.steps,
        ...entry,
      });
      if (worker.trace.length > 200) {
        worker.trace = worker.trace.slice(-200);
      }
      worker.elapsedMs = Date.now() - startTs;
      this.store.persistWorkers();
    };

    try {
      await this._acquireSlot(controller.signal);
      slotAcquired = true;

      // 构造当前用户消息（支持初始多模态图片）
      let userMessageContent = worker.task;
      if (initialImages.length > 0 && supportsVision) {
        userMessageContent = [{ type: "text", text: worker.task }];
        for (const img of initialImages) {
          userMessageContent.push({ type: "text", text: `图片: ${img.relPath}` });
          userMessageContent.push({ type: "image_url", image_url: { url: img.dataUrl } });
        }
      }

      // 加载或初始化会话历史
      const priorSession = this.store.loadSession(worker.sessionId);
      const systemPrompt = buildSystemPrompt(worker.mode, worker.workdir, supportsVision);

      if (priorSession && Array.isArray(priorSession.messages) && priorSession.messages.length > 0) {
        // 清理可能未闭合的断点工具调用，并剥离旧轮次的 reasoning_content（DeepSeek Thinking 协议）
        messages = stripReasoningContent(sanitizeMessagesForSave(priorSession.messages));
        if (messages[0]?.role === "system") {
          messages[0] = { role: "system", content: systemPrompt };
        } else {
          messages.unshift({ role: "system", content: systemPrompt });
        }
        messages.push({ role: "user", content: userMessageContent });
      } else {
        messages = [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessageContent },
        ];
      }

      const tools = getOpenAiToolSchemas(worker.mode, { supportsVision });
      const endpoint = `${provider.baseURL.replace(/\/+$/, "")}/chat/completions`;

      let lastKnownPromptTokens = 0;
      let lastUsageMsgCount = 0;
      let completed = false;

      for (let step = 1; step <= worker.maxSteps; step++) {
        if (controller.signal.aborted) {
          throw Object.assign(new Error("任务已被用户或编排器中止"), { isAbort: true });
        }

        worker.steps = step;

        // Tier 1：零成本自适应轻折叠（按上下文占用率动态调整阈值，保护近期 read_file 原文）
        const preFoldChars = sumMessagesChars(messages);
        const preFoldTokens = Math.round(preFoldChars / 3.2);
        const foldResult = foldOldMessages(messages, {
          maxRequestImages,
          contextWindow,
          currentTokens: preFoldTokens,
        });
        if (foldResult && foldResult.foldedCount > 0) {
          worker.contextStats.preFoldPeakTokens = Math.max(
            worker.contextStats.preFoldPeakTokens,
            preFoldTokens,
          );
          worker.contextStats.foldedCount += foldResult.foldedCount;
          worker.contextStats.foldedChars += Math.max(0, foldResult.foldedChars || 0);
        }

        // 估算当前上下文占用并更新实时指标
        let estimatedTokens =
          lastKnownPromptTokens > 0
            ? lastKnownPromptTokens + Math.ceil(sumMessagesChars(messages.slice(lastUsageMsgCount)) / 3)
            : Math.ceil(sumMessagesChars(messages) / 3);
        worker.contextWindow = contextWindow;
        worker.lastPromptTokens = estimatedTokens;
        worker.contextUsagePct = Math.min(100, Math.round((estimatedTokens / contextWindow) * 1000) / 10);

        // Tier 2：触及 80% contextWindow 自动执行单次无工具 LLM 压缩
        if (estimatedTokens >= contextWindow * COMPACTION_THRESHOLD_RATIO && messages.length > 6) {
          try {
            const compacted = await this._compactMessages({
              messages,
              worker,
              provider,
              endpoint,
              apiKey,
              signal: controller.signal,
              pushTrace,
              estimatedTokens,
              contextWindow,
            });
            if (compacted) {
              // 记录压缩前的 token 量（优先使用 lastPromptTokens，否则用估算值）
              const compactedFromTokens = worker.lastPromptTokens > 0 ? worker.lastPromptTokens : estimatedTokens;
              worker.contextStats.compactedFromTokens = compactedFromTokens;
              worker.contextStats.preFoldPeakTokens = Math.max(
                worker.contextStats.preFoldPeakTokens,
                compactedFromTokens,
              );
              messages = compacted;
              lastKnownPromptTokens = 0;
              lastUsageMsgCount = 0;
              estimatedTokens = Math.ceil(sumMessagesChars(messages) / 3);
              worker.lastPromptTokens = estimatedTokens;
              worker.contextUsagePct = Math.min(100, Math.round((estimatedTokens / contextWindow) * 1000) / 10);
            }
          } catch (compErr) {
            if (compErr?.isAbort || compErr?.name === "AbortError" || controller.signal.aborted) {
              throw compErr;
            }
            pushTrace({
              type: "compaction",
              summary: "自动压缩调用失败，将继续使用当前折叠上下文执行",
              detail: String(compErr?.message || compErr),
            });
          }
        }

        const body = {
          model: worker.model,
          messages,
          tools,
          tool_choice: "auto",
        };

        if (Number.isInteger(provider.maxTokens) && provider.maxTokens > 0) {
          body.max_tokens = provider.maxTokens;
        }

        // 仅在 reasoningEffort 为 low/high/max 且中转站支持推理深度时发送 reasoning_effort；off 时严格省略
        if (
          provider.supportsReasoning !== false &&
          REASONING_SEND_VALUES.has(worker.reasoningEffort)
        ) {
          body.reasoning_effort = worker.reasoningEffort;
        }

        const promptMsgCount = messages.length;
        const response = await this._callChatCompletionsWithRetry(
          endpoint,
          apiKey,
          body,
          controller.signal,
          pushTrace
        );

        if (response.usage) {
          const pTokens = Number(response.usage.prompt_tokens || 0);
          const cTokens = Number(response.usage.completion_tokens || 0);
          const tTokens = Number(response.usage.total_tokens || pTokens + cTokens);
          worker.usage.promptTokens += pTokens;
          worker.usage.completionTokens += cTokens;
          worker.usage.totalTokens += tTokens;
          if (pTokens > 0) {
            lastKnownPromptTokens = pTokens;
            lastUsageMsgCount = promptMsgCount;
            worker.lastPromptTokens = pTokens;
            worker.contextUsagePct = Math.min(100, Math.round((pTokens / contextWindow) * 1000) / 10);
          }
        }

        const choice = response.choices?.[0];
        const msg = choice?.message;
        if (!msg) {
          throw new Error("中转站响应缺少 choices[0].message");
        }

        const reasoningText = extractReasoningText(msg);
        const rawReasoningContent = extractRawReasoningContent(msg, reasoningText);
        if (reasoningText) {
          pushTrace({
            type: "thinking",
            summary: reasoningText.slice(0, 140),
            detail: reasoningText.slice(0, 1200),
          });
        }

        const assistantText = extractMessageContent(msg.content);
        const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];

        if (toolCalls.length === 0) {
          messages.push({ role: "assistant", content: assistantText });
          worker.finalOutput = assistantText || "(模型未返回文本输出)";
          pushTrace({
            type: "assistant",
            summary: (assistantText || "(空输出)").slice(0, 160),
            detail: assistantText.slice(0, 1200),
          });
          completed = true;
          break;
        }

        // 记录带 tool_calls 的 assistant 消息；若模型返回了 reasoning_content 则原样回传（P0 #1）
        const assistantToolMsg = {
          role: "assistant",
          content: assistantText || null,
          tool_calls: toolCalls,
        };
        if (rawReasoningContent) {
          assistantToolMsg.reasoning_content = rawReasoningContent;
        }
        messages.push(assistantToolMsg);

        if (assistantText) {
          pushTrace({
            type: "assistant",
            summary: assistantText.slice(0, 160),
            detail: assistantText.slice(0, 800),
          });
        }

        // 顺序执行本轮工具调用；若调用了 read_image，先向 role: "tool" 写入纯文本，待全部 tool 回复结束后再追加 1 条多模态 user 消息
        const stepLoadedImages = [];
        for (const tc of toolCalls) {
          if (controller.signal.aborted) {
            throw Object.assign(new Error("任务已被用户或编排器中止"), { isAbort: true });
          }

          const toolName = tc?.function?.name || "";
          const rawArgs = tc?.function?.arguments || "{}";
          let parsedArgs = {};
          let parseErr = null;
          try {
            parsedArgs = typeof rawArgs === "string" ? JSON.parse(rawArgs || "{}") : rawArgs || {};
          } catch (e) {
            parseErr = `参数 JSON 解析失败: ${e.message}`;
          }

          pushTrace({
            type: "tool_call",
            tool: toolName,
            summary: summarizeToolCall(toolName, parsedArgs),
            detail: typeof rawArgs === "string" ? rawArgs.slice(0, 600) : JSON.stringify(parsedArgs).slice(0, 600),
          });

          let toolOutput;
          if (parseErr) {
            toolOutput = `ERROR: ${parseErr}`;
          } else {
            try {
              toolOutput = await executeWorkspaceTool({
                mode: worker.mode,
                workdir: worker.workdir,
                toolName,
                args: parsedArgs,
                signal: controller.signal,
                modifiedFiles,
                fileStats,
                supportsVision,
              });
            } catch (err) {
              if (controller.signal.aborted) {
                throw Object.assign(new Error("任务已被用户或编排器中止"), { isAbort: true });
              }
              toolOutput = `ERROR: ${err.message}`;
            }
          }

          worker.modifiedFiles = Array.from(modifiedFiles);
          worker.fileStats = Array.from(fileStats.values());

          let outputStr;
          if (toolOutput && typeof toolOutput === "object" && toolOutput.__isImageResult === true) {
            outputStr = String(toolOutput.text || `已加载图片 ${toolOutput.relPath || ""}`);
            stepLoadedImages.push(toolOutput);
          } else {
            outputStr = String(toolOutput ?? "");
          }

          pushTrace({
            type: "tool_result",
            tool: toolName,
            summary: outputStr.split(/\r?\n/)[0]?.slice(0, 160) || "(ok)",
            detail: outputStr.slice(0, 1000),
          });

          messages.push({
            role: "tool",
            tool_call_id: tc.id || makeId("call"),
            name: toolName,
            content: outputStr.length > 32000 ? outputStr.slice(0, 32000) + "\n... [工具输出已截断]" : outputStr,
          });
        }

        // 所有 tool_call_id 均已回复后，统一注入本轮加载的图片内容（多模态兼容规范）
        if (stepLoadedImages.length > 0) {
          const imageParts = [{ type: "text", text: READ_IMAGE_INJECTION_HEADER }];
          for (const img of stepLoadedImages) {
            imageParts.push({ type: "text", text: `图片: ${img.relPath}` });
            imageParts.push({ type: "image_url", image_url: { url: img.dataUrl } });
          }
          messages.push({
            role: "user",
            content: imageParts,
          });
        }
      }

      // 若达到 maxSteps 仍未自然结束，做一次无工具收尾总结
      if (!completed && !controller.signal.aborted) {
        const tailPreFoldChars = sumMessagesChars(messages);
        const tailPreFoldTokens = Math.round(tailPreFoldChars / 3.2);
        const tailFold = foldOldMessages(messages, maxRequestImages);
        if (tailFold && tailFold.foldedCount > 0) {
          worker.contextStats.preFoldPeakTokens = Math.max(
            worker.contextStats.preFoldPeakTokens,
            tailPreFoldTokens,
          );
          worker.contextStats.foldedCount += tailFold.foldedCount;
          worker.contextStats.foldedChars += Math.max(0, tailFold.foldedChars || 0);
        }
        messages.push({
          role: "user",
          content: "已达到最大工具调用步数限制。请不再调用工具，立即基于已收集的事实给出完整总结。",
        });
        const wrapBody = {
          model: worker.model,
          messages,
        };
        if (Number.isInteger(provider.maxTokens) && provider.maxTokens > 0) {
          wrapBody.max_tokens = provider.maxTokens;
        }
        if (
          provider.supportsReasoning !== false &&
          REASONING_SEND_VALUES.has(worker.reasoningEffort)
        ) {
          wrapBody.reasoning_effort = worker.reasoningEffort;
        }
        try {
          const wrapRes = await this._callChatCompletionsWithRetry(
            endpoint,
            apiKey,
            wrapBody,
            controller.signal,
            pushTrace
          );
          if (wrapRes.usage) {
            const pTokens = Number(wrapRes.usage.prompt_tokens || 0);
            const cTokens = Number(wrapRes.usage.completion_tokens || 0);
            worker.usage.promptTokens += pTokens;
            worker.usage.completionTokens += cTokens;
            worker.usage.totalTokens += Number(wrapRes.usage.total_tokens || pTokens + cTokens);
            if (pTokens > 0) {
              worker.lastPromptTokens = pTokens;
              worker.contextUsagePct = Math.min(100, Math.round((pTokens / contextWindow) * 1000) / 10);
            }
          }
          const finalText = extractMessageContent(wrapRes.choices?.[0]?.message?.content);
          messages.push({ role: "assistant", content: finalText });
          worker.finalOutput = finalText || `[达到最大步数 ${worker.maxSteps}，已完成工具探索]`;
        } catch (wrapErr) {
          worker.finalOutput = `[达到最大步数 ${worker.maxSteps}，收尾汇总失败: ${wrapErr.message}]`;
        }
      }

      worker.modifiedFiles = Array.from(modifiedFiles);
      worker.fileStats = Array.from(fileStats.values());
      worker.status = "done";
      worker.finishedAt = new Date().toISOString();
      worker.elapsedMs = Date.now() - startTs;

      // 持久化会话上下文，供后续基于 sessionId 续聊返工
      this.store.saveSession(worker.sessionId, {
        workdir: worker.workdir,
        mode: worker.mode,
        providerId: worker.providerId,
        model: worker.model,
        messages: sanitizeMessagesForSave(messages),
      });
      this.store.persistWorkers();

      // v0.3.0 自动记账：底层工人完成报告
      const donePreview =
        String(worker.finalOutput || "")
          .split(/\r?\n/)
          .find((l) => l.trim().length > 0)
          ?.trim()
          .slice(0, 160) || "任务已完成";
      this.store.appendTopologyEvent({
        swarmId: worker.swarmId,
        from: worker.name,
        to: "coordinator",
        kind: "report",
        text: `任务完成（${worker.steps} 步${worker.modifiedFiles.length ? `，修改 ${worker.modifiedFiles.length} 个文件` : ""}）：${donePreview}`,
        workerId: worker.id,
      });
    } catch (err) {
      const isAbort = err?.isAbort || err?.name === "AbortError" || controller.signal.aborted;
      worker.modifiedFiles = Array.from(modifiedFiles);
      worker.fileStats = Array.from(fileStats.values());
      worker.status = isAbort ? "aborted" : "error";
      worker.error = isAbort ? "任务已被中止" : String(err?.message || err);
      worker.finishedAt = new Date().toISOString();
      worker.elapsedMs = Date.now() - startTs;

      // 断点会话保存：清理尾部未闭合 tool_calls 后落盘，便于调用方凭 sessionId 无缝续跑
      if (Array.isArray(messages) && messages.length > 0) {
        try {
          const sanitized = sanitizeMessagesForSave(messages);
          if (sanitized.length > 0) {
            this.store.saveSession(worker.sessionId, {
              workdir: worker.workdir,
              mode: worker.mode,
              providerId: worker.providerId,
              model: worker.model,
              messages: sanitized,
            });
          }
        } catch (saveErr) {
          console.error(`[hybrid-swarm:agent] 断点保存会话失败 (${worker.sessionId}): ${saveErr.message}`);
        }
      }

      pushTrace({
        type: "error",
        summary: worker.error.slice(0, 160),
        detail: worker.error,
      });
      this.store.persistWorkers();

      // v0.3.0 自动记账：底层工人失败或中止报告
      this.store.appendTopologyEvent({
        swarmId: worker.swarmId,
        from: worker.name,
        to: "coordinator",
        kind: isAbort ? "status" : "report",
        text: isAbort
          ? `任务已中止（已执行 ${worker.steps} 步）`
          : `任务失败（第 ${worker.steps} 步）：${String(worker.error || "").slice(0, 180)}`,
        workerId: worker.id,
      });
    } finally {
      // 兜底同步 fileStats，确保任何退出路径都能透出真实增删行数
      worker.fileStats = Array.from(fileStats.values());
      if (slotAcquired) {
        this._releaseSlot();
      }
      this.activeJobs.delete(worker.id);
      this.events.emit("worker_done", worker.id);
    }
  }

  async _callChatCompletionsWithRetry(endpoint, apiKey, body, signal, pushTrace) {
    let lastError;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
      try {
        return await this._callChatCompletions(endpoint, apiKey, body, signal);
      } catch (err) {
        lastError = err;
        if (signal?.aborted || err?.isAbort || err?.name === "AbortError") {
          throw err;
        }
        if (!isRetryableError(err) || attempt >= RETRY_DELAYS_MS.length) {
          throw err;
        }
        const delayMs = RETRY_DELAYS_MS[attempt];
        if (typeof pushTrace === "function") {
          pushTrace({
            type: "retry",
            summary: `请求遇到瞬时故障，${delayMs}ms 后执行第 ${attempt + 1}/${RETRY_DELAYS_MS.length} 次重试`,
            detail: String(err?.message || err),
          });
        }
        await abortableSleep(delayMs, signal);
      }
    }
    throw lastError;
  }

  async _callChatCompletions(endpoint, apiKey, body, signal) {
    const useStream = body.stream !== false;
    const reqBody = useStream
      ? {
          ...body,
          stream: true,
          stream_options: { include_usage: true },
        }
      : body;

    const headers = {
      "Content-Type": "application/json",
      Accept: useStream ? "text/event-stream, application/json" : "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(reqBody),
      signal,
    });

    if (!res.ok) {
      const rawText = await res.text().catch(() => "");
      // 严禁把 Authorization 或密钥带入错误信息
      const err = new Error(`中转站请求失败 (HTTP ${res.status}): ${rawText.slice(0, 500)}`);
      err.status = res.status;
      throw err;
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();

    // 关键回退：即使请求带了 stream: true，若服务端返回 application/json，直接按标准 JSON 解析
    if (!useStream || contentType.includes("application/json")) {
      const rawText = await res.text();
      try {
        return JSON.parse(rawText);
      } catch (err) {
        throw new Error(`中转站返回非 JSON 响应: ${err.message} (${rawText.slice(0, 200)})`);
      }
    }

    return await this._parseSseOrJsonResponse(res, signal);
  }

  async _parseSseOrJsonResponse(res, signal) {
    if (!res.body || typeof res.body.getReader !== "function") {
      const rawText = await res.text();
      return this._parseRawSseOrJsonText(rawText);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");

    const onAbort = () => {
      reader.cancel().catch(() => {});
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    let mode = "unknown"; // "sse" | "json" | "unknown"
    const jsonChunks = [];
    let lineBuffer = "";

    const state = {
      id: null,
      model: null,
      finishReason: null,
      usage: null,
      contentParts: [],
      reasoningContentParts: [],
      reasoningParts: [],
      toolCallsMap: new Map(),
      validEvents: 0,
    };

    const processLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line || line.startsWith(":")) return;
      if (!line.startsWith("data:")) return;

      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") return;

      let chunk;
      try {
        chunk = JSON.parse(dataStr);
      } catch {
        return;
      }

      if (chunk?.error) {
        const errMsg =
          typeof chunk.error === "string"
            ? chunk.error
            : chunk.error.message || JSON.stringify(chunk.error).slice(0, 300);
        const err = new Error(`中转站流式响应返回错误: ${errMsg}`);
        if (typeof chunk.error.status === "number") err.status = chunk.error.status;
        throw err;
      }

      state.validEvents++;
      if (chunk.id) state.id = chunk.id;
      if (chunk.model) state.model = chunk.model;
      if (chunk.usage) state.usage = chunk.usage;

      const choice = chunk.choices?.[0];
      if (!choice) return;

      if (choice.finish_reason) state.finishReason = choice.finish_reason;
      const delta = choice.delta || choice.message;
      if (!delta || typeof delta !== "object") return;

      if (typeof delta.content === "string" && delta.content.length > 0) {
        state.contentParts.push(delta.content);
      }
      if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
        state.reasoningContentParts.push(delta.reasoning_content);
      }
      if (typeof delta.reasoning === "string" && delta.reasoning.length > 0) {
        state.reasoningParts.push(delta.reasoning);
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const tcDelta of delta.tool_calls) {
          if (!tcDelta || typeof tcDelta !== "object") continue;
          let idx;
          if (typeof tcDelta.index === "number") {
            idx = tcDelta.index;
          } else if (tcDelta.id) {
            idx = state.toolCallsMap.size;
          } else {
            idx = Math.max(0, state.toolCallsMap.size - 1);
          }

          let entry = state.toolCallsMap.get(idx);
          if (!entry) {
            entry = {
              id: "",
              type: "function",
              function: { name: "", arguments: "" },
            };
            state.toolCallsMap.set(idx, entry);
          }

          if (typeof tcDelta.id === "string" && tcDelta.id) {
            entry.id = tcDelta.id;
          }
          if (typeof tcDelta.type === "string" && tcDelta.type) {
            entry.type = tcDelta.type;
          }
          if (tcDelta.function && typeof tcDelta.function === "object") {
            if (typeof tcDelta.function.name === "string" && tcDelta.function.name) {
              entry.function.name += tcDelta.function.name;
            }
            if (typeof tcDelta.function.arguments === "string") {
              entry.function.arguments += tcDelta.function.arguments;
            }
          }
        }
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        if (!text) continue;

        if (mode === "unknown") {
          const trimmedStart = (lineBuffer + text).trimStart();
          if (!trimmedStart) {
            lineBuffer += text;
            continue;
          }
          if (trimmedStart.startsWith("{")) {
            mode = "json";
            jsonChunks.push(lineBuffer + text);
            lineBuffer = "";
            continue;
          }
          mode = "sse";
        }

        if (mode === "json") {
          jsonChunks.push(text);
          continue;
        }

        lineBuffer += text;
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? "";
        for (const l of lines) {
          processLine(l);
        }
      }

      const tail = decoder.decode();
      if (mode === "json") {
        if (tail) jsonChunks.push(tail);
        const fullJson = jsonChunks.join("");
        try {
          return JSON.parse(fullJson);
        } catch (err) {
          throw new Error(`中转站返回非 JSON 响应: ${err.message} (${fullJson.slice(0, 200)})`);
        }
      }

      if (tail) lineBuffer += tail;
      if (lineBuffer.trim()) {
        // 兜底：若整个响应无换行且是单个 JSON 对象
        if (mode === "unknown" && lineBuffer.trimStart().startsWith("{")) {
          try {
            return JSON.parse(lineBuffer.trim());
          } catch (err) {
            throw new Error(`中转站返回非 JSON 响应: ${err.message} (${lineBuffer.slice(0, 200)})`);
          }
        }
        for (const l of lineBuffer.split(/\r?\n/)) {
          processLine(l);
        }
      }
    } catch (err) {
      if (signal?.aborted) {
        throw Object.assign(new Error("任务已被用户或编排器中止"), { isAbort: true });
      }
      throw err;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }

    if (
      state.validEvents === 0 &&
      state.contentParts.length === 0 &&
      state.reasoningContentParts.length === 0 &&
      state.reasoningParts.length === 0 &&
      state.toolCallsMap.size === 0
    ) {
      const err = new Error("流式响应提前中断，未收到有效数据");
      err.isTransient = true;
      throw err;
    }

    const sortedToolCalls = Array.from(state.toolCallsMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, tc], idx) => ({
        id: tc.id || makeId(`call_${idx}`),
        type: tc.type || "function",
        function: {
          name: tc.function.name,
          arguments: tc.function.arguments,
        },
      }));

    const message = {
      role: "assistant",
      content: state.contentParts.join(""),
    };
    if (state.reasoningContentParts.length > 0) {
      message.reasoning_content = state.reasoningContentParts.join("");
    } else if (state.reasoningParts.length > 0) {
      message.reasoning = state.reasoningParts.join("");
    }
    if (sortedToolCalls.length > 0) {
      message.tool_calls = sortedToolCalls;
    }

    return {
      id: state.id,
      model: state.model,
      choices: [
        {
          index: 0,
          message,
          finish_reason: state.finishReason,
        },
      ],
      ...(state.usage ? { usage: state.usage } : {}),
    };
  }

  _parseRawSseOrJsonText(rawText) {
    const trimmed = String(rawText || "").trim();
    if (trimmed.startsWith("{")) {
      return JSON.parse(trimmed);
    }
    const contentParts = [];
    const reasoningContentParts = [];
    const reasoningParts = [];
    const toolCallsMap = new Map();
    let usage = null;
    let finishReason = null;
    let id = null;
    let model = null;
    let validEvents = 0;

    for (const rawLine of trimmed.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") continue;
      let chunk;
      try {
        chunk = JSON.parse(dataStr);
      } catch {
        continue;
      }
      validEvents++;
      if (chunk.id) id = chunk.id;
      if (chunk.model) model = chunk.model;
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta || choice.message;
      if (!delta) continue;
      if (typeof delta.content === "string" && delta.content) contentParts.push(delta.content);
      if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
        reasoningContentParts.push(delta.reasoning_content);
      }
      if (typeof delta.reasoning === "string" && delta.reasoning) reasoningParts.push(delta.reasoning);
      if (Array.isArray(delta.tool_calls)) {
        for (const tcDelta of delta.tool_calls) {
          const idx = typeof tcDelta.index === "number" ? tcDelta.index : toolCallsMap.size;
          let entry = toolCallsMap.get(idx);
          if (!entry) {
            entry = { id: "", type: "function", function: { name: "", arguments: "" } };
            toolCallsMap.set(idx, entry);
          }
          if (tcDelta.id) entry.id = tcDelta.id;
          if (tcDelta.type) entry.type = tcDelta.type;
          if (tcDelta.function?.name) entry.function.name += tcDelta.function.name;
          if (typeof tcDelta.function?.arguments === "string") {
            entry.function.arguments += tcDelta.function.arguments;
          }
        }
      }
    }

    if (validEvents === 0) {
      const err = new Error(`中转站返回非 JSON/SSE 响应 (${trimmed.slice(0, 200)})`);
      err.isTransient = true;
      throw err;
    }

    const sortedToolCalls = Array.from(toolCallsMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, tc], idx) => ({
        id: tc.id || makeId(`call_${idx}`),
        type: tc.type || "function",
        function: tc.function,
      }));

    const message = {
      role: "assistant",
      content: contentParts.join(""),
    };
    if (reasoningContentParts.length > 0) message.reasoning_content = reasoningContentParts.join("");
    else if (reasoningParts.length > 0) message.reasoning = reasoningParts.join("");
    if (sortedToolCalls.length > 0) message.tool_calls = sortedToolCalls;

    return {
      id,
      model,
      choices: [{ index: 0, message, finish_reason: finishReason }],
      ...(usage ? { usage } : {}),
    };
  }

  stopWorker(workerId) {
    const worker = this.store.getWorker(workerId);
    if (!worker) {
      throw new Error(`未找到任务: ${workerId}`);
    }
    const job = this.activeJobs.get(workerId);
    if (job) {
      job.controller.abort();
    } else if (worker.status === "running") {
      worker.status = "aborted";
      worker.finishedAt = new Date().toISOString();
      worker.error = "任务已被中止";
      this.store.persistWorkers();
      this.store.appendTopologyEvent({
        swarmId: worker.swarmId,
        from: worker.name,
        to: "coordinator",
        kind: "status",
        text: "任务已被手动中止",
        workerId: worker.id,
      });
      this.events.emit("worker_done", workerId);
    }
    return worker;
  }

  async waitWorkers(workerIds, timeoutSeconds = 180) {
    const ids = Array.isArray(workerIds) ? workerIds.map((x) => String(x).trim()).filter(Boolean) : [];
    const timeoutMs = Math.max(1000, Math.min(600000, Number(timeoutSeconds || 180) * 1000));

    const getPending = () =>
      ids.filter((id) => {
        const w = this.store.getWorker(id);
        return w && w.status === "running";
      });

    if (getPending().length === 0) {
      return {
        completed: true,
        timedOut: false,
        pendingIds: [],
        workers: ids
          .map((id) => this.store.getWorker(id))
          .filter(Boolean)
          .map((w) => this.store.formatWorker(w, { includeTrace: false })),
      };
    }

    let timedOut = false;
    await new Promise((resolve) => {
      const checkDone = () => {
        if (getPending().length === 0) {
          cleanup();
          resolve();
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        cleanup();
        resolve();
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        this.events.off("worker_done", checkDone);
      };
      this.events.on("worker_done", checkDone);
      checkDone();
    });

    const pendingIds = getPending();
    return {
      completed: pendingIds.length === 0,
      timedOut: timedOut && pendingIds.length > 0,
      pendingIds,
      workers: ids
        .map((id) => this.store.getWorker(id))
        .filter(Boolean)
        .map((w) => this.store.formatWorker(w, { includeTrace: false })),
    };
  }
}
