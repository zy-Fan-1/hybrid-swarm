import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AGY_MODELS, SUBAGENT_MODELS, HybridSwarmStore, getDefaultDataDir } from "./store.mjs";
import { RelayAgentManager } from "./agent.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = "ui://hybrid-swarm/app.html";
const APP_MIME = "text/html;profile=mcp-app";
const MAX_STRUCTURED_BYTES = 850 * 1024; // 远低于 MCP App 1 MiB 上限

const INLINE_META = {
  ui: { resourceUri: APP_URI },
};

const PANE_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "Hybrid Swarm" },
      { type: "global", title: "Hybrid Swarm" },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

function parseCliArgs(argv) {
  let dataDir = null;
  let uiHtml = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--data-dir" || arg === "--data_dir") && i + 1 < argv.length) {
      dataDir = argv[++i];
    } else if (arg.startsWith("--data-dir=") || arg.startsWith("--data_dir=")) {
      dataDir = arg.slice(arg.indexOf("=") + 1);
    } else if ((arg === "--ui-html" || arg === "--ui_html") && i + 1 < argv.length) {
      uiHtml = argv[++i];
    } else if (arg.startsWith("--ui-html=") || arg.startsWith("--ui_html=")) {
      uiHtml = arg.slice(arg.indexOf("=") + 1);
    }
  }

  return {
    dataDir: dataDir || getDefaultDataDir(),
    uiHtml:
      process.env.HYBRID_SWARM_APP_HTML ||
      uiHtml ||
      path.resolve(__dirname, "../ui/dist/app.html"),
  };
}

function collectGitNumstatForFiles(workdir, filePaths) {
  if (!workdir || !Array.isArray(filePaths) || filePaths.length === 0) return [];
  const absWorkdir = path.resolve(String(workdir));
  if (!fs.existsSync(absWorkdir)) return [];

  const normalizedTargets = [];
  const seen = new Set();
  for (const raw of filePaths) {
    const clean = String(raw || "").trim().replace(/\\/g, "/");
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    normalizedTargets.push(clean);
  }
  if (normalizedTargets.length === 0) return [];

  const statsMap = new Map();
  try {
    const out = execFileSync(
      "git",
      ["diff", "--numstat", "HEAD", "--", ...normalizedTargets],
      {
        cwd: absWorkdir,
        encoding: "utf8",
        timeout: 3000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      }
    );
    for (const line of String(out || "").split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      if (parts.length < 3) continue;
      const added = parts[0] === "-" ? 0 : Math.max(0, parseInt(parts[0], 10) || 0);
      const removed = parts[1] === "-" ? 0 : Math.max(0, parseInt(parts[1], 10) || 0);
      const filePath = parts.slice(2).join("\t").trim().replace(/\\/g, "/");
      if (filePath) {
        statsMap.set(filePath, { path: filePath, added, removed });
      }
    }
  } catch {
    // 非 Git 仓库或无 HEAD 时静默跳过，回退为本地文件行数统计
  }

  return normalizedTargets.map((rel) => {
    const hit = statsMap.get(rel);
    if (hit) return hit;
    // 未追踪的新建文件：统计其总行数作为 added
    try {
      const fullPath = path.resolve(absWorkdir, rel);
      if (fullPath.startsWith(absWorkdir) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const content = fs.readFileSync(fullPath, "utf8");
        const lines = content ? content.split(/\r?\n/).length : 0;
        return { path: rel, added: lines, removed: 0 };
      }
    } catch {
      // 忽略单文件读取错误
    }
    return { path: rel, added: 0, removed: 0 };
  });
}

function enrichTopologyFileStats(args) {
  if (!args || typeof args !== "object" || !args.workdir || !Array.isArray(args.members)) {
    return args;
  }
  const members = args.members.map((m) => {
    if (!m || typeof m !== "object") return m;
    const hasStats = Array.isArray(m.fileStats) && m.fileStats.length > 0;
    const hasModified = Array.isArray(m.modifiedFiles) && m.modifiedFiles.length > 0;
    if (hasStats || !hasModified) return m;
    const computed = collectGitNumstatForFiles(args.workdir, m.modifiedFiles);
    if (computed.length === 0) return m;
    return { ...m, fileStats: computed };
  });
  return { ...args, members };
}

