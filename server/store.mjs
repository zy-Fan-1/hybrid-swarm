import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { readAgyConversationTelemetry, readAgyQuotaSnapshot } from "./agy-telemetry.mjs";

/**
 * Antigravity 可选模型目录（严格对齐宿主支持列表）
 */
export const AGY_MODELS = [
  { id: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (Extra High)", group: "Gemini 4 Neon" },
  { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", group: "Gemini 4 Neon" },
  { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)", group: "Gemini 4 Neon" },
  { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)", group: "Gemini 4 Neon" },

  { id: "gemini-4-hydrogen-xhigh", label: "Gemini 4 Hydrogen (Extra High)", group: "Gemini 4 Hydrogen" },
  { id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)", group: "Gemini 4 Hydrogen" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)", group: "Gemini 4 Hydrogen" },
  { id: "gemini-4-hydrogen-low", label: "Gemini 4 Hydrogen (Low)", group: "Gemini 4 Hydrogen" },

  { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)", group: "Gemini 4 Carbon" },
  { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)", group: "Gemini 4 Carbon" },
  { id: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)", group: "Gemini 4 Carbon" },

  { id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)", group: "Claude Opus 5.5" },
  { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)", group: "Claude Opus 5.5" },
  { id: "claude-opus-5-5-low", label: "Claude Opus 5.5 (Low)", group: "Claude Opus 5.5" },

  { id: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)", group: "Claude Sonnet 5.5" },
  { id: "claude-sonnet-5-5-medium", label: "Claude Sonnet 5.5 (Medium)", group: "Claude Sonnet 5.5" },
  { id: "claude-sonnet-5-5-low", label: "Claude Sonnet 5.5 (Low)", group: "Claude Sonnet 5.5" },
];

const AGY_MODEL_MAP = new Map(AGY_MODELS.map((m) => [m.id, m.label]));

/**
 * AGY Subagent 可选能力档位（L2 中层使用 Subagent 调度 L3 时使用）
 */
export const SUBAGENT_MODELS = [
  { id: "inherit", label: "Inherit（跟随当前主对话）", desc: "100% 沿用 L1 当前模型与思考深度" },
  { id: "pro", label: "Pro（强推理 · 复杂攻坚）", desc: "适合疑难模块与高复杂度架构拆解" },
  { id: "flash", label: "Flash（推荐 · 轻量快跑）", desc: "适合日常 L2 带队、验收与调度 L3" },
  { id: "flash_lite", label: "Flash Lite（极速极省）", desc: "适合极简汇总与轻量核对" },
];

const SUBAGENT_MODEL_MAP = new Map(SUBAGENT_MODELS.map((m) => [m.id, m.label]));

export const VALID_MID_MODES = new Set(["auto", "always", "off"]);
export const VALID_MID_BACKENDS = new Set(["agy", "relay"]);
export const VALID_REASONING_EFFORTS = new Set(["off", "low", "high", "max"]);
export const VALID_WORKER_MODES = new Set(["read-only", "workspace-write"]);
export const VALID_TASK_CARD_MODES = new Set(["auto", "always", "off"]);

const VALID_TIERS = new Set(["top", "mid", "bottom"]);
const VALID_DIFFICULTIES = new Set(["L1", "L2", "L3"]);
const VALID_MEMBER_STATUSES = new Set(["running", "done", "waiting", "error", "aborted", "idle"]);
const VALID_EVENT_KINDS = new Set(["dispatch", "rework", "report", "card", "status", "message"]);
const VALID_CARD_STAGES = new Set(["preflight", "midway"]);
const VALID_QUESTION_TYPES = new Set(["single", "multi", "text"]);

function makeStoreId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

function createEmptyTopology() {
  return {
    goal: { title: "", line: "" },
    threads: [],
    members: [],
    events: [],
    nextSeq: 1,
    startedAt: null,
    updatedAt: new Date().toISOString(),
  };
}

export function getDefaultDataDir() {
  return path.join(os.homedir(), ".gemini", "config", "plugins", "hybrid-swarm", ".data");
}

export function createDefaultConfig() {
  return {
    topTier: {
      model: "gemini-4-neon-high",
      label: "Gemini 4 Neon (High)",
    },
    midTier: {
      enabledMode: "auto",
      backend: "agy",
      model: "flash",
      label: "Flash（推荐 · 轻量快跑）",
      providerId: "d1",
      relayModel: "",
      reasoningEffort: "high",
    },
    bottomTier: {
      providerId: "d1",
      model: "deepseek-v4.1-flash-1017",
      reasoningEffort: "high",
      defaultMode: "read-only",
      maxConcurrency: 4,
      maxSteps: 20,
    },
    strategies: {
      phase1CoordMapOnly: true,
      autoWorktreeOnWrite: true,
      skipMidTierForSmallTasks: true,
      taskCardMode: "auto",
    },
    providers: [
      {
        id: "d1",
        displayName: "DeepSeek D1 (本地路由)",
        baseURL: "http://127.0.0.1:18787/v1",
        apiKeyEnv: "D1_API_KEY",
        defaultModel: "deepseek-v4.1-flash-1017",
        models: ["deepseek-v4.1-flash-1017"],
        supportsReasoning: true,
        contextWindow: 800000,
        maxTokens: 64000,
        supportsVision: true,
        maxRequestImages: 16,
      },
    ],
  };
}

function clampInt(val, min, max, fallback) {
  if (val === undefined || val === null || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeModelsList(rawModels, defaultModel) {
  let list = [];
  if (Array.isArray(rawModels)) {
    list = rawModels.map((s) => String(s ?? "").trim()).filter(Boolean);
  } else if (typeof rawModels === "string") {
    list = rawModels
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const seen = new Set();
  const unique = [];
  for (const m of list) {
    if (!seen.has(m)) {
      seen.add(m);
      unique.push(m);
    }
  }
  const trimmedDefault = typeof defaultModel === "string" ? defaultModel.trim() : "";
  if (trimmedDefault && !seen.has(trimmedDefault)) {
    unique.unshift(trimmedDefault);
  }
  return unique;
}

function normalizeProvider(raw, existing = null) {
  const id = String(raw?.id ?? "").trim();
  if (!id) throw new Error("Provider id 不能为空");
  if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new Error("Provider id 仅支持字母、数字、点、下划线和连字符");
  }

  const baseURL = String(raw?.baseURL ?? "").trim().replace(/\/+$/, "");
  if (!baseURL) throw new Error("Provider baseURL 不能为空");
  let parsedUrl;
  try {
    parsedUrl = new URL(baseURL);
  } catch {
    throw new Error(`无效的 baseURL: ${baseURL}`);
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("baseURL 必须使用 http:// 或 https:// 协议");
  }

  const displayName = String(raw?.displayName ?? "").trim() || id;
  const rawDefault = String(raw?.defaultModel ?? "").trim();
  const models = normalizeModelsList(raw?.models, rawDefault);
  const defaultModel = rawDefault || models[0] || "";
  const apiKeyEnv = String(raw?.apiKeyEnv ?? "").trim();
  const supportsReasoning =
    raw?.supportsReasoning !== undefined
      ? raw.supportsReasoning !== false
      : existing
        ? existing.supportsReasoning !== false
        : true;

  const defaultMaxTokens = id === "d1" ? 64000 : 16384;
  const contextWindow = clampInt(
    raw?.contextWindow !== undefined && raw?.contextWindow !== null && raw?.contextWindow !== ""
      ? raw.contextWindow
      : existing?.contextWindow,
    4096,
    4000000,
    800000
  );
  const maxTokens = clampInt(
    raw?.maxTokens !== undefined && raw?.maxTokens !== null && raw?.maxTokens !== ""
      ? raw.maxTokens
      : existing?.maxTokens,
    256,
    256000,
    defaultMaxTokens
  );
  const supportsVision =
    raw?.supportsVision !== undefined
      ? raw.supportsVision !== false
      : existing
        ? existing.supportsVision !== false
        : true;
  const maxRequestImages = clampInt(
    raw?.maxRequestImages !== undefined && raw?.maxRequestImages !== null && raw?.maxRequestImages !== ""
      ? raw.maxRequestImages
      : existing?.maxRequestImages,
    1,
    64,
    16
  );

  return {
    id,
    displayName,
    baseURL,
    apiKeyEnv,
    defaultModel,
    models,
    supportsReasoning,
    contextWindow,
    maxTokens,
    supportsVision,
    maxRequestImages,
  };
}

function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[hybrid-swarm:store] 读取 JSON 失败 (${path.basename(filePath)}): ${err.message}`);
    return fallback;
  }
}

function safeWriteJson(filePath, data, { secret = false } = {}) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(data, null, 2) + "\n";
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: secret ? 0o600 : 0o644 });
    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      // Windows 上若目标文件短暂被占用则回退直接覆盖写入
      fs.writeFileSync(filePath, payload, { encoding: "utf8", mode: secret ? 0o600 : 0o644 });
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // 忽略临时文件清理失败
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

function truncateText(text, maxChars) {
  if (typeof text !== "string") return text;
  if (text.length <= maxChars) return text;
  return text.slice(0, maxChars) + `\n... [已截断，原始长度 ${text.length} 字符]`;
}

function safeSwarmFileName(swarmId) {
  const safe = String(swarmId || "default").trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  return safe || "default";
}

function normalizeSwarmId(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  return s.slice(0, 96);
}

const GENERIC_SWARM_TITLES = new Set(["", "默认蜂群", "历史默认蜂群", "新蜂群", "Hybrid Swarm 控制台", "Hybrid Swarm 混合蜂群执行中"]);

export class HybridSwarmStore {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir || getDefaultDataDir());
    this.configPath = path.join(this.dataDir, "config.json");
    this.secretsPath = path.join(this.dataDir, "secrets.json");
    this.workersPath = path.join(this.dataDir, "workers.json");
    this.topologyPath = path.join(this.dataDir, "topology.json");
    this.topologiesDir = path.join(this.dataDir, "topologies");
    this.swarmsPath = path.join(this.dataDir, "swarms.json");
    this.cardsPath = path.join(this.dataDir, "cards.json");
    this.sessionsDir = path.join(this.dataDir, "sessions");

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    fs.mkdirSync(this.topologiesDir, { recursive: true });

    this.config = this._loadConfig();
    this.secrets = this._loadSecrets();
    this.workers = this._loadWorkers();
    this.cards = this._loadCards();
    this.topologies = new Map();
    this.swarmsState = this._loadSwarms();
  }

  _loadConfig() {
    const defaults = createDefaultConfig();
    const raw = safeReadJson(this.configPath, null);
    if (!raw || typeof raw !== "object") {
      safeWriteJson(this.configPath, defaults);
      return defaults;
    }

    const topModel = String(raw.topTier?.model || defaults.topTier.model);
    const midBackend = VALID_MID_BACKENDS.has(raw.midTier?.backend)
      ? raw.midTier.backend
      : defaults.midTier.backend;
    const rawMidModel = String(raw.midTier?.model || defaults.midTier.model);
    // 兼容旧版 /swarm 模型名：Subagent 模式仅支持 flash/inherit/pro/flash_lite
    const midModel =
      midBackend === "agy" && !SUBAGENT_MODEL_MAP.has(rawMidModel)
        ? defaults.midTier.model
        : rawMidModel;
    const midMode = VALID_MID_MODES.has(raw.midTier?.enabledMode)
      ? raw.midTier.enabledMode
      : defaults.midTier.enabledMode;
    const midReasoning = VALID_REASONING_EFFORTS.has(raw.midTier?.reasoningEffort)
      ? raw.midTier.reasoningEffort
      : defaults.midTier.reasoningEffort;

    const reasoningEffort = VALID_REASONING_EFFORTS.has(raw.bottomTier?.reasoningEffort)
      ? raw.bottomTier.reasoningEffort
      : defaults.bottomTier.reasoningEffort;

    const defaultMode = VALID_WORKER_MODES.has(raw.bottomTier?.defaultMode)
      ? raw.bottomTier.defaultMode
      : defaults.bottomTier.defaultMode;

    let providers = defaults.providers;
    if (Array.isArray(raw.providers) && raw.providers.length > 0) {
      const parsed = [];
      for (const p of raw.providers) {
        try {
          parsed.push(normalizeProvider(p));
        } catch (err) {
          console.error(`[hybrid-swarm:store] 跳过无效 provider 配置: ${err.message}`);
        }
      }
      if (parsed.length > 0) providers = parsed;
    }

    const merged = {
      topTier: {
        model: topModel,
        label: String(raw.topTier?.label || AGY_MODEL_MAP.get(topModel) || topModel),
      },
      midTier: {
        enabledMode: midMode,
        backend: midBackend,
        model: midModel,
        label: String(
          (midBackend === "agy" ? SUBAGENT_MODEL_MAP.get(midModel) : null) ||
            raw.midTier?.label ||
            AGY_MODEL_MAP.get(midModel) ||
            midModel
        ),
        providerId: String(raw.midTier?.providerId || providers[0]?.id || defaults.midTier.providerId),
        relayModel: String(raw.midTier?.relayModel ?? defaults.midTier.relayModel),
        reasoningEffort: midReasoning,
      },
      bottomTier: {
        providerId: String(raw.bottomTier?.providerId || providers[0]?.id || defaults.bottomTier.providerId),
        model: String(raw.bottomTier?.model || defaults.bottomTier.model),
        reasoningEffort,
        defaultMode,
        maxConcurrency: clampInt(raw.bottomTier?.maxConcurrency, 1, 16, defaults.bottomTier.maxConcurrency),
        maxSteps: clampInt(raw.bottomTier?.maxSteps, 1, 60, defaults.bottomTier.maxSteps),
      },
      strategies: {
        phase1CoordMapOnly: raw.strategies?.phase1CoordMapOnly !== false,
        autoWorktreeOnWrite: raw.strategies?.autoWorktreeOnWrite !== false,
        skipMidTierForSmallTasks: raw.strategies?.skipMidTierForSmallTasks !== false,
        taskCardMode: VALID_TASK_CARD_MODES.has(raw.strategies?.taskCardMode)
          ? raw.strategies.taskCardMode
          : defaults.strategies.taskCardMode,
      },
      providers,
    };

    return merged;
  }

  _loadSecrets() {
    const raw = safeReadJson(this.secretsPath, {});
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "string" && v.trim()) {
        out[k] = v.trim();
      }
    }
    return out;
  }

  _loadWorkers() {
    const raw = safeReadJson(this.workersPath, []);
    if (!Array.isArray(raw)) return [];
    let dirty = false;
    const nowIso = new Date().toISOString();
    const normalized = raw.slice(0, 150).map((w) => {
      if (!w || typeof w !== "object") return w;
      const base = w.swarmId ? w : { ...w, swarmId: "default" };
      if (!w.swarmId) dirty = true;
      if (base.status === "running") {
        dirty = true;
        return {
          ...base,
          status: "aborted",
          finishedAt: nowIso,
          error: base.error || "服务已重启，先前运行中的任务已中断",
        };
      }
      return base;
    });
    if (dirty) {
      safeWriteJson(this.workersPath, normalized);
    }
    return normalized;
  }

  _persistConfig() {
    safeWriteJson(this.configPath, this.config);
  }

  _persistSecrets() {
    safeWriteJson(this.secretsPath, this.secrets, { secret: true });
  }

  persistWorkers() {
    if (this.workers.length > 150) {
      this.workers = this.workers.slice(0, 150);
    }
    safeWriteJson(this.workersPath, this.workers);
  }

  // =========================================================
  // v0.4.0 多蜂群（按会话隔离）管理 (swarms.json + topologies/)
  // =========================================================

  _loadSwarms() {
    const nowIso = new Date().toISOString();
    const raw = safeReadJson(this.swarmsPath, null);
    if (raw && typeof raw === "object" && Array.isArray(raw.swarms) && raw.swarms.length > 0) {
      const seen = new Set();
      const swarms = [];
      for (const s of raw.swarms) {
        const id = normalizeSwarmId(s?.id);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        swarms.push({
          id,
          title: truncateText(String(s?.title || "").trim() || (id === "default" ? "默认蜂群" : "新蜂群"), 80),
          createdAt: typeof s?.createdAt === "string" ? s.createdAt : nowIso,
          updatedAt: typeof s?.updatedAt === "string" ? s.updatedAt : nowIso,
        });
      }
      if (swarms.length > 0) {
        const activeSwarmId = seen.has(raw.activeSwarmId) ? raw.activeSwarmId : swarms[0].id;
        return { activeSwarmId, swarms: swarms.slice(0, 50) };
      }
    }

    // 首次升级迁移：从既有 topology.json / workers / cards 初始化 default 蜂群
    const legacyTopo = this._getTopology("default");
    const initialTitle = legacyTopo.goal.title || (this.workers.length > 0 ? "历史默认蜂群" : "默认蜂群");
    const state = {
      activeSwarmId: "default",
      swarms: [
        {
          id: "default",
          title: truncateText(initialTitle, 80),
          createdAt: legacyTopo.startedAt || nowIso,
          updatedAt: legacyTopo.updatedAt || nowIso,
        },
      ],
    };
    safeWriteJson(this.swarmsPath, state);
    return state;
  }

  _persistSwarms() {
    if (this.swarmsState.swarms.length > 50) {
      this.swarmsState.swarms = this.swarmsState.swarms.slice(0, 50);
    }
    safeWriteJson(this.swarmsPath, this.swarmsState);
  }

  getActiveSwarmId() {
    return this.swarmsState?.activeSwarmId || "default";
  }

  resolveSwarmId(swarmId) {
    const clean = normalizeSwarmId(swarmId);
    if (!clean) return this.getActiveSwarmId();
    return clean;
  }

  ensureSwarm(swarmId, { title, activate = false } = {}) {
    const id = this.resolveSwarmId(swarmId);
    const nowIso = new Date().toISOString();
    const cleanTitle = title !== undefined ? truncateText(String(title || "").trim(), 80) : "";

    let entry = this.swarmsState.swarms.find((s) => s.id === id);
    let dirty = false;

    if (!entry) {
      entry = {
        id,
        title: cleanTitle || (id === "default" ? "默认蜂群" : "新蜂群"),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.swarmsState.swarms.unshift(entry);
      dirty = true;
    } else {
      if (cleanTitle && (GENERIC_SWARM_TITLES.has(entry.title) || title !== undefined)) {
        entry.title = cleanTitle;
        dirty = true;
      }
      entry.updatedAt = nowIso;
      dirty = true;
    }

    if (activate && this.swarmsState.activeSwarmId !== id) {
      this.swarmsState.activeSwarmId = id;
      dirty = true;
    }

    if (cleanTitle) {
      const topo = this._getTopology(id);
      if (!topo.goal.title) {
        topo.goal.title = cleanTitle;
        this._persistTopology(id, topo, { touchSwarm: false });
      }
    }

    if (dirty) {
      this._persistSwarms();
    }
    return entry;
  }

  createSwarm({ id, title } = {}) {
    const targetId = normalizeSwarmId(id) || makeStoreId("swarm");
    const cleanTitle = truncateText(String(title || "").trim(), 80) || "新蜂群";
    const entry = this.ensureSwarm(targetId, { title: cleanTitle, activate: true });
    // 确保独立拓扑文件存在
    const topo = this._getTopology(entry.id);
    if (!topo.goal.title && cleanTitle !== "新蜂群") {
      topo.goal.title = cleanTitle;
    }
    this._persistTopology(entry.id, topo, { touchSwarm: false });
    this._persistSwarms();
    return entry;
  }

  switchSwarm(swarmId) {
    const id = normalizeSwarmId(swarmId);
    if (!id) throw new Error("swarmId 不能为空");
    const entry = this.swarmsState.swarms.find((s) => s.id === id);
    if (!entry) {
      throw new Error(`未找到蜂群: ${id}`);
    }
    this.swarmsState.activeSwarmId = id;
    this._persistSwarms();
    return entry;
  }

  renameSwarm(swarmId, title) {
    const id = normalizeSwarmId(swarmId);
    if (!id) throw new Error("swarmId 不能为空");
    const cleanTitle = truncateText(String(title || "").trim(), 80);
    if (!cleanTitle) throw new Error("蜂群名称不能为空");
    const entry = this.swarmsState.swarms.find((s) => s.id === id);
    if (!entry) {
      throw new Error(`未找到蜂群: ${id}`);
    }
    const nowIso = new Date().toISOString();
    entry.title = cleanTitle;
    entry.updatedAt = nowIso;
    this._persistSwarms();

    const topo = this._getTopology(id);
    topo.goal.title = cleanTitle;
    this._persistTopology(id, topo, { touchSwarm: false });
    return entry;
  }

  deleteSwarm(swarmId) {
    const id = normalizeSwarmId(swarmId);
    if (!id) throw new Error("swarmId 不能为空");
    const idx = this.swarmsState.swarms.findIndex((s) => s.id === id);
    if (idx < 0) {
      throw new Error(`未找到蜂群: ${id}`);
    }
    const hasRunning = this.workers.some((w) => (w.swarmId || "default") === id && w.status === "running");
    if (hasRunning) {
      throw new Error("该蜂群仍有运行中的底层工人，请先中止任务后再删除");
    }

    this.swarmsState.swarms.splice(idx, 1);
    this.topologies.delete(id);
    try {
      const topoFile = this._topologyFilePath(id);
      if (fs.existsSync(topoFile)) fs.unlinkSync(topoFile);
    } catch {
      // ignore
    }

    const beforeWorkers = this.workers.length;
    this.workers = this.workers.filter((w) => (w.swarmId || "default") !== id);
    if (this.workers.length !== beforeWorkers) {
      this.persistWorkers();
    }

    const beforeCards = this.cards.length;
    this.cards = this.cards.filter((c) => (c.swarmId || "default") !== id);
    if (this.cards.length !== beforeCards) {
      this.persistCards();
    }

    if (this.swarmsState.swarms.length === 0) {
      const fresh = {
        id: makeStoreId("swarm"),
        title: "默认蜂群",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.swarmsState.swarms.push(fresh);
      this.swarmsState.activeSwarmId = fresh.id;
    } else if (this.swarmsState.activeSwarmId === id) {
      this.swarmsState.activeSwarmId = this.swarmsState.swarms[0].id;
    }

    this._persistSwarms();
    return { deletedId: id, activeSwarmId: this.swarmsState.activeSwarmId };
  }

  listSwarms(activeOverrideId = null) {
    const activeId = activeOverrideId || this.getActiveSwarmId();
    return this.swarmsState.swarms
      .slice()
      .sort((a, b) => (Date.parse(b.updatedAt || "") || 0) - (Date.parse(a.updatedAt || "") || 0))
      .map((s) => {
        const ws = this.workers.filter((w) => (w.swarmId || "default") === s.id);
        const runningWorkers = ws.filter((w) => w.status === "running").length;
        const pendingCards = this.cards.filter((c) => (c.swarmId || "default") === s.id && c.status === "pending").length;
        const topo = this._getTopology(s.id);
        const displayTitle =
          !GENERIC_SWARM_TITLES.has(s.title)
            ? s.title
            : topo.goal.title || s.title || "新蜂群";
        return {
          id: s.id,
          title: displayTitle,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          runningWorkers,
          totalWorkers: ws.length,
          pendingCards,
          isActive: s.id === activeId,
        };
      });
  }

  /**
   * 仅在服务端内部调用：按优先级解析 API Key（secrets.json > 环境变量），绝不对外暴露
   */
  resolveApiKey(provider) {
    if (!provider) return "";
    const stored = this.secrets[provider.id];
    if (typeof stored === "string" && stored.trim()) {
      return stored.trim();
    }
    if (provider.apiKeyEnv) {
      const envVal = process.env[provider.apiKeyEnv];
      if (typeof envVal === "string" && envVal.trim()) {
        return envVal.trim();
      }
    }
    return "";
  }

  getKeyStatus(provider) {
    const stored = this.secrets[provider.id];
    if (typeof stored === "string" && stored.trim()) {
      return { hasApiKey: true, keySource: "stored" };
    }
    if (provider.apiKeyEnv) {
      const envVal = process.env[provider.apiKeyEnv];
      if (typeof envVal === "string" && envVal.trim()) {
        return { hasApiKey: true, keySource: "env" };
      }
    }
    return { hasApiKey: false, keySource: "none" };
  }

  getProviderById(providerId) {
    return this.config.providers.find((p) => p.id === providerId) || null;
  }

  /**
   * 返回脱敏后的 provider 列表（只包含 hasApiKey 与 keySource，绝不含明文 key）
   */
  getSanitizedProviders() {
    return this.config.providers.map((p) => {
      const { hasApiKey, keySource } = this.getKeyStatus(p);
      const defaultMaxTokens = p.id === "d1" ? 64000 : 16384;
      return {
        id: p.id,
        displayName: p.displayName,
        baseURL: p.baseURL,
        defaultModel: p.defaultModel,
        models: [...p.models],
        apiKeyEnv: p.apiKeyEnv || "",
        supportsReasoning: p.supportsReasoning !== false,
        contextWindow: clampInt(p.contextWindow, 4096, 4000000, 800000),
        maxTokens: clampInt(p.maxTokens, 256, 256000, defaultMaxTokens),
        supportsVision: p.supportsVision !== false,
        maxRequestImages: clampInt(p.maxRequestImages, 1, 64, 16),
        hasApiKey,
        keySource,
      };
    });
  }

  getPublicConfig() {
    return {
      topTier: { ...this.config.topTier },
      midTier: { ...this.config.midTier },
      bottomTier: { ...this.config.bottomTier },
      strategies: { ...this.config.strategies },
    };
  }

  saveConfig(input) {
    const patch = input && typeof input === "object" && input.config && typeof input.config === "object"
      ? input.config
      : input || {};

    if (patch.topTier && typeof patch.topTier === "object") {
      const model = String(patch.topTier.model ?? this.config.topTier.model).trim() || this.config.topTier.model;
      const label = AGY_MODEL_MAP.get(model) || String(patch.topTier.label ?? "").trim() || model;
      this.config.topTier = { model, label };
    }

    if (patch.midTier && typeof patch.midTier === "object") {
      const prev = this.config.midTier;
      const backend = VALID_MID_BACKENDS.has(patch.midTier.backend)
        ? patch.midTier.backend
        : prev.backend || "agy";
      const rawModel = String(patch.midTier.model ?? prev.model).trim() || prev.model;
      const model =
        backend === "agy" && !SUBAGENT_MODEL_MAP.has(rawModel) ? "flash" : rawModel;
      const label =
        (backend === "agy" ? SUBAGENT_MODEL_MAP.get(model) : null) ||
        AGY_MODEL_MAP.get(model) ||
        String(patch.midTier.label ?? "").trim() ||
        model;
      const enabledMode = VALID_MID_MODES.has(patch.midTier.enabledMode)
        ? patch.midTier.enabledMode
        : prev.enabledMode;
      const providerId = String(patch.midTier.providerId ?? prev.providerId ?? this.config.bottomTier.providerId).trim() || this.config.bottomTier.providerId;
      const relayModel = String(patch.midTier.relayModel ?? prev.relayModel ?? "").trim();
      const reasoningEffort = VALID_REASONING_EFFORTS.has(patch.midTier.reasoningEffort)
        ? patch.midTier.reasoningEffort
        : prev.reasoningEffort || "high";
      this.config.midTier = { enabledMode, backend, model, label, providerId, relayModel, reasoningEffort };
    }

    if (patch.bottomTier && typeof patch.bottomTier === "object") {
      const bt = patch.bottomTier;
      const nextProviderId = String(bt.providerId ?? this.config.bottomTier.providerId).trim();
      const nextModel = String(bt.model ?? this.config.bottomTier.model).trim();
      this.config.bottomTier = {
        providerId: nextProviderId || this.config.bottomTier.providerId,
        model: nextModel || this.config.bottomTier.model,
        reasoningEffort: VALID_REASONING_EFFORTS.has(bt.reasoningEffort)
          ? bt.reasoningEffort
          : this.config.bottomTier.reasoningEffort,
        defaultMode: VALID_WORKER_MODES.has(bt.defaultMode)
          ? bt.defaultMode
          : this.config.bottomTier.defaultMode,
        maxConcurrency: clampInt(bt.maxConcurrency, 1, 16, this.config.bottomTier.maxConcurrency),
        maxSteps: clampInt(bt.maxSteps, 1, 60, this.config.bottomTier.maxSteps),
      };
    }

    if (patch.strategies && typeof patch.strategies === "object") {
      const st = patch.strategies;
      this.config.strategies = {
        phase1CoordMapOnly:
          typeof st.phase1CoordMapOnly === "boolean"
            ? st.phase1CoordMapOnly
            : this.config.strategies.phase1CoordMapOnly,
        autoWorktreeOnWrite:
          typeof st.autoWorktreeOnWrite === "boolean"
            ? st.autoWorktreeOnWrite
            : this.config.strategies.autoWorktreeOnWrite,
        skipMidTierForSmallTasks:
          typeof st.skipMidTierForSmallTasks === "boolean"
            ? st.skipMidTierForSmallTasks
            : this.config.strategies.skipMidTierForSmallTasks,
        taskCardMode: VALID_TASK_CARD_MODES.has(st.taskCardMode)
          ? st.taskCardMode
          : this.config.strategies.taskCardMode || "auto",
      };
    }

    this._persistConfig();
    return this.getPublicConfig();
  }

  upsertProvider(input) {
    const raw = input && typeof input === "object" && input.provider && typeof input.provider === "object"
      ? { ...input.provider, apiKey: input.apiKey ?? input.provider.apiKey, clearApiKey: input.clearApiKey ?? input.provider.clearApiKey }
      : input || {};

    const existing = this.getProviderById(String(raw?.id ?? "").trim());
    const normalized = normalizeProvider(raw, existing);
    const idx = this.config.providers.findIndex((p) => p.id === normalized.id);
    if (idx >= 0) {
      this.config.providers[idx] = normalized;
    } else {
      this.config.providers.push(normalized);
    }

    // 处理密钥更新：仅当提供非空 apiKey 时写入；留空则保留现有密钥；显式 clearApiKey 时清除
    if (raw.clearApiKey === true) {
      if (Object.prototype.hasOwnProperty.call(this.secrets, normalized.id)) {
        delete this.secrets[normalized.id];
        this._persistSecrets();
      }
    } else if (typeof raw.apiKey === "string" && raw.apiKey.trim().length > 0) {
      this.secrets[normalized.id] = raw.apiKey.trim();
      this._persistSecrets();
    }

    this._persistConfig();
    const { hasApiKey, keySource } = this.getKeyStatus(normalized);
    return {
      ...normalized,
      hasApiKey,
      keySource,
    };
  }

  deleteProvider(providerId) {
    const id = String(providerId ?? "").trim();
    if (!id) throw new Error("providerId 不能为空");
    const idx = this.config.providers.findIndex((p) => p.id === id);
    if (idx < 0) {
      throw new Error(`未找到中转站: ${id}`);
    }
    this.config.providers.splice(idx, 1);

    if (Object.prototype.hasOwnProperty.call(this.secrets, id)) {
      delete this.secrets[id];
      this._persistSecrets();
    }

    // 若当前底层选中了被删除的 provider，则自动切换到首个剩余 provider（若有）
    if (this.config.bottomTier.providerId === id && this.config.providers.length > 0) {
      const fallback = this.config.providers[0];
      this.config.bottomTier.providerId = fallback.id;
      if (fallback.defaultModel) {
        this.config.bottomTier.model = fallback.defaultModel;
      }
    }

    this._persistConfig();
    return id;
  }

  addWorker(worker) {
    const swarmId = this.resolveSwarmId(worker.swarmId);
    worker.swarmId = swarmId;
    this.ensureSwarm(swarmId, { activate: false });
    this.workers.unshift(worker);
    this.persistWorkers();
  }

  getWorker(workerId) {
    return this.workers.find((w) => w.id === workerId) || null;
  }

  getWorkersForSwarm(swarmId = null) {
    if (swarmId === "*") return this.workers;
    const targetId = this.resolveSwarmId(swarmId);
    return this.workers.filter((w) => (w.swarmId || "default") === targetId);
  }

  clearFinishedWorkers(swarmId = null) {
    const targetId = swarmId === "*" ? "*" : this.resolveSwarmId(swarmId);
    const before = this.workers.length;
    this.workers = this.workers.filter((w) => {
      if (w.status === "running") return true;
      if (targetId === "*") return false;
      return (w.swarmId || "default") !== targetId;
    });
    const removedCount = before - this.workers.length;
    if (removedCount > 0) {
      this.persistWorkers();
    }
    return removedCount;
  }

  /**
   * 序列化单个 worker，严格限制体积防止超过 MCP App 1 MiB 上限
   */
  formatWorker(w, { includeTrace = true, maxTraceEntries = 60, maxTraceDetailChars = 600, maxOutputChars = 12000 } = {}) {
    const now = Date.now();
    const startedMs = w.startedAt ? Date.parse(w.startedAt) : now;
    const elapsedMs =
      w.status === "running"
        ? Math.max(0, now - startedMs)
        : (typeof w.elapsedMs === "number" ? w.elapsedMs : 0);

    const provider = this.getProviderById(w.providerId);
    const contextWindow = clampInt(w.contextWindow, 4096, 4000000, provider?.contextWindow || 800000);
    const lastPromptTokens =
      typeof w.lastPromptTokens === "number" && Number.isFinite(w.lastPromptTokens)
        ? Math.max(0, Math.round(w.lastPromptTokens))
        : 0;
    const contextUsagePct =
      typeof w.contextUsagePct === "number" && Number.isFinite(w.contextUsagePct)
        ? Math.min(100, Math.max(0, Math.round(w.contextUsagePct * 10) / 10))
        : lastPromptTokens > 0
          ? Math.min(100, Math.round((lastPromptTokens / contextWindow) * 1000) / 10)
          : 0;
    const compactions =
      typeof w.compactions === "number" && Number.isFinite(w.compactions)
        ? Math.max(0, Math.round(w.compactions))
        : 0;

    const out = {
      id: w.id,
      swarmId: w.swarmId || "default",
      ...(w.threadId ? { threadId: w.threadId } : {}),
      tier: w.tier === "mid" ? "mid" : "bottom",
      name: w.name,
      task: truncateText(w.task || "", 2000),
      status: w.status,
      mode: w.mode,
      providerId: w.providerId,
      model: w.model,
      reasoningEffort: w.reasoningEffort,
      workdir: w.workdir,
      sessionId: w.sessionId,
      startedAt: w.startedAt,
      finishedAt: w.finishedAt || null,
      elapsedMs,
      steps: w.steps || 0,
      maxSteps: w.maxSteps || 20,
      contextWindow,
      lastPromptTokens,
      contextUsagePct,
      compactions,
      usage: {
        promptTokens: w.usage?.promptTokens || 0,
        completionTokens: w.usage?.completionTokens || 0,
        totalTokens: w.usage?.totalTokens || 0,
      },
      modifiedFiles: Array.isArray(w.modifiedFiles) ? [...w.modifiedFiles] : [],
      fileStats: Array.isArray(w.fileStats) ? w.fileStats : [],
      contextStats: w.contextStats && typeof w.contextStats === "object" ? w.contextStats : null,
      finalOutput: truncateText(w.finalOutput || "", maxOutputChars),
      error: w.error ? truncateText(String(w.error), 1500) : null,
    };

    if (includeTrace) {
      const rawTrace = Array.isArray(w.trace) ? w.trace : [];
      const sliced = rawTrace.length > maxTraceEntries ? rawTrace.slice(-maxTraceEntries) : rawTrace;
      out.trace = sliced.map((entry) => ({
        ts: entry.ts,
        step: entry.step,
        type: entry.type,
        ...(entry.tool ? { tool: entry.tool } : {}),
        ...(entry.summary ? { summary: truncateText(String(entry.summary), 300) } : {}),
        ...(entry.detail ? { detail: truncateText(String(entry.detail), maxTraceDetailChars) } : {}),
      }));
    } else {
      out.trace = [];
    }

    return out;
  }

  /**
   * 构造 UI / open_dashboard / app_get_state 统一状态快照（按 swarmId 隔离，严格控制在 1 MiB 以内）
   */
  getDashboardState({ includeTrace = true, swarmId = null } = {}) {
    const targetSwarmId = this.resolveSwarmId(swarmId);
    const scopedWorkers = this.getWorkersForSwarm(targetSwarmId);
    const workerCount = scopedWorkers.length;
    // 动态控制每个 worker 的 trace 和 output 预算，确保整体 JSON 远小于 1 MiB
    const maxWorkersInView = 40;
    const maxTraceEntries = workerCount > 15 ? 25 : 50;
    const maxTraceDetailChars = workerCount > 15 ? 300 : 500;
    const maxOutputChars = workerCount > 15 ? 4000 : 10000;

    return {
      activeSwarmId: targetSwarmId,
      swarms: this.listSwarms(targetSwarmId),
      agyQuota: readAgyQuotaSnapshot(),
      config: this.getPublicConfig(),
      providers: this.getSanitizedProviders(),
      workers: scopedWorkers.slice(0, maxWorkersInView).map((w) =>
        this.formatWorker(w, {
          includeTrace,
          maxTraceEntries,
          maxTraceDetailChars,
          maxOutputChars,
        })
      ),
      agyModels: AGY_MODELS,
      subagentModels: SUBAGENT_MODELS,
      swarmView: this.getSwarmView(targetSwarmId),
      taskCards: this.getSanitizedTaskCards(targetSwarmId),
    };
  }

  // =========================================================
  // v0.3.0 / v0.4.0 按蜂群隔离的拓扑与事件流持久化 (topologies/<swarmId>.json)
  // =========================================================

  _topologyFilePath(swarmId) {
    return path.join(this.topologiesDir, `${safeSwarmFileName(swarmId)}.json`);
  }

  _normalizeRawTopology(raw) {
    if (!raw || typeof raw !== "object") {
      return createEmptyTopology();
    }
    const events = Array.isArray(raw.events) ? raw.events.slice(-200) : [];
    const maxSeq = events.reduce((acc, e) => Math.max(acc, Number(e?.seq) || 0), 0);
    return {
      goal: {
        title: String(raw.goal?.title || "").trim(),
        line: String(raw.goal?.line || "").trim(),
      },
      threads: Array.isArray(raw.threads) ? raw.threads : [],
      members: Array.isArray(raw.members) ? raw.members : [],
      events,
      nextSeq: Math.max(Number(raw.nextSeq) || 1, maxSeq + 1),
      startedAt: typeof raw.startedAt === "string" ? raw.startedAt : null,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    };
  }

  _getTopology(swarmId = null) {
    const id = this.resolveSwarmId(swarmId);
    if (this.topologies.has(id)) {
      return this.topologies.get(id);
    }
    const filePath = this._topologyFilePath(id);
    let raw = safeReadJson(filePath, null);
    if (!raw && id === "default" && fs.existsSync(this.topologyPath)) {
      raw = safeReadJson(this.topologyPath, null);
    }
    const topo = this._normalizeRawTopology(raw);
    let dirty = false;
    if (Array.isArray(topo.members) && topo.members.length > 0) {
      const runningWorkerIds = new Set(
        (this.workers || [])
          .filter((w) => (w.swarmId || "default") === id && w.status === "running")
          .map((w) => w.id)
      );
      for (const m of topo.members) {
        if (m && m.status === "running" && (!m.workerId || !runningWorkerIds.has(m.workerId))) {
          m.status = "aborted";
          if (!m.latestMessage || m.latestMessage === "执行中…" || m.latestMessage === "正在推进…") {
            m.latestMessage = "服务已重启，先前运行中的任务已中断";
          }
          dirty = true;
        }
      }
    }
    this.topologies.set(id, topo);
    if (dirty && raw) {
      safeWriteJson(this._topologyFilePath(id), topo);
    }
    return topo;
  }

  _persistTopology(swarmId, topo, { touchSwarm = true } = {}) {
    const id = this.resolveSwarmId(swarmId);
    if (topo.events.length > 200) {
      topo.events = topo.events.slice(-200);
    }
    topo.updatedAt = new Date().toISOString();
    this.topologies.set(id, topo);
    safeWriteJson(this._topologyFilePath(id), topo);

    if (touchSwarm && this.swarmsState) {
      const entry = this.swarmsState.swarms.find((s) => s.id === id);
      if (entry) {
        entry.updatedAt = topo.updatedAt;
        if (topo.goal.title && GENERIC_SWARM_TITLES.has(entry.title)) {
          entry.title = truncateText(topo.goal.title, 80);
        }
        this._persistSwarms();
      }
    }
  }

  appendTopologyEvent({ from, to, kind = "message", text, workerId, threadId, swarmId }) {
    const id = this.resolveSwarmId(swarmId);
    this.ensureSwarm(id, { activate: false });
    const topo = this._getTopology(id);
    const nowIso = new Date().toISOString();
    const cleanText = truncateText(String(text ?? "").trim(), 800);
    if (!cleanText) return null;

    if (!topo.startedAt) {
      topo.startedAt = nowIso;
    }

    const seq = topo.nextSeq++;
    const ev = {
      seq,
      ts: nowIso,
      from: String(from || "coordinator").trim() || "coordinator",
      to: String(to || "all").trim() || "all",
      kind: VALID_EVENT_KINDS.has(kind) ? kind : "message",
      text: cleanText,
      ...(workerId ? { workerId: String(workerId) } : {}),
      ...(threadId ? { threadId: String(threadId) } : {}),
    };

    topo.events.push(ev);
    this._persistTopology(id, topo);
    return ev;
  }

  syncTopology(input = {}) {
    const goalTitleInput = input.goal && typeof input.goal === "object" ? input.goal.title : undefined;
    let id;
    if (input.createNew === true) {
      const created = this.createSwarm({
        title: goalTitleInput ? truncateText(String(goalTitleInput).trim(), 80) : "新蜂群",
      });
      id = created.id;
    } else {
      id = this.resolveSwarmId(input.swarmId);
      this.ensureSwarm(id, {
        title: goalTitleInput,
        activate: Boolean(input.swarmId),
      });
    }

    const nowIso = new Date().toISOString();
    let topo = this._getTopology(id);
    if (input.reset === true) {
      topo = createEmptyTopology();
      this.topologies.set(id, topo);
    }

    if (!topo.startedAt) {
      topo.startedAt = nowIso;
    }

    if (input.goal && typeof input.goal === "object") {
      topo.goal = {
        title:
          input.goal.title !== undefined
            ? truncateText(String(input.goal.title || "").trim(), 120)
            : topo.goal.title,
        line:
          input.goal.line !== undefined
            ? truncateText(String(input.goal.line || "").trim(), 240)
            : topo.goal.line,
      };
    }

    if (Array.isArray(input.threads)) {
      const byId = new Map(topo.threads.map((t) => [t.id, t]));
      for (const rawThread of input.threads) {
        if (!rawThread || typeof rawThread !== "object") continue;
        const tid = String(rawThread.id || "").trim() || makeStoreId("thr");
        const prev = byId.get(tid) || {};
        const difficulty = VALID_DIFFICULTIES.has(rawThread.difficulty)
          ? rawThread.difficulty
          : prev.difficulty;
        byId.set(tid, {
          id: tid,
          title: truncateText(String(rawThread.title ?? prev.title ?? tid).trim() || tid, 80),
          goal: truncateText(String(rawThread.goal ?? prev.goal ?? "").trim(), 240),
          ...(difficulty ? { difficulty } : {}),
        });
      }
      topo.threads = Array.from(byId.values()).slice(0, 20);
    }

    if (Array.isArray(input.members)) {
      const byKey = new Map(topo.members.map((m) => [m.id || m.name, m]));
      for (const rawMember of input.members) {
        if (!rawMember || typeof rawMember !== "object") continue;
        const name = String(rawMember.name || rawMember.id || "").trim();
        if (!name) continue;
        const mid = String(rawMember.id || name).trim();
        const prev = byKey.get(mid) || byKey.get(name) || {};
        const tier = VALID_TIERS.has(rawMember.tier)
          ? rawMember.tier
          : prev.tier || (mid === "coordinator" ? "top" : "mid");
        const defaultDiff = tier === "top" ? "L1" : tier === "mid" ? "L2" : "L3";
        const difficulty = VALID_DIFFICULTIES.has(rawMember.difficulty)
          ? rawMember.difficulty
          : prev.difficulty || defaultDiff;
        const status = VALID_MEMBER_STATUSES.has(rawMember.status)
          ? rawMember.status
          : prev.status || "waiting";

        const member = {
          id: mid,
          name,
          tier,
          difficulty,
          model: String(
            rawMember.model ??
              prev.model ??
              (tier === "top"
                ? this.config.topTier.model
                : tier === "mid"
                  ? this.config.midTier.model
                  : this.config.bottomTier.model)
          ).trim(),
          ...(rawMember.reasoningEffort || prev.reasoningEffort
            ? { reasoningEffort: String(rawMember.reasoningEffort ?? prev.reasoningEffort).trim() }
            : {}),
          roleLabel: truncateText(
            String(
              rawMember.roleLabel ??
                prev.roleLabel ??
                (tier === "top" ? "顶层规划总控" : tier === "mid" ? "中层攻坚验收" : "底层执行工人")
            ).trim(),
            40
          ),
          taskSummary: truncateText(String(rawMember.taskSummary ?? prev.taskSummary ?? "").trim(), 200),
          status,
          ...(rawMember.threadId || prev.threadId
            ? { threadId: String(rawMember.threadId ?? prev.threadId).trim() }
            : {}),
          ...(rawMember.latestMessage || prev.latestMessage
            ? { latestMessage: truncateText(String(rawMember.latestMessage ?? prev.latestMessage).trim(), 300) }
            : {}),
          ...(rawMember.workerId || prev.workerId
            ? { workerId: String(rawMember.workerId ?? prev.workerId).trim() }
            : {}),
          ...(rawMember.conversationId || prev.conversationId
            ? { conversationId: String(rawMember.conversationId ?? prev.conversationId).trim() }
            : {}),
          ...(Array.isArray(rawMember.modifiedFiles) || Array.isArray(prev.modifiedFiles)
            ? {
                modifiedFiles: Array.isArray(rawMember.modifiedFiles)
                  ? [...rawMember.modifiedFiles]
                  : [...prev.modifiedFiles],
              }
            : {}),
          ...(Array.isArray(rawMember.fileStats) || Array.isArray(prev.fileStats)
            ? {
                fileStats: Array.isArray(rawMember.fileStats)
                  ? [...rawMember.fileStats]
                  : [...prev.fileStats],
              }
            : {}),
          ...(Array.isArray(rawMember.trace) || Array.isArray(prev.trace)
            ? { trace: Array.isArray(rawMember.trace) ? [...rawMember.trace] : [...prev.trace] }
            : {}),
          ...(rawMember.usage || prev.usage
            ? { usage: { ...(rawMember.usage ?? prev.usage) } }
            : {}),
          ...(typeof rawMember.contextWindow === "number" || typeof prev.contextWindow === "number"
            ? {
                contextWindow:
                  typeof rawMember.contextWindow === "number"
                    ? rawMember.contextWindow
                    : prev.contextWindow,
              }
            : {}),
          ...(typeof rawMember.lastPromptTokens === "number" || typeof prev.lastPromptTokens === "number"
            ? {
                lastPromptTokens:
                  typeof rawMember.lastPromptTokens === "number"
                    ? rawMember.lastPromptTokens
                    : prev.lastPromptTokens,
              }
            : {}),
          ...(rawMember.contextStats || prev.contextStats
            ? { contextStats: { ...(rawMember.contextStats ?? prev.contextStats) } }
            : {}),
          updatedAt: nowIso,
        };
        byKey.set(mid, member);
      }
      topo.members = Array.from(byKey.values()).slice(0, 60);
    }

    if (input.event && typeof input.event === "object" && input.event.text) {
      this._persistTopology(id, topo);
      this.appendTopologyEvent({ ...input.event, swarmId: id });
    } else {
      this._persistTopology(id, topo);
    }

    return this.getSwarmView(id);
  }

  resetTopology({ clearWorkers = false, swarmId = null } = {}) {
    const id = this.resolveSwarmId(swarmId);
    const topo = createEmptyTopology();
    this._persistTopology(id, topo);
    let removedWorkers = 0;
    if (clearWorkers === true) {
      removedWorkers = this.clearFinishedWorkers(id);
    }
    return { removedWorkers, swarmView: this.getSwarmView(id) };
  }

  /**
   * 对蜂群视图做 AGY 真实 telemetry 丰富（L1 顶层 + 带 conversationId 的 L2），
   * 并计算 swarm.usageSummary。任何异常静默兜底，原样返回视图。
   */
  _enrichSwarmViewWithTelemetry(swarmView) {
    try {
      if (!swarmView || typeof swarmView !== "object") return swarmView;
      const members = Array.isArray(swarmView.members) ? swarmView.members : [];
      const swarmId = swarmView.swarmId;
      for (const m of members) {
        if (!m || typeof m !== "object") continue;
        let convId = m.conversationId;
        // L1 主对话：若无 conversationId，默认尝试用当前 swarm.id
        if (!convId && m.tier === "top") convId = swarmId;
        if (!convId) continue;
        // 仅对 L1 top 与 L2 mid 读取 AGY 内部消耗
        if (m.tier !== "top" && m.tier !== "mid") continue;
        const telemetry = readAgyConversationTelemetry(convId);
        if (!telemetry) continue;
        this._applyTelemetryToMember(m, telemetry);
      }
      swarmView.usageSummary = this._computeUsageSummary(members);
      return swarmView;
    } catch {
      return swarmView;
    }
  }

  /**
   * 把单条 AGY telemetry 合并进成员本身及其最新一轮 run
   */
  _applyTelemetryToMember(member, telemetry) {
    const usage = (telemetry && telemetry.usage) || {};
    const agyUsage = {
      inputTokens: usage.inputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      thinkingTokens: usage.thinkingTokens,
      totalTokens: usage.totalTokens,
      cacheHitPercent: usage.cacheHitPercent,
    };
    member.usage = { ...(member.usage || {}), ...agyUsage };
    if (telemetry.lastPromptTokens != null) member.lastPromptTokens = telemetry.lastPromptTokens;
    if (telemetry.contextWindow != null) member.contextWindow = telemetry.contextWindow;
    member.contextStats = telemetry.contextStats || member.contextStats;
    if (telemetry.actualModel) member.actualModel = telemetry.actualModel;
    if (telemetry.responseModel) member.responseModel = telemetry.responseModel;
    member.telemetrySource = "agy-sqlite";
    member.requestCount = telemetry.requestCount;
    member.compactionCount = telemetry.compactionCount;

    const runs = Array.isArray(member.runs) ? member.runs : [];
    if (runs.length > 0) {
      const last = runs[runs.length - 1];
      last.usage = { ...(last.usage || {}), ...agyUsage };
      if (telemetry.lastPromptTokens != null) last.lastPromptTokens = telemetry.lastPromptTokens;
      if (telemetry.contextWindow != null) last.contextWindow = telemetry.contextWindow;
      last.contextStats = telemetry.contextStats || last.contextStats;
      if (telemetry.actualModel) last.actualModel = telemetry.actualModel;
      last.telemetrySource = "agy-sqlite";
    }
  }

  /**
   * 汇总 AGY / Relay 两条链路的 Token 消耗（互斥归类，避免重复累计）
   */
  _computeUsageSummary(members) {
    const agy = {
      totalTokens: 0,
      promptTokens: 0,
      cacheReadTokens: 0,
      completionTokens: 0,
      thinkingTokens: 0,
      cacheHitPercent: null,
      requestCount: 0,
      memberCount: 0,
    };
    const relay = {
      totalTokens: 0,
      promptTokens: 0,
      completionTokens: 0,
      requestCount: 0,
      memberCount: 0,
    };
    const list = Array.isArray(members) ? members : [];
    for (const m of list) {
      if (!m || typeof m !== "object") continue;
      const u = m.usage || {};
      const isAgyMember =
        m.telemetrySource === "agy-sqlite" || m.tier === "top" || (m.tier === "mid" && !m.workerId);
      const isRelayMember =
        !isAgyMember &&
        (m.tier === "bottom" || m.telemetrySource === "relay" || Boolean(m.workerId));
      if (isAgyMember) {
        agy.memberCount += 1;
        agy.totalTokens += Number(u.totalTokens || 0);
        agy.promptTokens += Number(u.promptTokens || 0);
        agy.cacheReadTokens += Number(u.cacheReadTokens || 0);
        agy.completionTokens += Number(u.completionTokens || 0);
        agy.thinkingTokens += Number(u.thinkingTokens || 0);
        agy.requestCount += Number(
          m.requestCount || (m.contextStats && m.contextStats.requestCount) || 0
        );
      } else if (isRelayMember) {
        relay.memberCount += 1;
        const tu = m.totalUsage || u;
        relay.totalTokens += Number(tu.totalTokens || 0);
        relay.promptTokens += Number(tu.promptTokens || 0);
        relay.completionTokens += Number(tu.completionTokens || 0);
        relay.requestCount += Number(m.runCount || m.requestCount || 0);
      }
    }
    agy.cacheHitPercent =
      agy.promptTokens > 0
        ? Number(((agy.cacheReadTokens / agy.promptTokens) * 100).toFixed(1))
        : null;
    const totalTokens = agy.totalTokens + relay.totalTokens;
    const relaySharePercent =
      totalTokens > 0 ? Number(((relay.totalTokens / totalTokens) * 100).toFixed(1)) : 0;
    return { agy, relay, totalTokens, relaySharePercent };
  }

  /**
   * 派生视图：将指定 swarmId 的拓扑与实时 workers、config、taskCards 融合，保证永不空屏
   */
  getSwarmView(swarmId = null) {
    const id = this.resolveSwarmId(swarmId);
    const topo = this._getTopology(id);
    const scopedWorkers = this.getWorkersForSwarm(id);
    const scopedCards = this.cards.filter((c) => (c.swarmId || "default") === id);
    const nowIso = new Date().toISOString();
    const persistedEvents = topo.events.slice(-160);

    // 0) 对历史工人中在 topology.events 尚无对应事件的记录自动按真实时间戳合成标准事件
    const persistedWorkerIds = new Set();
    const persistedTargetNames = new Set();
    for (const ev of persistedEvents) {
      if (ev.workerId) persistedWorkerIds.add(ev.workerId);
      if (ev.to) persistedTargetNames.add(ev.to);
    }

    const workersForEvents = scopedWorkers.slice(0, 40).slice().sort((a, b) => {
      const ta = Date.parse(a?.startedAt || "") || 0;
      const tb = Date.parse(b?.startedAt || "") || 0;
      return ta - tb;
    });

    const seenSessions = new Set();
    const synthesizedEvents = [];
    for (const w of workersForEvents) {
      if (!w || !w.id) continue;
      const isRework = Boolean(w.sessionId && seenSessions.has(w.sessionId));
      if (w.sessionId) seenSessions.add(w.sessionId);

      const hasPersisted = persistedWorkerIds.has(w.id) || persistedTargetNames.has(w.name);
      if (hasPersisted) continue;

      const taskFirstLine =
        String(w.task || "")
          .split(/\r?\n/)
          .find((l) => l.trim().length > 0)
          ?.trim() || w.name;
      const shortTask = taskFirstLine.length > 80 ? taskFirstLine.slice(0, 80) + "…" : taskFirstLine;
      const startTs = w.startedAt || nowIso;

      synthesizedEvents.push({
        ts: startTs,
        from: "coordinator",
        to: w.name,
        kind: isRework ? "rework" : "dispatch",
        text: shortTask,
        workerId: w.id,
        _order: 0,
      });

      if (w.status === "done" || w.status === "error" || w.status === "aborted") {
        const steps = Number(w.steps) || 0;
        const modCount = Array.isArray(w.modifiedFiles) ? w.modifiedFiles.length : 0;
        const metaStr = `${steps} 步${modCount > 0 ? `，改 ${modCount} 文件` : ""}`;
        let reportText;
        if (w.status === "done") {
          const outFirstLine =
            String(w.finalOutput || "")
              .split(/\r?\n/)
              .find((l) => l.trim().length > 0)
              ?.trim() || "任务已完成";
          const shortOut = outFirstLine.length > 80 ? outFirstLine.slice(0, 80) + "…" : outFirstLine;
          reportText = `完成（${metaStr}）：${shortOut}`;
        } else if (w.status === "error") {
          const errStr = String(w.error || "执行异常").trim();
          const shortErr = errStr.length > 80 ? errStr.slice(0, 80) + "…" : errStr;
          reportText = `失败（${metaStr}）：${shortErr}`;
        } else {
          reportText = `已中止（${metaStr}）`;
        }

        synthesizedEvents.push({
          ts: w.finishedAt || startTs,
          from: w.name,
          to: "coordinator",
          kind: "report",
          text: reportText,
          workerId: w.id,
          _order: 1,
        });
      }
    }

    const mergedRaw = [
      ...persistedEvents.map((ev, idx) => ({ ...ev, _order: 0, _origIdx: idx })),
      ...synthesizedEvents.map((ev, idx) => ({ ...ev, _origIdx: 10000 + idx })),
    ];

    mergedRaw.sort((a, b) => {
      const ta = Date.parse(a.ts || "") || 0;
      const tb = Date.parse(b.ts || "") || 0;
      if (ta !== tb) return ta - tb;
      if ((a._order || 0) !== (b._order || 0)) return (a._order || 0) - (b._order || 0);
      return (a._origIdx || 0) - (b._origIdx || 0);
    });

    const events = mergedRaw.slice(-160).map((ev, idx) => {
      const { _order, _origIdx, ...clean } = ev;
      return {
        ...clean,
        seq: idx + 1,
      };
    });

    // 统计每个成员相关的最新事件序号与消息
    const latestEventByActor = new Map();
    for (const ev of events) {
      if (ev.from) latestEventByActor.set(ev.from, ev);
      if (ev.to && ev.to !== "all" && ev.to !== "user") {
        latestEventByActor.set(ev.to, ev);
      }
    }

    // 1) 索引持久化成员（含手动同步的 coordinator / mid / bottom）
    let persistedCoord = null;
    const persistedOthers = [];
    for (const m of topo.members) {
      if (m.id === "coordinator" || m.name === "coordinator" || m.tier === "top") {
        persistedCoord = m;
      } else {
        persistedOthers.push(m);
      }
    }

    // 2) 将底层 workers 按角色名聚合为统一的 Member -> Runs[] 模型（返工/重试不再产生重复节点）
    const bottomMembers = [];
    const matchedPersistedIds = new Set();
    const workersByRole = new Map();

    for (const rawW of scopedWorkers.slice(0, 80)) {
      const roleKey = String(rawW.name || rawW.id || "").trim() || rawW.id;
      if (!workersByRole.has(roleKey)) {
        workersByRole.set(roleKey, []);
      }
      workersByRole.get(roleKey).push(rawW);
    }

    for (const [, rawBucket] of workersByRole) {
      if (bottomMembers.length >= 40) break;
      const latestRaw = rawBucket[0];
      const w = this.formatWorker(latestRaw, { includeTrace: false, maxOutputChars: 1200 });

      // 按时间正序构建各轮次记录（第 1 轮 ... 第 N 轮），最多保留最近 12 轮以控制 payload
      const chronologicalRaw = [...rawBucket].reverse().slice(-12);
      const runs = chronologicalRaw.map((rw, idx) => {
        const fw = rw === latestRaw ? w : this.formatWorker(rw, { includeTrace: false, maxOutputChars: 800 });
        return {
          id: fw.id,
          runIndex: idx + 1,
          status: fw.status,
          mode: fw.mode,
          model: fw.model,
          reasoningEffort: fw.reasoningEffort,
          sessionId: fw.sessionId,
          startedAt: fw.startedAt,
          finishedAt: fw.finishedAt,
          elapsedMs: fw.elapsedMs,
          steps: fw.steps,
          maxSteps: fw.maxSteps,
          usage: fw.usage,
          contextWindow: fw.contextWindow,
          lastPromptTokens: fw.lastPromptTokens,
          contextUsagePct: fw.contextUsagePct,
          compactions: fw.compactions,
          modifiedFiles: fw.modifiedFiles,
          fileStats: fw.fileStats,
          contextStats: fw.contextStats,
          finalOutput: fw.finalOutput,
          error: fw.error,
        };
      });

      // 合并跨轮次的文件变动统计与总耗用指标
      const fileStatMap = new Map();
      const modifiedSet = new Set();
      let totalElapsedMs = 0;
      let totalPromptTokens = 0;
      let totalCompletionTokens = 0;
      let totalTokensAll = 0;
      for (const r of runs) {
        totalElapsedMs += Number(r.elapsedMs || 0);
        totalPromptTokens += Number(r.usage?.promptTokens || 0);
        totalCompletionTokens += Number(r.usage?.completionTokens || 0);
        totalTokensAll += Number(r.usage?.totalTokens || 0);
        for (const mf of r.modifiedFiles || []) {
          if (mf) modifiedSet.add(mf);
        }
        for (const fsItem of r.fileStats || []) {
          if (!fsItem?.path) continue;
          const prevFs = fileStatMap.get(fsItem.path) || { path: fsItem.path, added: 0, removed: 0 };
          prevFs.added += Number(fsItem.added || 0);
          prevFs.removed += Number(fsItem.removed || 0);
          fileStatMap.set(fsItem.path, prevFs);
        }
      }
      const mergedModifiedFiles = Array.from(modifiedSet);
      const mergedFileStats = Array.from(fileStatMap.values());

      const bucketWorkerIds = new Set(rawBucket.map((rw) => rw.id));
      const persistedMatch = persistedOthers.find(
        (pm) =>
          (pm.workerId && bucketWorkerIds.has(pm.workerId)) ||
          pm.name === w.name
      );
      if (persistedMatch) {
        matchedPersistedIds.add(persistedMatch.id);
      }

      const resolvedTier = w.tier === "mid" ? "mid" : "bottom";
      const resolvedDifficulty =
        resolvedTier === "mid" ? "L2" : persistedMatch?.difficulty || "L3";
      const defaultRoleLabel =
        resolvedTier === "mid"
          ? "中层中转站"
          : w.mode === "workspace-write"
            ? "底层改码工人"
            : "底层只读探路";

      const resolvedThreadId =
        w.threadId ||
        rawBucket.find((rw) => typeof rw.threadId === "string" && rw.threadId.trim())?.threadId?.trim() ||
        persistedMatch?.threadId ||
        null;

      const lastTrace =
        Array.isArray(latestRaw.trace) && latestRaw.trace.length > 0
          ? latestRaw.trace[latestRaw.trace.length - 1]
          : null;
      const outputFirstLine = String(w.finalOutput || "")
        .split(/\r?\n/)
        .find((l) => l.trim().length > 0)
        ?.trim();
      const actorEv = latestEventByActor.get(w.name);
      const liveMessage =
        w.status === "running"
          ? lastTrace?.summary || "执行中…"
          : w.status === "error" || w.status === "aborted"
            ? w.error || "任务已中止"
            : outputFirstLine || actorEv?.text || "已完成";

      const taskFirstLine =
        String(w.task || "")
          .split(/\r?\n/)
          .find((l) => l.trim().length > 0)
          ?.trim() || w.name;

      bottomMembers.push({
        id: persistedMatch?.id || w.id,
        name: w.name,
        tier: resolvedTier,
        difficulty: resolvedDifficulty,
        model: w.model,
        reasoningEffort: w.reasoningEffort,
        roleLabel: persistedMatch?.roleLabel || defaultRoleLabel,
        taskSummary: persistedMatch?.taskSummary || truncateText(taskFirstLine, 120),
        status: w.status,
        ...(resolvedThreadId ? { threadId: resolvedThreadId } : {}),
        latestMessage: truncateText(liveMessage, 180),
        ...(actorEv ? { latestSeq: actorEv.seq } : {}),
        workerId: w.id,
        ...(persistedMatch?.conversationId ? { conversationId: persistedMatch.conversationId } : {}),
        sessionId: w.sessionId,
        mode: w.mode,
        steps: w.steps,
        maxSteps: w.maxSteps,
        elapsedMs: w.elapsedMs,
        totalElapsedMs,
        usage: w.usage,
        totalUsage: {
          promptTokens: totalPromptTokens,
          completionTokens: totalCompletionTokens,
          totalTokens: totalTokensAll,
        },
        runCount: runs.length,
        runs,
        contextWindow: w.contextWindow,
        lastPromptTokens: w.lastPromptTokens,
        contextUsagePct: w.contextUsagePct,
        compactions: w.compactions,
        modifiedFiles: runs.length > 1 ? mergedModifiedFiles : w.modifiedFiles,
        fileStats: runs.length > 1 ? mergedFileStats : w.fileStats,
        contextStats: w.contextStats,
        finalOutput: w.finalOutput,
        error: w.error,
        updatedAt: w.finishedAt || w.startedAt || nowIso,
      });
    }

    // 3) 合并未被 worker 覆盖的中层 / 自定义持久化成员
    const midAndCustomMembers = [];
    for (const pm of persistedOthers) {
      if (matchedPersistedIds.has(pm.id)) continue;
      const actorEv = latestEventByActor.get(pm.name);
      midAndCustomMembers.push({
        ...pm,
        latestMessage: pm.latestMessage || actorEv?.text || "",
        ...(actorEv ? { latestSeq: actorEv.seq } : {}),
        updatedAt: pm.updatedAt || nowIso,
      });
    }

    const nonCoordMembers = [...midAndCustomMembers, ...bottomMembers];

    // 4) 组装线程分组：优先使用持久化 threads；自动过滤空壳线程，且 ≤ 6 位成员时不强造 "其他" 桶
    let threads = [];
    if (topo.threads.length > 0) {
      const candidateThreads = topo.threads.map((t) => ({
        id: t.id,
        title: t.title,
        goal: t.goal || "",
        ...(t.difficulty ? { difficulty: t.difficulty } : {}),
        memberIds: [],
      }));
      const threadMap = new Map(candidateThreads.map((t) => [t.id, t]));
      const unassigned = [];
      for (const m of nonCoordMembers) {
        if (m.threadId && threadMap.has(m.threadId)) {
          threadMap.get(m.threadId).memberIds.push(m.id);
        } else {
          unassigned.push(m);
        }
      }

      // 已有实际成员时，剔除 0 成员的空壳线程，避免蜂巢出现孤立的"待命中"占位六边形
      threads =
        nonCoordMembers.length > 0
          ? candidateThreads.filter((t) => t.memberIds.length > 0)
          : candidateThreads;

      if (unassigned.length > 0) {
        if (threads.length + unassigned.length <= 6) {
          for (const m of unassigned) {
            const tid = `t_${m.id}`;
            m.threadId = tid;
            threads.push({
              id: tid,
              title: m.name,
              goal: m.taskSummary || m.roleLabel,
              difficulty: m.difficulty,
              memberIds: [m.id],
            });
          }
        } else {
          const otherId = threadMap.has("t_other") ? "t_other" : "t_unassigned";
          let otherThread = threads.find((t) => t.id === otherId);
          if (!otherThread) {
            otherThread = {
              id: otherId,
              title: "其他",
              goal: `未分组任务（${unassigned.length} 项）`,
              difficulty: "L3",
              memberIds: [],
            };
            threads.push(otherThread);
          }
          for (const m of unassigned) {
            m.threadId = otherThread.id;
            otherThread.memberIds.push(m.id);
          }
        }
      }
    } else if (nonCoordMembers.length > 0) {
      if (nonCoordMembers.length <= 6) {
        for (const m of nonCoordMembers) {
          const tid = `t_${m.id}`;
          m.threadId = tid;
          threads.push({
            id: tid,
            title: m.name,
            goal: m.taskSummary || m.roleLabel,
            difficulty: m.difficulty,
            memberIds: [m.id],
          });
        }
      } else {
        const head = nonCoordMembers.slice(0, 5);
        const tail = nonCoordMembers.slice(5);
        for (const m of head) {
          const tid = `t_${m.id}`;
          m.threadId = tid;
          threads.push({
            id: tid,
            title: m.name,
            goal: m.taskSummary || m.roleLabel,
            difficulty: m.difficulty,
            memberIds: [m.id],
          });
        }
        const otherId = "t_other";
        const otherIds = [];
        for (const m of tail) {
          m.threadId = otherId;
          otherIds.push(m.id);
        }
        threads.push({
          id: otherId,
          title: "其他",
          goal: `其余 ${tail.length} 项任务`,
          difficulty: "L3",
          memberIds: otherIds,
        });
      }
    }

    // 计算每个线程的进度计数与状态
    const memberById = new Map(nonCoordMembers.map((m) => [m.id, m]));
    threads = threads.map((t) => {
      const ms = t.memberIds.map((id) => memberById.get(id)).filter(Boolean);
      const totalTasks = ms.length;
      const doneTasks = ms.filter((m) => m.status === "done").length;
      const runningTasks = ms.filter((m) => m.status === "running").length;
      const failedTasks = ms.filter((m) => m.status === "error" || m.status === "aborted").length;
      const waitingTasks = ms.filter((m) => m.status === "waiting").length;

      let status = "idle";
      if (runningTasks > 0) status = "running";
      else if (failedTasks > 0) status = "error";
      else if (totalTasks > 0 && doneTasks === totalTasks) status = "done";
      else if (waitingTasks > 0) status = "waiting";

      return {
        ...t,
        totalTasks,
        doneTasks,
        runningTasks,
        failedTasks,
        status,
      };
    });

    // 5) 汇总全局指标与顶层 Coordinator 节点
    const totalTasks = nonCoordMembers.length;
    const doneTasks = nonCoordMembers.filter((m) => m.status === "done").length;
    const runningTasks = nonCoordMembers.filter((m) => m.status === "running").length;
    const failedTasks = nonCoordMembers.filter((m) => m.status === "error" || m.status === "aborted").length;
    const hasPendingCard = scopedCards.some((c) => c.status === "pending");

    const coordEv = latestEventByActor.get("coordinator");
    let coordStatus = persistedCoord?.status;
    if (coordStatus === "running" && runningTasks === 0) {
      coordStatus = null;
    }
    if (!coordStatus) {
      if (runningTasks > 0) coordStatus = "running";
      else if (hasPendingCard) coordStatus = "waiting";
      else if (totalTasks > 0 && doneTasks === totalTasks) coordStatus = "done";
      else coordStatus = "idle";
    }

    const coordinatorMember = {
      id: "coordinator",
      name: "coordinator",
      tier: "top",
      difficulty: "L1",
      model: persistedCoord?.model || this.config.topTier.model,
      conversationId: persistedCoord?.conversationId || id,
      roleLabel: persistedCoord?.roleLabel || "顶层规划总控",
      taskSummary:
        persistedCoord?.taskSummary ||
        (totalTasks > 0
          ? `统筹 ${totalTasks} 项任务（${doneTasks} 完成 / ${runningTasks} 进行中）`
          : "待命中，准备拆解与调度三层蜂群任务"),
      status: coordStatus,
      latestMessage:
        persistedCoord?.latestMessage ||
        coordEv?.text ||
        (hasPendingCard ? "已发起任务确认卡，等待用户确认方案" : "等待指令"),
      ...(coordEv ? { latestSeq: coordEv.seq } : {}),
      updatedAt: persistedCoord?.updatedAt || topo.updatedAt || nowIso,
    };

    const members = [coordinatorMember, ...nonCoordMembers];

    // 6) 派生默认中文 Goal（永不空屏）
    let goalTitle = topo.goal.title;
    let goalLine = topo.goal.line;
    if (!goalTitle) {
      const latestCard = scopedCards[0];
      if (latestCard && latestCard.title) {
        goalTitle = latestCard.title;
        goalLine = goalLine || latestCard.summary || "";
      } else if (bottomMembers.length === 1) {
        goalTitle = bottomMembers[0].name;
        goalLine = goalLine || bottomMembers[0].taskSummary || "底层并发执行任务";
      } else if (totalTasks > 0) {
        goalTitle = "Hybrid Swarm 混合蜂群执行中";
        goalLine =
          goalLine ||
          `共 ${totalTasks} 项任务：${doneTasks} 已完成、${runningTasks} 进行中${failedTasks ? `、${failedTasks} 失败/中止` : ""}`;
      } else {
        goalTitle = "Hybrid Swarm 控制台";
        goalLine = goalLine || "三层混合蜂群待命中，在对话中输入 /hybrid-swarm 即可启动任务";
      }
    }

    // 7) 计算总历时 elapsedMs
    let earliestTs = Infinity;
    let latestTs = 0;
    if (topo.startedAt) {
      const t = Date.parse(topo.startedAt);
      if (Number.isFinite(t)) earliestTs = Math.min(earliestTs, t);
    }
    for (const ev of events) {
      const t = Date.parse(ev.ts);
      if (Number.isFinite(t)) {
        earliestTs = Math.min(earliestTs, t);
        latestTs = Math.max(latestTs, t);
      }
    }
    for (const w of scopedWorkers.slice(0, 40)) {
      const st = Date.parse(w.startedAt);
      if (Number.isFinite(st)) earliestTs = Math.min(earliestTs, st);
      const ft = w.finishedAt ? Date.parse(w.finishedAt) : Date.now();
      if (Number.isFinite(ft)) latestTs = Math.max(latestTs, ft);
    }
    const elapsedMs =
      earliestTs < Infinity
        ? Math.max(0, (runningTasks > 0 ? Date.now() : Math.max(latestTs, earliestTs)) - earliestTs)
        : 0;

    const hasMidMember = members.some((m) => m.tier === "mid");
    const midTierStandby =
      this.config.midTier.enabledMode !== "off" && !hasMidMember
        ? {
            model: this.config.midTier.model,
            label: this.config.midTier.label,
            enabledMode: this.config.midTier.enabledMode,
          }
        : null;

    const swarmView = {
      swarmId: id,
      goal: {
        title: goalTitle,
        line: goalLine || "",
      },
      threads,
      members,
      midTierStandby,
      events,
      summary: {
        totalTasks,
        doneTasks,
        runningTasks,
        failedTasks,
        totalEvents: events.length,
        elapsedMs,
      },
      updatedAt: topo.updatedAt || nowIso,
    };
    return this._enrichSwarmViewWithTelemetry(swarmView);
  }

  // =========================================================
  // v0.3.0 / v0.4.0 任务需求确认卡 / 问卷持久化 (cards.json，按 swarmId 隔离)
  // =========================================================

  _loadCards() {
    const raw = safeReadJson(this.cardsPath, []);
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, 50).map((c) => (c && typeof c === "object" && !c.swarmId ? { ...c, swarmId: "default" } : c));
  }

  persistCards() {
    if (this.cards.length > 50) {
      this.cards = this.cards.slice(0, 50);
    }
    safeWriteJson(this.cardsPath, this.cards);
  }

  getSanitizedTaskCards(swarmId = null) {
    const list =
      swarmId === "*"
        ? this.cards
        : this.cards.filter((c) => (c.swarmId || "default") === this.resolveSwarmId(swarmId));
    return list.slice(0, 20).map((c) => ({
      id: c.id,
      swarmId: c.swarmId || "default",
      stage: c.stage || "preflight",
      status: c.status || "pending",
      title: c.title || "",
      summary: c.summary || "",
      dispatchPreview: c.dispatchPreview || {},
      questions: Array.isArray(c.questions) ? c.questions : [],
      answers: c.answers && typeof c.answers === "object" ? { ...c.answers } : {},
      customNote: c.customNote || "",
      replyText: c.replyText || "",
      createdAt: c.createdAt,
      submittedAt: c.submittedAt || null,
    }));
  }

  getTaskCard(cardId, swarmId = null) {
    if (cardId) {
      return this.cards.find((c) => c.id === cardId) || null;
    }
    const targetId = this.resolveSwarmId(swarmId);
    return this.cards.find((c) => (c.swarmId || "default") === targetId) || null;
  }

  createTaskCard(input = {}) {
    const title = truncateText(String(input.title || "").trim(), 120);
    if (!title) throw new Error("create_task_card 缺少必填参数 title");
    const summary = truncateText(String(input.summary || "").trim(), 500);
    const stage = VALID_CARD_STAGES.has(input.stage) ? input.stage : "preflight";

    // 校验问题列表：最多 4 题（超出自动截断），每题必带 defaultValue
    const rawQuestions = Array.isArray(input.questions) ? input.questions : [];
    const truncatedCount = Math.max(0, rawQuestions.length - 4);
    const questions = rawQuestions.slice(0, 4).map((q, idx) => {
      const id = String(q?.id || `q${idx + 1}`).trim() || `q${idx + 1}`;
      const type = VALID_QUESTION_TYPES.has(q?.type) ? q.type : "single";
      const prompt = truncateText(String(q?.prompt || `确认项 ${idx + 1}`).trim(), 240);
      const reason = q?.reason ? truncateText(String(q.reason).trim(), 240) : "";
      const required = q?.required !== false;

      let options = [];
      if (type === "single" || type === "multi") {
        options = Array.isArray(q?.options)
          ? q.options
              .slice(0, 8)
              .map((opt, optIdx) => {
                if (typeof opt === "string") {
                  return { value: opt, label: opt, recommended: optIdx === 0 };
                }
                const value = String(opt?.value ?? opt?.label ?? `opt_${optIdx + 1}`).trim();
                const label = String(opt?.label ?? value).trim();
                return {
                  value,
                  label,
                  ...(opt?.description ? { description: truncateText(String(opt.description).trim(), 160) } : {}),
                  ...(opt?.recommended === true ? { recommended: true } : {}),
                };
              })
              .filter((o) => o.value)
          : [];
      }

      let defaultValue;
      if (type === "multi") {
        if (Array.isArray(q?.defaultValue)) {
          defaultValue = q.defaultValue.map((v) => String(v).trim()).filter(Boolean);
        } else if (typeof q?.defaultValue === "string" && q.defaultValue.trim()) {
          defaultValue = [q.defaultValue.trim()];
        } else {
          const recOpts = options.filter((o) => o.recommended).map((o) => o.value);
          defaultValue = recOpts.length > 0 ? recOpts : options[0] ? [options[0].value] : [];
        }
      } else if (type === "single") {
        if (q?.defaultValue !== undefined && q?.defaultValue !== null && String(q.defaultValue).trim() !== "") {
          defaultValue = String(q.defaultValue).trim();
        } else {
          const rec = options.find((o) => o.recommended) || options[0];
          defaultValue = rec ? rec.value : "";
        }
      } else {
        defaultValue =
          q?.defaultValue !== undefined && q?.defaultValue !== null ? String(q.defaultValue) : "";
      }

      return {
        id,
        type,
        prompt,
        ...(reason ? { reason } : {}),
        required,
        ...(options.length > 0 ? { options } : {}),
        defaultValue,
        ...(q?.placeholder ? { placeholder: truncateText(String(q.placeholder).trim(), 120) } : {}),
      };
    });

    const rawPreview = input.dispatchPreview && typeof input.dispatchPreview === "object" ? input.dispatchPreview : {};
    const dispatchPreview = {
      ...(rawPreview.topTier ? { topTier: truncateText(String(rawPreview.topTier).trim(), 160) } : {}),
      ...(rawPreview.midTier ? { midTier: truncateText(String(rawPreview.midTier).trim(), 160) } : {}),
      ...(Array.isArray(rawPreview.bottomWorkers)
        ? {
            bottomWorkers: rawPreview.bottomWorkers.slice(0, 10).map((bw) => ({
              name: truncateText(String(bw?.name || "worker").trim(), 48),
              ...(VALID_DIFFICULTIES.has(bw?.difficulty) ? { difficulty: bw.difficulty } : { difficulty: "L3" }),
              task: truncateText(String(bw?.task || "").trim(), 200),
              ...(VALID_WORKER_MODES.has(bw?.mode) ? { mode: bw.mode } : {}),
              ...(VALID_REASONING_EFFORTS.has(bw?.reasoningEffort) ? { reasoningEffort: bw.reasoningEffort } : {}),
            })),
          }
        : {}),
      ...(rawPreview.note ? { note: truncateText(String(rawPreview.note).trim(), 240) } : {}),
    };

    const targetSwarmId = this.resolveSwarmId(input.swarmId);
    this.ensureSwarm(targetSwarmId, {
      title: input.swarmTitle || title,
      activate: Boolean(input.swarmId),
    });

    const card = {
      id: makeStoreId("card"),
      swarmId: targetSwarmId,
      stage,
      status: "pending",
      title,
      summary,
      dispatchPreview,
      questions,
      answers: {},
      customNote: "",
      replyText: "",
      createdAt: new Date().toISOString(),
      submittedAt: null,
    };

    this.cards.unshift(card);
    this.persistCards();

    this.appendTopologyEvent({
      swarmId: targetSwarmId,
      from: "coordinator",
      to: "user",
      kind: "card",
      text: `发起${stage === "midway" ? "中途" : "开工前"}任务确认卡「${title}」（${questions.length} 题${truncatedCount ? `，已按上限截断 ${truncatedCount} 题` : ""}）`,
    });

    return { card, truncatedCount };
  }

  submitTaskCard({ cardId, answers = {}, customNote = "", useRecommended = false } = {}) {
    const card = this.getTaskCard(cardId);
    if (!card) {
      throw new Error(`未找到任务确认卡: ${cardId || "(空)"}`);
    }

    const finalAnswers = {};
    const answerLines = [];
    for (const q of card.questions || []) {
      const provided = answers && typeof answers === "object" ? answers[q.id] : undefined;
      let val;
      if (useRecommended === true && provided === undefined) {
        val = q.defaultValue;
      } else if (provided !== undefined && provided !== null) {
        val = q.type === "multi"
          ? Array.isArray(provided)
            ? provided.map((v) => String(v))
            : [String(provided)]
          : String(provided);
      } else {
        val = q.defaultValue;
      }
      finalAnswers[q.id] = val;

      // 渲染可读标签用于回复文本
      let displayVal;
      if (q.type === "multi" && Array.isArray(val)) {
        const labels = val.map((v) => q.options?.find((o) => o.value === v)?.label || v);
        displayVal = labels.length > 0 ? labels.join("、") : "（未选）";
      } else if (q.type === "single") {
        displayVal = q.options?.find((o) => o.value === val)?.label || String(val || "（默认）");
      } else {
        displayVal = String(val || "（留空）");
      }
      answerLines.push(`- ${q.prompt}：${displayVal}`);
    }

    const note = truncateText(String(customNote ?? "").trim(), 1000);
    const replyParts = [
      `我已确认任务方案「${card.title}」（cardId=${card.id}${useRecommended ? "，采用推荐配置" : ""}），请按以下决策立即继续执行：`,
      ...answerLines,
    ];
    if (note) {
      replyParts.push(`- 补充说明：${note}`);
    }
    const replyText = replyParts.join("\n");

    card.answers = finalAnswers;
    card.customNote = note;
    card.replyText = replyText;
    card.status = "submitted";
    card.submittedAt = new Date().toISOString();
    this.persistCards();

    this.appendTopologyEvent({
      swarmId: card.swarmId || this.getActiveSwarmId(),
      from: "user",
      to: "coordinator",
      kind: "card",
      text: `已提交任务确认卡「${card.title}」${useRecommended ? "（一键采用推荐方案）" : ""}`,
    });

    return { card, replyText };
  }

  dismissTaskCard(cardId) {
    const card = this.getTaskCard(cardId);
    if (!card) {
      throw new Error(`未找到任务确认卡: ${cardId || "(空)"}`);
    }
    card.status = "dismissed";
    card.submittedAt = new Date().toISOString();
    this.persistCards();

    this.appendTopologyEvent({
      swarmId: card.swarmId || this.getActiveSwarmId(),
      from: "user",
      to: "coordinator",
      kind: "card",
      text: `已忽略/关闭任务确认卡「${card.title}」`,
    });

    return card;
  }

  _sessionFilePath(sessionId) {
    const safeId = String(sessionId || "").replace(/[^a-zA-Z0-9._-]/g, "_");
    if (!safeId) throw new Error("无效的 sessionId");
    return path.join(this.sessionsDir, `${safeId}.json`);
  }

  loadSession(sessionId) {
    if (!sessionId) return null;
    try {
      const filePath = this._sessionFilePath(sessionId);
      return safeReadJson(filePath, null);
    } catch {
      return null;
    }
  }

  saveSession(sessionId, sessionData) {
    const filePath = this._sessionFilePath(sessionId);
    safeWriteJson(filePath, {
      ...sessionData,
      sessionId,
      updatedAt: new Date().toISOString(),
    });
  }
}