function buildFallbackHtml(uiHtmlPath) {
  const safePath = String(uiHtmlPath || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Hybrid Swarm 控制台</title>
  <style>
    body {
      margin: 0;
      padding: 24px;
      font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
      background: var(--color-background-primary, #ffffff);
      color: var(--color-text-primary, #1f1f1f);
      line-height: 1.6;
    }
    .card {
      max-width: 560px;
      margin: 24px auto;
      padding: 20px;
      border-radius: 12px;
      border: 1px solid var(--color-border-primary, #e2e8f0);
      background: var(--color-background-secondary, #f8fafc);
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <div class="card">
    <h2>Hybrid Swarm UI 尚未构建</h2>
    <p>未找到前端单文件产物：</p>
    <p><code>${safePath}</code></p>
    <p>请在插件 <code>ui/</code> 目录执行 <code>node build.mjs</code> 后重新打开面板。</p>
  </div>
</body>
</html>`;
}

function readUiHtml(uiHtmlPath) {
  try {
    if (uiHtmlPath && fs.existsSync(uiHtmlPath)) {
      const html = fs.readFileSync(uiHtmlPath, "utf8");
      if (html && html.trim().length > 0) {
        return html;
      }
    }
  } catch (err) {
    console.error(`[hybrid-swarm] 读取 UI HTML 失败 (${uiHtmlPath}): ${err.message}`);
  }
  return buildFallbackHtml(uiHtmlPath);
}

/**
 * 兜底控制 structuredContent 体积，防止超过 MCP App 1 MiB 限制
 */
function ensureWithinSizeBudget(payload) {
  let bytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
  if (bytes <= MAX_STRUCTURED_BYTES) return payload;

  // 若超限，先裁剪 workers 的 trace detail，再按需减少 trace 条数与 finalOutput 长度，以及裁剪 swarmView / taskCards
  let next = payload;
  if (Array.isArray(next.workers)) {
    next = {
      ...next,
      workers: next.workers.map((w) => ({
        ...w,
        finalOutput: typeof w.finalOutput === "string" ? w.finalOutput.slice(0, 2500) : "",
        trace: Array.isArray(w.trace)
          ? w.trace.slice(-15).map((t) => ({
              ts: t.ts,
              step: t.step,
              type: t.type,
              ...(t.tool ? { tool: t.tool } : {}),
              ...(t.summary ? { summary: String(t.summary).slice(0, 120) } : {}),
            }))
          : [],
      })),
    };
    bytes = Buffer.byteLength(JSON.stringify(next), "utf8");
    if (bytes <= MAX_STRUCTURED_BYTES) return next;

    next = {
      ...next,
      workers: next.workers.slice(0, 15).map((w) => ({ ...w, trace: [] })),
    };
    bytes = Buffer.byteLength(JSON.stringify(next), "utf8");
    if (bytes <= MAX_STRUCTURED_BYTES) return next;
  }

  if (next.swarmView && typeof next.swarmView === "object") {
    next = {
      ...next,
      swarmView: {
        ...next.swarmView,
        events: Array.isArray(next.swarmView.events) ? next.swarmView.events.slice(-60) : [],
        members: Array.isArray(next.swarmView.members)
          ? next.swarmView.members.map((m) => ({
              ...m,
              finalOutput: typeof m.finalOutput === "string" ? m.finalOutput.slice(0, 600) : "",
            }))
          : [],
      },
      ...(Array.isArray(next.taskCards) ? { taskCards: next.taskCards.slice(0, 8) } : {}),
    };
  }

  return next;
}

function summarizeStateForModel(state) {
  const { config, providers, workers, taskCards } = state;
  const activeProvider = providers.find((p) => p.id === config.bottomTier.providerId);
  const runningCount = workers.filter((w) => w.status === "running").length;
  const doneCount = workers.filter((w) => w.status === "done").length;
  const pendingCards = Array.isArray(taskCards) ? taskCards.filter((c) => c.status === "pending").length : 0;

  return [
    "Hybrid Swarm 三层配置快照：",
    `- 1层 L1: ${config.topTier.model} (${config.topTier.label})`,
    config.midTier.backend === "relay"
      ? `- 2层 L2: [其他中转站] provider=${config.midTier.providerId || config.bottomTier.providerId}, model=${config.midTier.relayModel || config.bottomTier.model}, reasoning=${config.midTier.reasoningEffort || "high"} [${config.midTier.enabledMode}]`
      : `- 2层 L2: [AGY Subagent] ${config.midTier.model} [${config.midTier.enabledMode}]`,
    `- 3层 L3: provider=${config.bottomTier.providerId}, model=${config.bottomTier.model}, reasoning=${config.bottomTier.reasoningEffort}, defaultMode=${config.bottomTier.defaultMode}, maxConcurrency=${config.bottomTier.maxConcurrency}, maxSteps=${config.bottomTier.maxSteps}`,
    `- 底层中转站能力: ${
      activeProvider
        ? `contextWindow=${activeProvider.contextWindow}, maxTokens=${activeProvider.maxTokens}, supportsVision=${activeProvider.supportsVision}, maxRequestImages=${activeProvider.maxRequestImages}, key=${activeProvider.hasApiKey ? "已就绪" : "未配置"}(${activeProvider.keySource})`
        : "中转站不存在"
    }`,
    `- 策略: phase1CoordMapOnly=${config.strategies.phase1CoordMapOnly}, autoWorktreeOnWrite=${config.strategies.autoWorktreeOnWrite}, skipMidTierForSmallTasks=${config.strategies.skipMidTierForSmallTasks}, taskCardMode=${config.strategies.taskCardMode || "auto"}`,
    `- 底层工人状态: 运行中 ${runningCount} / 已完成 ${doneCount} / 总计 ${workers.length}${pendingCards ? `（待确认任务卡 ${pendingCards} 张）` : ""}`,
  ].join("\n");
}

function scrubSecret(text, secret) {
  const str = String(text ?? "");
  if (!secret || typeof secret !== "string" || secret.length < 4) return str;
  return str.split(secret).join("[REDACTED]");
}

function extractModelIdsFromPayload(json) {
  const rawList = Array.isArray(json)
    ? json
    : Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.models)
        ? json.models
        : [];

  const unique = new Set();
  for (const item of rawList) {
    let id = "";
    if (typeof item === "string") {
      id = item.trim();
    } else if (item && typeof item === "object") {
      id = String(item.id ?? item.name ?? item.model ?? "").trim();
    }
    if (id) unique.add(id);
  }
  return Array.from(unique).sort();
}

function makeToolError(message, structuredContent) {
  const res = {
    isError: true,
    content: [{ type: "text", text: message }],
  };
  if (structuredContent) {
    res.structuredContent = ensureWithinSizeBudget(structuredContent);
  }
  return res;
}

async function main() {
  const { dataDir, uiHtml } = parseCliArgs(process.argv.slice(2));
  const store = new HybridSwarmStore(dataDir);
  const agentManager = new RelayAgentManager(store);

  const server = new McpServer(
    {
      name: "hybrid-swarm-relay",
      version: "0.5.0",
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    }
  );

  // =========================================================
  // 1. MCP App UI Resource
  // =========================================================
  server.registerResource(
    "Hybrid Swarm Dashboard",
    APP_URI,
    {
      title: "Hybrid Swarm 控制台",
      description: "Hybrid Swarm 三层混合蜂群配置与底层工人实时看板 UI",
      mimeType: APP_MIME,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: APP_MIME,
          text: readUiHtml(uiHtml),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    })
  );

  // =========================================================
  // 2. Model + App Tools
  // =========================================================

  server.registerTool(
    "open_dashboard",
    {
      title: "Hybrid Swarm",
      description:
        "打开 Hybrid Swarm 三层混合蜂群控制台（支持按会话 swarmId 隔离每个蜂群，配置顶/中/底层模型、思考深度、中转站 API Key，以及实时查看底层 Coding Agent 工人轨迹）。",
      inputSchema: z
        .object({
          swarmId: z.string().optional().describe("可选，传入当前会话 Conversation ID 以绑定并切换到本会话专属蜂群"),
          title: z.string().optional().describe("可选，本会话蜂群的简短中文标题"),
        })
        .passthrough(),
      _meta: PANE_META,
    },
    async (args) => {
      const requestedSwarmId = typeof args?.swarmId === "string" && args.swarmId.trim() ? args.swarmId.trim() : null;
      const requestedTitle = typeof args?.title === "string" && args.title.trim() ? args.title.trim() : undefined;
      if (requestedSwarmId) {
        store.ensureSwarm(requestedSwarmId, { title: requestedTitle, activate: true });
      } else if (requestedTitle) {
        store.ensureSwarm(null, { title: requestedTitle, activate: false });
      }
      const state = ensureWithinSizeBudget({
        ...store.getDashboardState({ includeTrace: true, swarmId: requestedSwarmId }),
        viewHint: requestedSwarmId
          ? { mode: "swarm", swarmId: requestedSwarmId }
          : { mode: "home" },
      });
      return {
        content: [{ type: "text", text: summarizeStateForModel(state) }],
        structuredContent: state,
      };
    }
  );

  server.registerTool(
    "get_tier_config",
    {
      title: "读取三层编排配置",
      description:
        "读取当前持久化的 Hybrid Swarm 三层模型、思考深度、策略开关、脱敏后的中转站列表（含密钥状态，不含明文密钥）以及当前活跃工人数量。",
      inputSchema: z.object({}).passthrough(),
    },
    async () => {
      const config = store.getPublicConfig();
      const providers = store.getSanitizedProviders();
      const activeWorkers = store.workers.filter((w) => w.status === "running").length;
      const payload = {
        config,
        providers,
        agyModels: AGY_MODELS,
        subagentModels: SUBAGENT_MODELS,
        activeWorkers,
      };
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(payload, null, 2),
          },
        ],
        structuredContent: payload,
      };
    }
  );

  server.registerTool(
    "start_relay_worker",
    {
      title: "启动底层中转工人",
      description:
        "使用配置的 OpenAI 兼容中转站启动一个内置多轮工具调用 Coding Agent 工人（支持 read-only 只读探路或 workspace-write 改码，默认支持多模态 read_image 与初始 images 传图，支持自定义 reasoningEffort 与 sessionId 断点续聊返工）。",
      inputSchema: {
        name: z
          .string()
          .min(1)
          .describe("2～6 字简短中文职责名（必填简短中文，如：核心逻辑、单测编写、剧本审计、视觉探针，禁止冗长英文名）"),
        task: z.string().min(1).describe("下发给底层工人的具体任务指令"),
        workdir: z.string().min(1).describe("严格沙箱化的工作目录绝对路径（并行写任务可传独立 git worktree 路径）"),
        mode: z.enum(["read-only", "workspace-write"]).optional().describe("工作模式：只读探路或允许改码执行命令"),
        providerId: z.string().optional().describe("中转站 ID，默认使用 bottomTier.providerId"),
        model: z.string().optional().describe("覆盖使用的模型名称"),
        reasoningEffort: z.enum(["off", "low", "high", "max"]).optional().describe("思考深度：off/low/high/max"),
        sessionId: z.string().optional().describe("复用先前会话 ID 以保留上下文并续聊返工"),
        maxSteps: z.number().int().min(1).max(60).optional().describe("最大工具调用轮数（1-60）"),
        images: z
          .array(z.string())
          .max(16)
          .optional()
          .describe("可选，初始任务附带的工作区图片路径列表（最多 16 张，需中转站启用 supportsVision）"),
        swarmId: z.string().optional().describe("可选，传入当前会话 Conversation ID 以隔离归属到本会话专属蜂群"),
        swarmTitle: z.string().optional().describe("可选，本会话蜂群的简短中文标题"),
        threadId: z.string().optional().describe("可选，将本工人绑定到指定线程分组 ID（与 sync_swarm_topology.threads[].id 对应）"),
        tier: z.enum(["mid", "bottom"]).optional().describe("可选，指定梯队身份：bottom(默认 L3 底层) 或 mid(L2 中层中转站模式)"),
        wait: z.boolean().optional().describe("是否同步等待该工人执行完成后再返回，默认 false"),
      },
    },
    async (args) => {
      try {
        const { worker, promise } = agentManager.startWorker(args);
        if (args.wait === true) {
          await promise;
        }
        const formatted = store.formatWorker(worker, { includeTrace: false });
        const summary =
          formatted.status === "running"
            ? `已启动底层工人 "${formatted.name}" (workerId=${formatted.id}, sessionId=${formatted.sessionId}, mode=${formatted.mode}, provider=${formatted.providerId}, model=${formatted.model}, reasoning=${formatted.reasoningEffort})。可用 wait_workers 或 get_worker_status 获取结果。`
            : `底层工人 "${formatted.name}" 已结束 (status=${formatted.status}, workerId=${formatted.id}, sessionId=${formatted.sessionId}, steps=${formatted.steps}, modifiedFiles=${formatted.modifiedFiles.length}):\n${formatted.error ? `错误: ${formatted.error}` : formatted.finalOutput}`;

        return {
          content: [{ type: "text", text: summary }],
          structuredContent: ensureWithinSizeBudget({
            worker: formatted,
          }),
        };
      } catch (err) {
        if (err?.code === "MISSING_API_KEY") {
          return makeToolError(err.message, {
            errorCode: "MISSING_API_KEY",
            providerId: err.providerId,
            message: err.message,
          });
        }
        return makeToolError(`启动底层工人失败: ${err.message}`, {
          errorCode: "START_WORKER_FAILED",
          message: err.message,
        });
      }
    }
  );

  server.registerTool(
    "get_worker_status",
    {
      title: "查询底层工人状态",
      description: "查询指定 workerId 的详细执行状态、输出与轨迹，或列出全部底层工人摘要。",
      inputSchema: {
        workerId: z.string().optional().describe("可选，指定单个工人 ID；留空返回当前蜂群全部工人摘要"),
        swarmId: z.string().optional().describe("可选，按蜂群 ID 过滤（默认当前活跃蜂群；传 \"*\" 查看全部蜂群）"),
        includeTrace: z.boolean().optional().describe("是否包含步骤级工具调用轨迹"),
      },
    },
    async (args) => {
      if (args.workerId) {
        const worker = store.getWorker(args.workerId);
        if (!worker) {
          return makeToolError(`未找到 workerId="${args.workerId}"`);
        }
        const includeTrace = args.includeTrace !== false;
        const formatted = store.formatWorker(worker, { includeTrace });
        return {
          content: [{ type: "text", text: JSON.stringify(formatted, null, 2) }],
          structuredContent: ensureWithinSizeBudget({ worker: formatted }),
        };
      }

      const includeTrace = args.includeTrace === true;
      const scoped = store.getWorkersForSwarm(args.swarmId);
      const workers = scoped.slice(0, 40).map((w) =>
        store.formatWorker(w, { includeTrace, maxTraceEntries: 25, maxOutputChars: 4000 })
      );
      const summary = {
        swarmId: args.swarmId || store.getActiveSwarmId(),
        total: scoped.length,
        running: scoped.filter((w) => w.status === "running").length,
        workers,
      };
      return {
        content: [{ type: "text", text: JSON.stringify(summary, null, 2) }],
        structuredContent: ensureWithinSizeBudget(summary),
      };
    }
  );

  server.registerTool(
    "wait_workers",
    {
      title: "等待底层工人完成",
      description: "阻塞等待一组指定 workerIds 全部进入终态（done/error/aborted）或达到超时时间。",
      inputSchema: {
        workerIds: z.array(z.string().min(1)).min(1).describe("需要等待的 workerId 列表"),
        timeoutSeconds: z.number().min(1).max(600).optional().describe("超时秒数，默认 180 秒"),
      },
    },
    async (args) => {
      const result = await agentManager.waitWorkers(args.workerIds, args.timeoutSeconds);
      const safeResult = ensureWithinSizeBudget(result);
      const lines = [
        `wait_workers: completed=${safeResult.completed}, timedOut=${safeResult.timedOut}, pending=${safeResult.pendingIds.length}`,
      ];
      for (const w of safeResult.workers) {
        lines.push(
          `\n[${w.name} | ${w.id} | session=${w.sessionId} | ${w.status} | steps=${w.steps} | modified=${w.modifiedFiles.length}]\n${
            w.error ? `ERROR: ${w.error}` : w.finalOutput
          }`
        );
      }
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: safeResult,
      };
    }
  );

  server.registerTool(
    "stop_worker",
    {
      title: "中止底层工人",
      description: "立即中止指定正在运行或排队的底层工人（取消进行中的 HTTP 请求与子命令进程）。",
      inputSchema: {
        workerId: z.string().min(1).describe("要中止的 workerId"),
      },
    },
    async (args) => {
      try {
        const worker = agentManager.stopWorker(args.workerId);
        const formatted = store.formatWorker(worker, { includeTrace: false });
        return {
          content: [{ type: "text", text: `已发送中止信号给工人 "${formatted.name}" (${formatted.id})。` }],
          structuredContent: ensureWithinSizeBudget({ ok: true, worker: formatted }),
        };
      } catch (err) {
        return makeToolError(err.message);
      }
    }
  );

  // --- v0.3.0 新增 Model+App 工具 (+3) ---

  server.registerTool(
    "sync_swarm_topology",
    {
      title: "同步蜂群中文拓扑与节点",
      description:
        "可选轻量同步工具：在三层大任务开工/收尾时顺手同步中文目标（goal）、线程分组（threads）、中层或自定义成员节点（members）与补充动态（event）；底层工人已自动记账，小/中两级任务无需调用。",
      inputSchema: {
        goal: z
          .object({
            title: z.string().optional().describe("简体中文任务总标题"),
            line: z.string().optional().describe("一句话中文目标说明"),
          })
          .optional(),
        threads: z
          .array(
            z.object({
              id: z.string().min(1),
              title: z.string().min(1),
              goal: z.string().optional(),
              difficulty: z.enum(["L1", "L2", "L3"]).optional(),
            })
          )
          .optional()
          .describe("中文线程分组列表"),
        members: z
          .array(
            z.object({
              id: z.string().optional(),
              name: z.string().min(1),
              tier: z.enum(["top", "mid", "bottom"]).optional(),
              difficulty: z.enum(["L1", "L2", "L3"]).optional(),
              model: z.string().optional(),
              reasoningEffort: z.string().optional(),
              roleLabel: z.string().optional(),
              taskSummary: z.string().optional(),
              status: z.enum(["running", "done", "waiting", "error", "aborted", "idle"]).optional(),
              threadId: z.string().optional(),
              latestMessage: z.string().optional(),
              workerId: z.string().optional(),
              conversationId: z
                .string()
                .optional()
                .describe("可选，AGY 会话 Conversation ID；传入后服务会只读解析该会话真实 Token/上下文/缓存消耗以展示 AGY 内部消耗"),
              modifiedFiles: z.array(z.string()).optional(),
              fileStats: z
                .array(
                  z.object({
                    path: z.string(),
                    added: z.number().optional(),
                    removed: z.number().optional(),
                  })
                )
                .optional(),
              trace: z.array(z.any()).optional(),
              usage: z
                .object({
                  inputTokens: z.number().optional(),
                  promptTokens: z.number().optional(),
                  completionTokens: z.number().optional(),
                  totalTokens: z.number().optional(),
                  cacheReadTokens: z.number().optional(),
                  thinkingTokens: z.number().optional(),
                  cacheHitPercent: z.number().optional(),
                })
                .optional(),
              contextWindow: z.number().optional(),
              lastPromptTokens: z.number().optional(),
              contextStats: z.record(z.any()).optional(),
            })
          )
          .optional()
          .describe("需要补充或更新的顶/中/底层成员节点"),
        event: z
          .object({
            from: z.string().optional(),
            to: z.string().optional(),
            kind: z.enum(["dispatch", "rework", "report", "card", "status", "message"]).optional(),
            text: z.string().min(1),
            workerId: z.string().optional(),
            threadId: z.string().optional(),
          })
          .optional()
          .describe("顺手记录的一条中文动态事件"),
        swarmId: z.string().optional().describe("可选，指定归属蜂群 ID（默认使用当前会话 Conversation ID；若 createNew=true 则忽略并自动生成全新 swarmId）"),
        createNew: z.boolean().optional().describe("设为 true 时强制新建一个全新独立蜂群并自动激活，不覆盖旧蜂群；用户在已有会话要求「新建一个蜂群」时必须设为 true"),
        workdir: z
          .string()
          .optional()
          .describe("可选，工作区根目录；若传入且成员仅提供 modifiedFiles 未提供 fileStats，自动调用 git diff --numstat 补全真实增删行数"),
        reset: z.boolean().optional().describe("是否先清空旧拓扑再写入，默认 false"),
      },
    },
    async (args) => {
      try {
        const enrichedArgs = enrichTopologyFileStats(args);
        const swarmView = store.syncTopology(enrichedArgs);
        const safePayload = ensureWithinSizeBudget({ ok: true, swarmId: swarmView.swarmId, swarmView });
        return {
          content: [
            {
              type: "text",
              text: `${args.createNew ? "已新建独立蜂群并同步拓扑" : "已同步蜂群拓扑"}（swarmId=${swarmView.swarmId}）：目标「${swarmView.goal.title}」，线程 ${swarmView.threads.length} 个，成员 ${swarmView.members.length} 个，动态 ${swarmView.events.length} 条。`,
            },
          ],
          structuredContent: safePayload,
        };
      } catch (err) {
        return makeToolError(`同步蜂群拓扑失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "create_task_card",
    {
      title: "发起任务需求确认卡",
      description:
        "在对话流中直接内嵌渲染一张交互式任务确认卡 / 问卷（最多 4 题，每题必带推荐默认值与理由，可附三层梯队调度预览）。仅当复杂任务存在关键架构/交互/边界分歧且 strategies.taskCardMode 不为 off 时使用。",
      inputSchema: {
        title: z.string().min(1).describe("确认卡简体中文标题"),
        summary: z.string().describe("任务背景与待确认重点的精炼说明"),
        swarmId: z.string().optional().describe("可选，传入当前会话 Conversation ID 以隔离归属到本会话专属蜂群"),
        swarmTitle: z.string().optional().describe("可选，本会话蜂群的简短中文标题"),
        stage: z.enum(["preflight", "midway"]).optional().describe("阶段：开工前 preflight（默认）或中途取舍 midway"),
        dispatchPreview: z
          .object({
            topTier: z.string().optional(),
            midTier: z.string().optional(),
            bottomWorkers: z
              .array(
                z.object({
                  name: z.string(),
                  difficulty: z.enum(["L1", "L2", "L3"]).optional(),
                  task: z.string(),
                  mode: z.enum(["read-only", "workspace-write"]).optional(),
                  reasoningEffort: z.enum(["off", "low", "high", "max"]).optional(),
                })
              )
              .optional(),
            note: z.string().optional(),
          })
          .optional()
          .describe("拟定的三层梯队调度预览"),
        questions: z
          .array(
            z.object({
              id: z.string().min(1),
              type: z.enum(["single", "multi", "text"]),
              prompt: z.string().min(1),
              reason: z.string().optional(),
              required: z.boolean().optional(),
              options: z
                .array(
                  z.object({
                    value: z.string().min(1),
                    label: z.string().min(1),
                    description: z.string().optional(),
                    recommended: z.boolean().optional(),
                  })
                )
                .optional(),
              defaultValue: z.union([z.string(), z.array(z.string())]).optional(),
              placeholder: z.string().optional(),
            })
          )
          .optional()
          .describe("待确认问题列表（最多 4 题，超出自动截断；每题必带推荐默认值）"),
      },
      _meta: INLINE_META,
    },
    async (args) => {
      try {
        const { card, truncatedCount } = store.createTaskCard(args);
        const fullState = store.getDashboardState({ includeTrace: true, swarmId: card.swarmId });
        const structured = ensureWithinSizeBudget({
          ...fullState,
          card,
          viewHint: {
            mode: "inline_card",
            cardId: card.id,
          },
        });
        const truncNote = truncatedCount > 0 ? `（超过 4 题上限，已自动保留前 4 题）` : "";
        return {
          content: [
            {
              type: "text",
              text: `已创建任务确认卡「${card.title}」(cardId=${card.id}, stage=${card.stage}, 共 ${card.questions.length} 题${truncNote})，已在对话中内嵌展示。请等待用户在卡片中提交决策（或后续调用 get_task_card 查询提交结果）。`,
            },
          ],
          structuredContent: structured,
        };
      } catch (err) {
        return makeToolError(`创建任务确认卡失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "get_task_card",
    {
      title: "读取任务确认卡状态",
      description: "读取指定 cardId（或最新一张）任务确认卡的当前状态（pending/submitted/dismissed）与用户提交的结构化答案及补充说明。",
      inputSchema: {
        cardId: z.string().optional().describe("可选，指定确认卡 ID；留空返回当前蜂群最新一张卡片"),
        swarmId: z.string().optional().describe("可选，指定蜂群 ID"),
      },
    },
    async (args) => {
      const card = store.getTaskCard(args?.cardId, args?.swarmId);
      if (!card) {
        return makeToolError(
          args?.cardId ? `未找到任务确认卡 cardId="${args.cardId}"` : "当前尚无任务确认卡记录"
        );
      }
      const payload = { card };
      return {
        content: [{ type: "text", text: JSON.stringify(card, null, 2) }],
        structuredContent: ensureWithinSizeBudget(payload),
      };
    }
  );

  // =========================================================
  // 3. App-Only Tools (仅 UI 可调用，对模型隐藏)
  // =========================================================

  server.registerTool(
    "app_get_state",
    {
      title: "获取控制台完整状态",
      description: "App-Only：拉取最新配置、脱敏中转站列表、底层工人列表与 AGY 模型目录。",
      inputSchema: z
        .object({
          includeTrace: z.boolean().optional(),
          swarmId: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const state = ensureWithinSizeBudget(
        store.getDashboardState({
          includeTrace: args?.includeTrace !== false,
          swarmId: args?.swarmId || null,
        })
      );
      return {
        content: [{ type: "text", text: "ok" }],
        structuredContent: state,
      };
    }
  );

  server.registerTool(
    "app_save_config",
    {
      title: "保存三层配置",
      description: "App-Only：保存顶/中/底层模型、思考深度、并发数、最大步数与编排策略开关。",
      inputSchema: z.object({}).passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        store.saveConfig(args);
        const state = ensureWithinSizeBudget({
          ok: true,
          ...store.getDashboardState({ includeTrace: true }),
        });
        return {
          content: [{ type: "text", text: "配置已保存" }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`保存配置失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_upsert_provider",
    {
      title: "新增或更新中转站",
      description:
        "App-Only：新增或更新 OpenAI 兼容中转站（含 contextWindow、maxTokens、supportsVision、maxRequestImages），并安全写入本机 secrets.json（绝不返回明文密钥）。",
      inputSchema: z
        .object({
          contextWindow: z.union([z.number(), z.string(), z.null()]).optional(),
          maxTokens: z.union([z.number(), z.string(), z.null()]).optional(),
          supportsVision: z.boolean().optional(),
          maxRequestImages: z.union([z.number(), z.string(), z.null()]).optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const provider = store.upsertProvider(args);
        const state = ensureWithinSizeBudget({
          ok: true,
          provider,
          ...store.getDashboardState({ includeTrace: true }),
        });
        return {
          content: [{ type: "text", text: `已保存中转站 ${provider.displayName} (${provider.id})` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`保存中转站失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_delete_provider",
    {
      title: "删除中转站",
      description: "App-Only：删除指定中转站配置及其本机存储的密钥。",
      inputSchema: z
        .object({
          providerId: z.string().optional(),
          id: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.providerId || args?.id;
        const deletedId = store.deleteProvider(targetId);
        const state = ensureWithinSizeBudget({
          ok: true,
          deletedId,
          ...store.getDashboardState({ includeTrace: true }),
        });
        return {
          content: [{ type: "text", text: `已删除中转站 ${deletedId}` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`删除中转站失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_test_provider",
    {
      title: "测试中转站连通性",
      description: "App-Only：测试指定中转站的 /models 连通性与延迟，可选发送极简 /chat/completions 探测。",
      inputSchema: z
        .object({
          providerId: z.string().optional(),
          id: z.string().optional(),
          pingChat: z.boolean().optional(),
          model: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.providerId || args?.id;
        const result = await agentManager.testProvider({
          providerId: targetId,
          pingChat: Boolean(args?.pingChat),
          model: args?.model,
        });
        return {
          content: [{ type: "text", text: result.message }],
          structuredContent: result,
        };
      } catch (err) {
        return makeToolError(`测试连通性失败: ${err.message}`, {
          ok: false,
          error: err.message,
          message: err.message,
        });
      }
    }
  );

  server.registerTool(
    "app_fetch_models",
    {
      title: "拉取远端模型列表",
      description:
        "App-Only：根据表单中的 Base URL 与 API Key（无需先保存中转站）拉取远端 /models 模型列表，自动兼容 /v1/models 兜底并去重排序（绝不泄露密钥）。",
      inputSchema: z
        .object({
          baseURL: z.string().optional(),
          apiKey: z.string().optional(),
          apiKeyEnv: z.string().optional(),
          providerId: z.string().optional(),
          provider: z.record(z.any()).optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const raw =
        args && typeof args === "object" && args.provider && typeof args.provider === "object"
          ? {
              ...args.provider,
              baseURL: args.baseURL ?? args.provider.baseURL,
              apiKey: args.apiKey ?? args.provider.apiKey,
              apiKeyEnv: args.apiKeyEnv ?? args.provider.apiKeyEnv,
              providerId: args.providerId ?? args.provider.providerId ?? args.provider.id,
            }
          : args || {};

      const base = String(raw.baseURL ?? "").trim().replace(/\/+$/, "");
      if (!base) {
        const error = "请先填写 Base URL";
        return {
          content: [{ type: "text", text: error }],
          structuredContent: { ok: false, models: [], count: 0, statusCode: 0, latencyMs: 0, error },
        };
      }

      let parsedUrl;
      try {
        parsedUrl = new URL(base);
      } catch {
        const error = `无效的 Base URL: ${base}`;
        return {
          content: [{ type: "text", text: error }],
          structuredContent: { ok: false, models: [], count: 0, statusCode: 0, latencyMs: 0, error },
        };
      }
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        const error = "Base URL 必须使用 http:// 或 https:// 协议";
        return {
          content: [{ type: "text", text: error }],
          structuredContent: { ok: false, models: [], count: 0, statusCode: 0, latencyMs: 0, error },
        };
      }

      // 密钥解析优先级：1) 表单明文 apiKey  2) 已有 providerId 的已存/环境变量密钥  3) 表单 apiKeyEnv 环境变量
      let resolvedApiKey = "";
      if (typeof raw.apiKey === "string" && raw.apiKey.trim()) {
        resolvedApiKey = raw.apiKey.trim();
      } else {
        const pid = String(raw.providerId ?? "").trim();
        if (pid) {
          const existing = store.getProviderById(pid);
          if (existing) {
            resolvedApiKey = store.resolveApiKey(existing);
          }
        }
        if (!resolvedApiKey && typeof raw.apiKeyEnv === "string" && raw.apiKeyEnv.trim()) {
          const envVal = process.env[raw.apiKeyEnv.trim()];
          if (typeof envVal === "string" && envVal.trim()) {
            resolvedApiKey = envVal.trim();
          }
        }
      }

      const headers = { Accept: "application/json" };
      if (resolvedApiKey) {
        headers.Authorization = `Bearer ${resolvedApiKey}`;
      }

      const startedAt = Date.now();
      let endpointUsed = `${base}/models`;
      try {
        let res = await fetch(endpointUsed, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(15000),
        });

        if (res.status === 404 && !/\/v1$/i.test(base)) {
          await res.text().catch(() => "");
          endpointUsed = `${base}/v1/models`;
          res = await fetch(endpointUsed, {
            method: "GET",
            headers,
            signal: AbortSignal.timeout(15000),
          });
        }

        const bodyText = await res.text();
        const latencyMs = Date.now() - startedAt;

        if (!res.ok) {
          const safeSnippet = scrubSecret(bodyText.slice(0, 300), resolvedApiKey);
          const error = `HTTP ${res.status}: ${safeSnippet || res.statusText || "请求失败"}`;
          return {
            content: [{ type: "text", text: error }],
            structuredContent: {
              ok: false,
              models: [],
              count: 0,
              statusCode: res.status,
              latencyMs,
              error,
            },
          };
        }

        let parsed;
        try {
          parsed = JSON.parse(bodyText);
        } catch (parseErr) {
          const error = `远端 /models 返回非 JSON 内容: ${parseErr.message}`;
          return {
            content: [{ type: "text", text: error }],
            structuredContent: {
              ok: false,
              models: [],
              count: 0,
              statusCode: res.status,
              latencyMs,
              error,
            },
          };
        }

        const models = extractModelIdsFromPayload(parsed);
        const payload = ensureWithinSizeBudget({
          ok: true,
          models,
          count: models.length,
          latencyMs,
          statusCode: res.status,
          endpointUsed,
        });
        return {
          content: [
            {
              type: "text",
              text: `已获取 ${models.length} 个模型 (HTTP ${res.status}, ${latencyMs}ms)`,
            },
          ],
          structuredContent: payload,
        };
      } catch (err) {
        const latencyMs = Date.now() - startedAt;
        const isTimeout = err?.name === "TimeoutError" || err?.name === "AbortError";
        const error = isTimeout
          ? "请求 /models 超时（15s）"
          : scrubSecret(`连接失败: ${err?.message || err}`, resolvedApiKey);
        return {
          content: [{ type: "text", text: error }],
          structuredContent: {
            ok: false,
            models: [],
            count: 0,
            statusCode: 0,
            latencyMs,
            error,
          },
        };
      }
    }
  );

  server.registerTool(
    "app_stop_worker",
    {
      title: "中止工人任务",
      description: "App-Only：从 UI 看板中止指定运行中的底层工人。",
      inputSchema: z
        .object({
          workerId: z.string().optional(),
          id: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.workerId || args?.id;
        const worker = agentManager.stopWorker(targetId);
        const formatted = store.formatWorker(worker, { includeTrace: true });
        const state = ensureWithinSizeBudget({
          ok: true,
          worker: formatted,
          ...store.getDashboardState({ includeTrace: true }),
        });
        return {
          content: [{ type: "text", text: `已中止任务 ${targetId}` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`中止任务失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_clear_finished_workers",
    {
      title: "清空已结束任务",
      description: "App-Only：清空所有非运行状态（done/error/aborted）的底层工人记录。",
      inputSchema: z.object({}).passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const removedCount = store.clearFinishedWorkers(args?.swarmId || null);
      const state = ensureWithinSizeBudget({
        ok: true,
        removedCount,
        ...store.getDashboardState({ includeTrace: true, swarmId: args?.swarmId || null }),
      });
      return {
        content: [{ type: "text", text: `已清空 ${removedCount} 条已结束任务记录` }],
        structuredContent: state,
      };
    }
  );

  // --- v0.3.0 新增 App-Only 工具 (+3) ---

  server.registerTool(
    "app_submit_task_card",
    {
      title: "提交任务确认卡",
      description: "App-Only：保存用户提交的确认卡答案与补充说明，返回最新完整状态及结构化中文回复文本 replyText。",
      inputSchema: z
        .object({
          cardId: z.string().optional(),
          id: z.string().optional(),
          answers: z.record(z.any()).optional(),
          customNote: z.string().optional(),
          useRecommended: z.boolean().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.cardId || args?.id;
        const { card, replyText } = store.submitTaskCard({
          cardId: targetId,
          answers: args?.answers,
          customNote: args?.customNote,
          useRecommended: args?.useRecommended === true,
        });
        const state = ensureWithinSizeBudget({
          ok: true,
          card,
          replyText,
          ...store.getDashboardState({ includeTrace: true }),
        });
        return {
          content: [{ type: "text", text: replyText }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`提交任务确认卡失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_dismiss_task_card",
    {
      title: "忽略关闭任务确认卡",
      description: "App-Only：将指定任务确认卡标记为 dismissed 并返回最新完整状态。",
      inputSchema: z
        .object({
          cardId: z.string().optional(),
          id: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.cardId || args?.id;
        const card = store.dismissTaskCard(targetId);
        const state = ensureWithinSizeBudget({
          ok: true,
          card,
          ...store.getDashboardState({ includeTrace: true }),
        });
        return {
          content: [{ type: "text", text: `已关闭任务确认卡 ${card.id}` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`关闭任务确认卡失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_reset_topology",
    {
      title: "重置蜂群拓扑视图",
      description: "App-Only：清空 topology.json 开启新任务视图（默认保留配置、密钥与历史工人；可传 clearWorkers: true 一并清理已结束工人）。",
      inputSchema: z
        .object({
          clearWorkers: z.boolean().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const { removedWorkers } = store.resetTopology({
          clearWorkers: args?.clearWorkers === true,
          swarmId: args?.swarmId || null,
        });
        const state = ensureWithinSizeBudget({
          ok: true,
          removedWorkers,
          ...store.getDashboardState({ includeTrace: true, swarmId: args?.swarmId || null }),
        });
        return {
          content: [{ type: "text", text: "已重置蜂群拓扑视图" }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`重置拓扑失败: ${err.message}`);
      }
    }
  );

  // --- v0.4.0 新增 App-Only 多蜂群切换/新建/删除工具 (+3) ---

  server.registerTool(
    "app_create_swarm",
    {
      title: "新建独立蜂群",
      description: "App-Only：创建一个全新的空白蜂群并切换为当前活跃蜂群。",
      inputSchema: z
        .object({
          id: z.string().optional(),
          title: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const swarm = store.createSwarm({ id: args?.id, title: args?.title });
        const state = ensureWithinSizeBudget({
          ok: true,
          swarm,
          ...store.getDashboardState({ includeTrace: true, swarmId: swarm.id }),
        });
        return {
          content: [{ type: "text", text: `已新建蜂群「${swarm.title}」` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`新建蜂群失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_switch_swarm",
    {
      title: "切换活跃蜂群",
      description: "App-Only：切换到指定 swarmId 的独立蜂群视图。",
      inputSchema: z
        .object({
          swarmId: z.string().optional(),
          id: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.swarmId || args?.id;
        const swarm = store.switchSwarm(targetId);
        const state = ensureWithinSizeBudget({
          ok: true,
          swarm,
          ...store.getDashboardState({ includeTrace: true, swarmId: swarm.id }),
        });
        return {
          content: [{ type: "text", text: `已切换到蜂群「${swarm.title}」` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`切换蜂群失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_rename_swarm",
    {
      title: "重命名蜂群",
      description: "App-Only：修改指定蜂群的显示名称并同步更新拓扑标题。",
      inputSchema: z
        .object({
          swarmId: z.string().optional(),
          id: z.string().optional(),
          title: z.string().min(1),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.swarmId || args?.id;
        const swarm = store.renameSwarm(targetId, args?.title);
        const state = ensureWithinSizeBudget({
          ok: true,
          swarm,
          ...store.getDashboardState({ includeTrace: true, swarmId: swarm.id }),
        });
        return {
          content: [{ type: "text", text: `已将蜂群重命名为「${swarm.title}」` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`重命名蜂群失败: ${err.message}`);
      }
    }
  );

  server.registerTool(
    "app_delete_swarm",
    {
      title: "删除旧蜂群",
      description: "App-Only：删除指定无运行中工人的旧蜂群及其关联记录。",
      inputSchema: z
        .object({
          swarmId: z.string().optional(),
          id: z.string().optional(),
        })
        .passthrough(),
      _meta: APP_ONLY_META,
    },
    async (args) => {
      try {
        const targetId = args?.swarmId || args?.id;
        const { deletedId, activeSwarmId } = store.deleteSwarm(targetId);
        const state = ensureWithinSizeBudget({
          ok: true,
          deletedId,
          ...store.getDashboardState({ includeTrace: true, swarmId: activeSwarmId }),
        });
        return {
          content: [{ type: "text", text: `已删除蜂群 ${deletedId}` }],
          structuredContent: state,
        };
      } catch (err) {
        return makeToolError(`删除蜂群失败: ${err.message}`);
      }
    }
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[hybrid-swarm] MCP Server started (dataDir=${dataDir}, uiHtml=${uiHtml})`);
}

main().catch((err) => {
  console.error(`[hybrid-swarm] Fatal error: ${err?.stack || err}`);
  process.exit(1);
});
