import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/app-with-deps';
import { renderBeeAvatar, renderBeeCapsule } from './bees.js';
import { buildGraphScene, computeHiveSnap, renderGraphHoverCardContent, renderGraphTab } from './graph.js';
import { formatActorDisplayName, reasoningLabel } from './labels.js';
import { renderTaskCard, ensureCardDraft } from './task-card.js';
import { renderConfigTabView } from './config-tab.js';
import { renderMemberDetailView } from './member-detail.js';

const FALLBACK_AGY_MODELS = [
  { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)', group: 'Gemini 4 Neon' },
  { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)', group: 'Gemini 4 Neon' },
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)', group: 'Gemini 4 Neon' },
  { id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)', group: 'Gemini 4 Neon' },
  { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)', group: 'Gemini 4 Hydrogen' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)', group: 'Gemini 4 Hydrogen' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)', group: 'Gemini 4 Hydrogen' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)', group: 'Gemini 4 Hydrogen' },
  { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)', group: 'Gemini 4 Carbon' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)', group: 'Gemini 4 Carbon' },
  { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)', group: 'Gemini 4 Carbon' },
  { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)', group: 'Claude 5.5' },
  { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)', group: 'Claude 5.5' },
  { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)', group: 'Claude 5.5' },
  { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)', group: 'Claude 5.5' },
  { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)', group: 'Claude 5.5' },
  { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)', group: 'Claude 5.5' },
];

const AGY_BASE_FALLBACK_ORDER = [
  { baseId: 'gemini-4-neon', label: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { baseId: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { baseId: 'gemini-4-carbon', label: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'] },
  { baseId: 'claude-opus-5-5', label: 'Claude Opus 5.5', efforts: ['low', 'medium', 'high'] },
  { baseId: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', efforts: ['low', 'medium', 'high'] },
];

const AGY_EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh'];
const AGY_EFFORT_META = {
  low: { zh: '低', en: 'Low', fullEn: 'Low' },
  medium: { zh: '中', en: 'Med', fullEn: 'Medium' },
  high: { zh: '高', en: 'High', fullEn: 'High' },
  xhigh: { zh: '极高', en: 'XHigh', fullEn: 'XHigh' },
};

const DEFAULT_CONFIG = {
  topTier: { model: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
  midTier: {
    enabledMode: 'auto',
    backend: 'agy',
    model: 'flash',
    label: 'Flash（推荐 · 轻量快跑）',
    providerId: 'd1',
    relayModel: '',
    reasoningEffort: 'high',
  },
  bottomTier: {
    providerId: 'd1',
    model: 'deepseek-v4.1-flash-1017',
    reasoningEffort: 'high',
    defaultMode: 'read-only',
    maxConcurrency: 4,
    maxSteps: 20,
  },
  strategies: {
    phase1CoordMapOnly: true,
    autoWorktreeOnWrite: true,
    skipMidTierForSmallTasks: true,
    taskCardMode: 'auto',
  },
};

const REASONING_OPTIONS = [
  { value: 'off', zh: '关闭', en: 'Off' },
  { value: 'low', zh: '低', en: 'Low' },
  { value: 'high', zh: '高', en: 'High' },
  { value: 'max', zh: '极高', en: 'Max' },
];

const MID_MODE_OPTIONS = [
  { value: 'auto', label: '智能按复杂度' },
  { value: 'always', label: '始终启用' },
  { value: 'off', label: '关闭' },
];

const WORKER_MODE_OPTIONS = [
  { value: 'read-only', label: '只读探路' },
  { value: 'workspace-write', label: '可写修改' },
];

const STATUS_META = {
  running: { label: '运行中', cls: 'pill-info', pulse: true },
  done: { label: '已完成', cls: 'pill-success', pulse: false },
  waiting: { label: '等待中', cls: 'pill-warning', pulse: false },
  error: { label: '执行失败', cls: 'pill-danger', pulse: false },
  aborted: { label: '已中止', cls: 'pill-warning', pulse: false },
  idle: { label: '待命中', cls: 'pill-subtle', pulse: false },
};

const DIFF_META = {
  L1: { label: '1层 L1', cls: 'diff-l1' },
  L2: { label: '2层 L2', cls: 'diff-l2' },
  L3: { label: '3层 L3', cls: 'diff-l3' },
};

const EVENT_KIND_META = {
  dispatch: { label: '派发任务', cls: 'kind-dispatch' },
  rework: { label: '打回返工', cls: 'kind-rework' },
  report: { label: '完成汇报', cls: 'kind-report' },
  card: { label: '任务确认卡', cls: 'kind-card' },
  status: { label: '状态变更', cls: 'kind-status' },
  message: { label: '协作消息', cls: 'kind-message' },
};

const TRACE_TYPE_META = {
  thinking: { label: '思考', cls: 'pill-info' },
  tool_call: { label: '工具调用', cls: 'pill-warning' },
  tool_result: { label: '工具结果', cls: 'pill-success' },
  assistant: { label: '回复', cls: 'pill-info' },
  compaction: { label: '自动压缩', cls: 'pill-info' },
  retry: { label: '重试', cls: 'pill-warning' },
  error: { label: '错误', cls: 'pill-danger' },
};

// Runtime UI state
const ui = {
  connected: false,
  loading: true,
  refreshing: false,
  savingConfig: false,
  errorBanner: '',
  activeTab: 'overview', // 'overview' | 'feed' | 'members' | 'graph' | 'config'
  landingMode: true, // 新打开面板默认进入「新建蜂群」初始引导页；由会话指定 swarmId 或手动点进蜂群后进入控制台
  detail: null, // null | { type: 'member', id } | { type: 'thread', id }
  inlineCardId: null, // 非空时以精简内嵌任务确认卡模式展示
  hostCapabilities: {},
  serverState: {
    activeSwarmId: 'default',
    swarms: [],
    config: structuredClone(DEFAULT_CONFIG),
    providers: [],
    workers: [],
    agyModels: FALLBACK_AGY_MODELS,
    swarmView: createFallbackSwarmView(DEFAULT_CONFIG, []),
    taskCards: [],
  },
  selectedSwarmId: null,
  swarmMenuOpen: false,
  switchingSwarm: false,
  confirmDeleteSwarm: false,
  renamingSwarmId: null,
  renameTitleDraft: '',
  draftConfig: structuredClone(DEFAULT_CONFIG),
  isConfigDirty: false,
  customModelMode: false,
  midCustomModelMode: false,

  // Overview & Detail state
  completedAccordionOpen: false,
  expandedDetailTaskIds: new Set(),
  selectedRunByMember: {}, // memberId -> runId (workerId)

  // Feed state
  feedSearch: '',
  feedFilter: 'all', // 'all' | 'dispatch' | 'rework' | 'report' | 'card'

  // Members state
  memberSearch: '',

  // Graph state
  graph: {
    mode: 'hive', // 'hive' | 'mention'
    live: true,
    cursor: 0,
    playing: false,
    uniformPace: true,
    speed: 1, // 1 | 2
    zoom: 1,
    hexSnap: true,
    snapPreview: null,
    playTimer: null,
    nodeOffsets: { hive: {}, mention: {} },
    hoverItems: new Map(),
    hoveredKey: null,
    dragging: null,
    suppressClickUntil: 0,
  },

  // Task Cards drafts & submission
  cardDrafts: {}, // cardId -> { answers, customNote }
  submittingCardId: null,

  // Launch drawer
  launchOpen: false,
  launchTask: '',
  launchBusy: false,

  // Provider form & actions (v0.2.0 preserved 100%)
  providerFormOpen: false,
  providerFormMode: 'create',
  providerForm: createEmptyProviderForm(),
  providerFormBusy: false,
  showApiKeyText: false,
  fetchingModels: false,
  fetchedModels: [],
  fetchedModelsMeta: null,
  fetchedModelsError: '',
  modelPickerOpen: false,
  modelSearchQuery: '',
  defaultModelManualMode: false,
  confirmDeleteProviderId: null,
  testingProviderIds: new Set(),
  testResults: {},
  testPingChat: {},

  // Workers actions & polling
  autoPoll: true,
  pollTimer: null,
  pollInFlight: false,
  clearingWorkers: false,
  stoppingWorkerIds: new Set(),
  reworkTargetId: null,
  reworkWorkerId: null,
  reworkPromptMap: {},
  reworkBusy: false,

  // Toasts
  toasts: [],
};

let hasReceivedState = false;
let toastSeq = 0;

function createFallbackSwarmView(cfg, workers) {
  const list = Array.isArray(workers) ? workers : [];
  const members = [
    {
      id: 'coordinator',
      name: 'coordinator',
      tier: 'top',
      difficulty: 'L1',
      model: cfg?.topTier?.model || 'gemini-4-neon-high',
      roleLabel: '顶层总控',
      taskSummary: '规划、点读核心代码与最终验收',
      status: list.some((w) => w.status === 'running') ? 'running' : 'idle',
      latestMessage: list.length > 0 ? `当前已调度 ${list.length} 个底层工人` : '等待发起三层混合蜂群任务',
    },
    ...list.map((w) => ({
      id: w.id || w.name,
      name: w.name || w.id,
      tier: 'bottom',
      difficulty: 'L3',
      model: w.model || '',
      reasoningEffort: w.reasoningEffort || 'high',
      roleLabel: '底层执行',
      taskSummary: w.task || '',
      status: w.status || 'idle',
      latestMessage: w.error || (w.finalOutput ? String(w.finalOutput).slice(0, 90) : ''),
      workerId: w.id,
      sessionId: w.sessionId,
      mode: w.mode,
      steps: w.steps,
      maxSteps: w.maxSteps,
      elapsedMs: w.elapsedMs,
      usage: w.usage,
      contextWindow: w.contextWindow,
      lastPromptTokens: w.lastPromptTokens,
      contextUsagePct: w.contextUsagePct,
      contextStats: w.contextStats,
      compactions: w.compactions,
      modifiedFiles: w.modifiedFiles,
      fileStats: w.fileStats,
      finalOutput: w.finalOutput,
      error: w.error,
    })),
  ];

  const doneTasks = list.filter((w) => w.status === 'done').length;
  const runningTasks = list.filter((w) => w.status === 'running').length;
  const failedTasks = list.filter((w) => w.status === 'error' || w.status === 'aborted').length;

  const midTierStandby = cfg?.midTier?.enabledMode && cfg.midTier.enabledMode !== 'off'
    ? (cfg.midTier.backend === 'relay'
        ? {
            backend: 'relay',
            model: cfg.midTier.relayModel || cfg.bottomTier?.model || '中转站模型',
            label: cfg.midTier.relayModel || cfg.bottomTier?.model || '中转站模型',
            enabledMode: cfg.midTier.enabledMode,
          }
        : {
            backend: 'agy',
            model: cfg.midTier.model || 'flash',
            label: cfg.midTier.label || cfg.midTier.model || 'Flash（推荐 · 轻量快跑）',
            enabledMode: cfg.midTier.enabledMode,
          })
    : null;

  return {
    goal: {
      title: 'Hybrid Swarm 控制台',
      line: list.length > 0
        ? `三层混合蜂群协作中：已完成 ${doneTasks}/${list.length} 项任务`
        : '随时在对话中发起 /hybrid-swarm，由 1层 L1 调度 2层 L2，L2 按需调度 3层 L3',
    },
    threads: [],
    members,
    events: [],
    midTierStandby,
    summary: {
      totalTasks: list.length,
      doneTasks,
      runningTasks,
      failedTasks,
      totalEvents: 0,
      elapsedMs: 0,
    },
  };
}

function createEmptyProviderForm() {
  return {
    id: '',
    displayName: '',
    baseURL: '',
    modelsText: '',
    defaultModel: '',
    apiKeyEnv: '',
    apiKey: '',
    clearApiKey: false,
    supportsReasoning: true,
    contextWindow: 800000,
    maxTokens: 16384,
    supportsVision: true,
    maxRequestImages: 16,
    hasStoredKey: false,
  };
}

function resetProviderModelPickerState() {
  ui.fetchingModels = false;
  ui.fetchedModels = [];
  ui.fetchedModelsMeta = null;
  ui.fetchedModelsError = '';
  ui.modelPickerOpen = false;
  ui.modelSearchQuery = '';
  ui.defaultModelManualMode = false;
}

function parseModelsText(text) {
  if (!text || typeof text !== 'string') return [];
  const list = text
    .split(/[\n,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(list)];
}

function getProviderDefaultModelCandidates() {
  const selected = parseModelsText(ui.providerForm.modelsText);
  if (selected.length > 0) return selected;
  return Array.isArray(ui.fetchedModels) ? ui.fetchedModels : [];
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '-';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  return `${mins}m ${secs}s`;
}

function computeElapsedMs(worker) {
  if (!worker) return 0;
  if (worker.status === 'running' && worker.startedAt) {
    const start = typeof worker.startedAt === 'number'
      ? worker.startedAt
      : Date.parse(worker.startedAt);
    if (Number.isFinite(start)) {
      return Math.max(0, Date.now() - start);
    }
  }
  return typeof worker.elapsedMs === 'number' ? worker.elapsedMs : 0;
}

function formatTimeShort(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

function formatNumber(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US');
}

function formatCompactTokens(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1000000) return `${Math.round((n / 1000000) * 10) / 10}M`;
  if (n >= 1000) return `${Math.round((n / 1000) * 10) / 10}K`;
  return String(Math.round(n));
}

// ---------- 三层消耗 / AGY 限额 辅助 ----------

/** 百分比：整数不带小数，否则保留 1 位小数；非法值返回 '—'。 */
function formatPercent1(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** 倒计时：把毫秒差格式化为「3天2小时 / 5小时12分 / 8分 / 23秒」等简短文案。 */
function formatCountdown(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return '—';
  if (n <= 0) return '已重置';
  const totalSec = Math.floor(n / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  if (d > 0) return `${d}天${h}小时`;
  if (h > 0) return `${h}小时${m}分`;
  if (m > 0) return `${m}分`;
  return `${totalSec}秒`;
}

/** 限额窗口英文/代号 → 中文短标签。 */
function agyWindowLabel(win) {
  const w = String(win || '').toLowerCase();
  if (w === 'weekly' || w === 'week' || w === '7d') return '周';
  if (w === '5h' || w === 'fivehour' || w === 'five-hours' || w === '5-hours') return '5h';
  return String(win || '');
}

/**
 * 概览页紧凑「三层消耗对比 + 可选 AGY 账号限额」区块。
 * - 三层消耗：仅在 usageSummary 有数据（totalTokens>0 或存在成员/请求）时渲染；
 * - AGY 限额：仅在 state.agyQuota.groups 存在且非空时渲染，无数据时完全不占空间。
 * @returns {string} 可为空字符串
 */
function renderSwarmUsageBlock(swarm) {
  const usageSummary =
    swarm && swarm.usageSummary && typeof swarm.usageSummary === 'object' ? swarm.usageSummary : null;
  const quota =
    ui.serverState && ui.serverState.agyQuota && typeof ui.serverState.agyQuota === 'object'
      ? ui.serverState.agyQuota
      : null;
  const quotaGroups =
    quota && Array.isArray(quota.groups)
      ? quota.groups.filter((g) => g && Array.isArray(g.buckets) && g.buckets.length > 0)
      : [];

  const agy = (usageSummary && usageSummary.agy) || {};
  const relay = (usageSummary && usageSummary.relay) || {};
  const hasUsage =
    Boolean(usageSummary) &&
    (Number(usageSummary.totalTokens) > 0 ||
      Number(agy.totalTokens) > 0 ||
      Number(relay.totalTokens) > 0 ||
      Number(agy.requestCount) > 0 ||
      Number(relay.requestCount) > 0 ||
      Number(agy.memberCount) > 0 ||
      Number(relay.memberCount) > 0);

  if (!hasUsage && quotaGroups.length === 0) return '';

  let out = '';

  if (hasUsage) {
    const totalTokens = Number(usageSummary.totalTokens) || (Number(agy.totalTokens) || 0) + (Number(relay.totalTokens) || 0);
    const agyTokens = Number(agy.totalTokens) || 0;
    const relayTokens = Number(relay.totalTokens) || 0;
    const agyReq = Number(agy.requestCount) || 0;
    const relayReq = Number(relay.requestCount) || 0;
    const cacheHit =
      agy.cacheHitPercent != null && Number.isFinite(Number(agy.cacheHitPercent))
        ? Number(agy.cacheHitPercent)
        : null;
    const relayShareRaw = usageSummary.relaySharePercent;
    const relayShare =
      relayShareRaw != null && Number.isFinite(Number(relayShareRaw))
        ? Math.max(0, Math.min(100, Number(relayShareRaw)))
        : null;

    out += `
      <section class="sw-card ov-usage-card">
        <div class="ov-card-head">
          <span class="ov-card-title"><span class="dot dot-info"></span>三层消耗对比</span>
          <span class="field-hint mono">合计 ${escapeHtml(formatCompactTokens(totalTokens))} Tok</span>
        </div>
        <div class="ov-usage-grid">
          <div class="ov-usage-col">
            <span class="ov-usage-col-title">AGY 内部（L1+L2）</span>
            <div class="ov-usage-metrics">
              <span><strong>${escapeHtml(formatCompactTokens(agyTokens))}</strong> Tok</span>
              ${cacheHit != null ? `<span class="ov-usage-cache">缓存命中 <strong>${escapeHtml(formatPercent1(cacheHit))}%</strong></span>` : ''}
              <span><strong>${escapeHtml(formatNumber(agyReq))}</strong> 请求</span>
            </div>
          </div>
          <div class="ov-usage-col">
            <span class="ov-usage-col-title">中转站（L3/Relay）</span>
            <div class="ov-usage-metrics">
              <span><strong>${escapeHtml(formatCompactTokens(relayTokens))}</strong> Tok</span>
              <span><strong>${escapeHtml(formatNumber(relayReq))}</strong> 请求</span>
            </div>
          </div>
        </div>
        ${relayShare != null ? `
          <div class="ov-usage-share">
            <div class="ov-share-bar" title="中转站分担 ${escapeHtml(formatPercent1(relayShare))}%">
              <span class="ov-share-fill" style="width:${relayShare}%"></span>
            </div>
            <span class="field-hint">中转站分担 <strong>${escapeHtml(formatPercent1(relayShare))}%</strong></span>
          </div>
        ` : ''}
      </section>
    `;
  }

  if (quotaGroups.length > 0) {
    const observedAt = Number(quota.observedAt);
    const observedStr = Number.isFinite(observedAt) ? formatTimeShort(observedAt) : '';
    const emailMasked = quota.emailMasked ? String(quota.emailMasked) : '';
    out += `
      <section class="sw-card ov-quota-card">
        <div class="ov-card-head">
          <span class="ov-card-title"><span class="dot dot-info"></span>AGY 账号限额</span>
          ${emailMasked ? `<span class="field-hint mono" title="${escapeHtml(`观测于 ${observedStr || '—'}`)}">${escapeHtml(emailMasked)}</span>` : ''}
        </div>
        <div class="ov-quota-groups">
          ${quotaGroups.map((g) => {
            const displayName = String(g.displayName || 'AGY');
            const buckets = g.buckets.filter((b) => b);
            const titleParts = buckets.map((b) => {
              const resetIn = Number(b.resetTimeMs) ? formatCountdown(Number(b.resetTimeMs) - Date.now()) : '—';
              return `${agyWindowLabel(b.window)} 剩余 ${formatPercent1(b.remainingPercent)}%（${resetIn}后重置）`;
            });
            const titleExtra = [];
            if (observedStr) titleExtra.push(`观测于 ${observedStr}`);
            if (emailMasked) titleExtra.push(emailMasked);
            const title = [...titleParts, ...titleExtra].join(' · ');
            return `
              <div class="ov-quota-group" title="${escapeHtml(title)}">
                <span class="ov-quota-name">${escapeHtml(displayName)}</span>
                ${buckets.map((b) => `
                  <span class="ov-quota-pill">${escapeHtml(agyWindowLabel(b.window))} <strong>${escapeHtml(formatPercent1(b.remainingPercent))}%</strong></span>
                `).join('')}
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  return out;
}

function clampInt(val, min, max, fallback) {
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// ---------- AGY Base Model + Effort Helpers ----------

function getAgyBaseModelFamilies() {
  const models = Array.isArray(ui.serverState.agyModels) && ui.serverState.agyModels.length > 0
    ? ui.serverState.agyModels
    : FALLBACK_AGY_MODELS;

  const map = new Map();
  for (const m of models) {
    if (!m || typeof m.id !== 'string') continue;
    const match = /^(.+)-(low|medium|high|xhigh)$/.exec(m.id);
    if (match) {
      const baseId = match[1];
      const effort = match[2];
      const cleanLabel = (m.label || baseId).replace(/\s*\([^)]*\)\s*$/, '').trim() || baseId;
      if (!map.has(baseId)) {
        map.set(baseId, { baseId, label: cleanLabel, efforts: [], entries: {} });
      }
      const fam = map.get(baseId);
      if (!fam.efforts.includes(effort)) fam.efforts.push(effort);
      fam.entries[effort] = { id: m.id, label: m.label || `${cleanLabel} (${AGY_EFFORT_META[effort].fullEn})` };
    } else if (!map.has(m.id)) {
      map.set(m.id, {
        baseId: m.id,
        label: m.label || m.id,
        efforts: [],
        entries: { default: { id: m.id, label: m.label || m.id } },
      });
    }
  }

  if (map.size === 0) {
    for (const f of AGY_BASE_FALLBACK_ORDER) {
      const entries = {};
      for (const eff of f.efforts) {
        entries[eff] = { id: `${f.baseId}-${eff}`, label: `${f.label} (${AGY_EFFORT_META[eff].fullEn})` };
      }
      map.set(f.baseId, { baseId: f.baseId, label: f.label, efforts: [...f.efforts], entries });
    }
  }

  const families = Array.from(map.values()).map((fam) => ({
    ...fam,
    efforts: fam.efforts.sort((a, b) => AGY_EFFORT_ORDER.indexOf(a) - AGY_EFFORT_ORDER.indexOf(b)),
  }));

  const preferredOrder = AGY_BASE_FALLBACK_ORDER.map((x) => x.baseId);
  families.sort((a, b) => {
    const ia = preferredOrder.indexOf(a.baseId);
    const ib = preferredOrder.indexOf(b.baseId);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.baseId.localeCompare(b.baseId);
  });

  return families;
}

function parseAgyModelChoice(fullModelId, families) {
  const id = typeof fullModelId === 'string' ? fullModelId.trim() : '';
  const match = /^(.+)-(low|medium|high|xhigh)$/.exec(id);
  if (match) {
    const fam = families.find((f) => f.baseId === match[1]);
    if (fam) return { baseId: fam.baseId, effort: match[2], family: fam };
  }
  const direct = families.find((f) => f.baseId === id);
  if (direct) {
    const fallbackEffort = direct.efforts.includes('high')
      ? 'high'
      : (direct.efforts[direct.efforts.length - 1] || null);
    return { baseId: direct.baseId, effort: fallbackEffort, family: direct };
  }
  if (id) {
    return {
      baseId: id,
      effort: null,
      family: { baseId: id, label: id, efforts: [], entries: { default: { id, label: id } } },
      isCustom: true,
    };
  }
  const first = families[0];
  const fallbackEffort = first?.efforts.includes('high') ? 'high' : (first?.efforts[0] || null);
  return { baseId: first?.baseId || '', effort: fallbackEffort, family: first };
}

function buildAgyModelFromBaseAndEffort(baseId, desiredEffort, families) {
  const fam = families.find((f) => f.baseId === baseId);
  if (!fam) return { model: baseId, label: baseId };
  if (!fam.efforts.length) {
    const entry = fam.entries.default || { id: fam.baseId, label: fam.label };
    return { model: entry.id, label: entry.label };
  }
  let effort = desiredEffort;
  if (!effort || !fam.efforts.includes(effort)) {
    effort = fam.efforts.includes('high') ? 'high' : fam.efforts[fam.efforts.length - 1];
  }
  const entry = fam.entries[effort];
  if (entry) return { model: entry.id, label: entry.label };
  const meta = AGY_EFFORT_META[effort] || { fullEn: effort };
  return { model: `${fam.baseId}-${effort}`, label: `${fam.label} (${meta.fullEn})` };
}

function findAgyModelLabel(modelId) {
  const found = (ui.serverState.agyModels || FALLBACK_AGY_MODELS).find((m) => m.id === modelId);
  if (found) return found.label;
  const families = getAgyBaseModelFamilies();
  const parsed = parseAgyModelChoice(modelId, families);
  if (parsed.family && parsed.effort && parsed.family.entries[parsed.effort]) {
    return parsed.family.entries[parsed.effort].label;
  }
  return modelId;
}

// ---------- Safe Markdown & Inline Code ----------

function renderInlineMarkdown(line) {
  let escaped = escapeHtml(line);
  escaped = escaped.replace(/`([^`]+)`/g, '<code>$1</code>');
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return escaped;
}

function renderMarkdownSafe(text) {
  if (!text) return '<span class="field-hint">暂无输出</span>';
  const raw = String(text);
  const blocks = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;

  while ((match = fenceRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) blocks.push({ type: 'text', content: raw.slice(lastIndex, match.index) });
    blocks.push({ type: 'code', content: match[2] || '' });
    lastIndex = fenceRegex.lastIndex;
  }
  if (lastIndex < raw.length) blocks.push({ type: 'text', content: raw.slice(lastIndex) });

  return blocks
    .map((block) => {
      if (block.type === 'code') return `<pre><code>${escapeHtml(block.content.trimEnd())}</code></pre>`;
      const lines = block.content.split(/\r?\n/);
      let html = '';
      let inList = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
          if (inList) { html += '</ul>'; inList = false; }
          continue;
        }
        const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
        if (hMatch) {
          if (inList) { html += '</ul>'; inList = false; }
          html += `<h${hMatch[1].length}>${renderInlineMarkdown(hMatch[2])}</h${hMatch[1].length}>`;
          continue;
        }
        const lMatch = /^[-*•]\s+(.+)$/.exec(trimmed);
        if (lMatch) {
          if (!inList) { html += '<ul>'; inList = true; }
          html += `<li>${renderInlineMarkdown(lMatch[1])}</li>`;
          continue;
        }
        if (inList) { html += '</ul>'; inList = false; }
        html += `<p>${renderInlineMarkdown(line)}</p>`;
      }
      if (inList) html += '</ul>';
      return html;
    })
    .join('');
}

// ---------- Toasts & State Sync ----------

function showToast(message, type = 'info') {
  const id = ++toastSeq;
  ui.toasts.push({ id, message, type });
  renderToastsOnly();
  setTimeout(() => {
    ui.toasts = ui.toasts.filter((t) => t.id !== id);
    renderToastsOnly();
  }, 3200);
}

function renderToastsOnly() {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  container.innerHTML = ui.toasts
    .map((t) => `<div class="toast toast-${escapeHtml(t.type)}">${escapeHtml(t.message)}</div>`)
    .join('');
}

function normalizeStatePayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const cfg = raw.config || {};
  const mergedConfig = {
    topTier: { ...DEFAULT_CONFIG.topTier, ...(cfg.topTier || {}) },
    midTier: { ...DEFAULT_CONFIG.midTier, ...(cfg.midTier || {}) },
    bottomTier: { ...DEFAULT_CONFIG.bottomTier, ...(cfg.bottomTier || {}) },
    strategies: { ...DEFAULT_CONFIG.strategies, ...(cfg.strategies || {}) },
  };
  if (!['auto', 'always', 'off'].includes(mergedConfig.strategies.taskCardMode)) {
    mergedConfig.strategies.taskCardMode = 'auto';
  }

  const workers = Array.isArray(raw.workers) ? raw.workers : [];
  const swarmView = raw.swarmView && typeof raw.swarmView === 'object'
    ? {
        goal: raw.swarmView.goal || { title: 'Hybrid Swarm 控制台', line: '' },
        threads: Array.isArray(raw.swarmView.threads) ? raw.swarmView.threads : [],
        members: Array.isArray(raw.swarmView.members) ? raw.swarmView.members : [],
        events: Array.isArray(raw.swarmView.events) ? raw.swarmView.events : [],
        midTierStandby: raw.swarmView.midTierStandby || null,
        summary: raw.swarmView.summary || {},
        usageSummary:
          raw.swarmView.usageSummary && typeof raw.swarmView.usageSummary === 'object'
            ? raw.swarmView.usageSummary
            : null,
        updatedAt: raw.swarmView.updatedAt,
      }
    : createFallbackSwarmView(mergedConfig, workers);

  const taskCards = Array.isArray(raw.taskCards) ? raw.taskCards : [];

  return {
    activeSwarmId: typeof raw.activeSwarmId === 'string' && raw.activeSwarmId ? raw.activeSwarmId : (swarmView.swarmId || 'default'),
    swarms: Array.isArray(raw.swarms) ? raw.swarms : [],
    config: mergedConfig,
    providers: Array.isArray(raw.providers) ? raw.providers : [],
    workers,
    agyModels: Array.isArray(raw.agyModels) && raw.agyModels.length > 0
      ? raw.agyModels
      : FALLBACK_AGY_MODELS,
    swarmView,
    taskCards,
    // 可选：AGY 账号限额（可能为 null / undefined，缺省不渲染）
    agyQuota:
      raw.agyQuota && typeof raw.agyQuota === 'object' ? raw.agyQuota : null,
  };
}

function extractStructuredPayload(result) {
  if (!result || typeof result !== 'object') return null;
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const textBlock = Array.isArray(result.content)
    ? result.content.find((c) => c && c.type === 'text' && typeof c.text === 'string')
    : null;
  if (textBlock) {
    try {
      const parsed = JSON.parse(textBlock.text);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // plain text
    }
  }
  return null;
}

function extractErrorText(result, fallback = '操作失败') {
  if (!result) return fallback;
  const structured = result.structuredContent;
  if (structured && typeof structured.error === 'string' && structured.error) return structured.error;
  if (structured && typeof structured.message === 'string' && structured.message) return structured.message;
  const textBlock = Array.isArray(result.content)
    ? result.content.find((c) => c && c.type === 'text' && typeof c.text === 'string')
    : null;
  if (textBlock && textBlock.text) return textBlock.text;
  return fallback;
}

function applyServerState(payload, { forceSyncDraft = false, allowViewHint = false } = {}) {
  const normalized = normalizeStatePayload(payload);
  if (!normalized) return;

  const prevSwarmId = ui.serverState?.activeSwarmId;
  hasReceivedState = true;
  ui.loading = false;
  ui.errorBanner = '';
  ui.serverState = normalized;
  ui.selectedSwarmId = normalized.activeSwarmId || ui.selectedSwarmId || 'default';

  if (prevSwarmId && prevSwarmId !== ui.selectedSwarmId) {
    ui.detail = null;
    ui.confirmDeleteSwarm = false;
    stopGraphPlayback();
    ui.graph.live = true;
    ui.graph.nodeOffsets = { hive: {}, mention: {} };
    ui.graph.hoveredKey = null;
  }

  if (allowViewHint && payload?.viewHint) {
    if (payload.viewHint.mode === 'inline_card' && payload.viewHint.cardId) {
      ui.inlineCardId = payload.viewHint.cardId;
      ui.landingMode = false;
    } else if (payload.viewHint.mode === 'home') {
      ui.inlineCardId = null;
      ui.landingMode = true;
      ui.detail = null;
    } else if (payload.viewHint.mode === 'swarm') {
      ui.inlineCardId = null;
      ui.landingMode = false;
      ui.detail = null;
      if (ui.activeTab === 'config') {
        ui.activeTab = 'overview';
      }
    }
  }

  if (forceSyncDraft || !ui.isConfigDirty) {
    ui.draftConfig = structuredClone(normalized.config);
    ui.isConfigDirty = false;
    syncCustomModelMode();
  }

  const eventsLen = normalized.swarmView.events.length;
  if (ui.graph.live) {
    ui.graph.cursor = eventsLen;
  } else if (ui.graph.cursor > eventsLen) {
    ui.graph.cursor = eventsLen;
  }

  syncPolling();
  if (!ui.graph.dragging?.moved) {
    render();
  }
}

function syncCustomModelMode() {
  const provider = getSelectedProvider();
  const model = ui.draftConfig.bottomTier.model || '';
  const list = provider && Array.isArray(provider.models) ? provider.models : [];
  ui.customModelMode = Boolean(model) && list.length > 0 && !list.includes(model);
}

function getSelectedProvider() {
  const pid = ui.draftConfig.bottomTier.providerId;
  return ui.serverState.providers.find((p) => p.id === pid) || ui.serverState.providers[0] || null;
}

function hasRunningTasks() {
  const workersRunning = ui.serverState.workers.some((w) => w.status === 'running');
  const membersRunning = (ui.serverState.swarmView?.members || []).some((m) => m.status === 'running');
  return workersRunning || membersRunning;
}

function syncPolling() {
  const shouldPoll = ui.connected && ui.autoPoll && hasRunningTasks();
  if (shouldPoll && !ui.pollTimer) {
    ui.pollTimer = setInterval(() => {
      if (!ui.pollInFlight && ui.autoPoll && hasRunningTasks()) {
        refreshState({ silent: true });
      }
    }, 2500);
  } else if (!shouldPoll && ui.pollTimer) {
    clearInterval(ui.pollTimer);
    ui.pollTimer = null;
  }
}

setInterval(() => {
  if (!hasRunningTasks()) return;
  const nodes = document.querySelectorAll('[data-live-elapsed]');
  for (const el of nodes) {
    const workerId = el.getAttribute('data-live-elapsed');
    if (!workerId) continue;
    const worker = ui.serverState.workers.find((w) => w.id === workerId);
    if (worker && worker.status === 'running') {
      el.textContent = formatDuration(computeElapsedMs(worker));
    }
  }
}, 1000);

// ---------- Graph Playback Loop ----------

function stopGraphPlayback() {
  if (ui.graph.playTimer) {
    clearInterval(ui.graph.playTimer);
    ui.graph.playTimer = null;
  }
  ui.graph.playing = false;
}

function startGraphPlayback() {
  const total = (ui.serverState.swarmView?.events || []).length;
  if (total === 0) return;
  stopGraphPlayback();
  if (ui.graph.live || ui.graph.cursor >= total) {
    ui.graph.cursor = 0;
  }
  ui.graph.live = false;
  ui.graph.playing = true;
  const baseMs = ui.graph.uniformPace ? 850 : 600;
  const intervalMs = Math.max(220, Math.round(baseMs / (ui.graph.speed || 1)));
  ui.graph.playTimer = setInterval(() => {
    const len = (ui.serverState.swarmView?.events || []).length;
    if (ui.graph.cursor < len) {
      ui.graph.cursor += 1;
      if (ui.graph.cursor >= len) {
        stopGraphPlayback();
        ui.graph.live = true;
      }
      render();
    } else {
      stopGraphPlayback();
      ui.graph.live = true;
      render();
    }
  }, intervalMs);
  render();
}

// ---------- MCP App Lifecycle (Register handlers BEFORE connect) ----------

const app = new App({ name: 'Hybrid Swarm 控制台', version: '0.4.1' }, {});

app.ontoolinput = () => {
  if (!hasReceivedState) {
    ui.loading = true;
    render();
  }
};

app.ontoolresult = (result) => {
  if (result?.isError) {
    ui.loading = false;
    ui.errorBanner = extractErrorText(result, '加载控制台状态失败');
    render();
    return;
  }
  const payload = extractStructuredPayload(result);
  if (payload && (payload.config || payload.providers || payload.workers || payload.swarmView || payload.taskCards)) {
    applyServerState(payload, { allowViewHint: true });
  }
};

app.ontoolcancelled = () => {
  ui.loading = false;
  render();
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function callTool(name, args = {}) {
  const result = await app.callServerTool({ name, arguments: args });
  if (result?.isError) {
    throw new Error(extractErrorText(result, `调用 ${name} 失败`));
  }
  return result;
}

async function refreshState({ silent = false } = {}) {
  if (ui.pollInFlight) return;
  ui.pollInFlight = true;
  if (!silent) {
    ui.refreshing = true;
    render();
  }
  try {
    const args = ui.selectedSwarmId ? { swarmId: ui.selectedSwarmId } : {};
    const result = await callTool('app_get_state', args);
    const payload = extractStructuredPayload(result);
    if (payload) applyServerState(payload);
  } catch (err) {
    if (!silent) showToast(err.message || '刷新状态失败', 'error');
  } finally {
    ui.pollInFlight = false;
    ui.refreshing = false;
    syncPolling();
    if (!silent) render();
  }
}

// ---------- Server Tool Actions ----------

async function saveConfig() {
  ui.savingConfig = true;
  render();
  try {
    const payload = {
      topTier: {
        model: ui.draftConfig.topTier.model,
        label: findAgyModelLabel(ui.draftConfig.topTier.model),
      },
      midTier: {
        enabledMode: ui.draftConfig.midTier.enabledMode,
        backend: ui.draftConfig.midTier.backend === 'relay' ? 'relay' : 'agy',
        model: ui.draftConfig.midTier.model,
        label: ui.draftConfig.midTier.backend === 'relay'
          ? findAgyModelLabel(ui.draftConfig.midTier.model)
          : (ui.draftConfig.midTier.label || ui.draftConfig.midTier.model),
        providerId: ui.draftConfig.midTier.providerId || ui.draftConfig.bottomTier.providerId,
        relayModel: (ui.draftConfig.midTier.relayModel || '').trim(),
        reasoningEffort: ui.draftConfig.midTier.reasoningEffort || 'high',
      },
      bottomTier: {
        providerId: ui.draftConfig.bottomTier.providerId,
        model: (ui.draftConfig.bottomTier.model || '').trim(),
        reasoningEffort: ui.draftConfig.bottomTier.reasoningEffort,
        defaultMode: ui.draftConfig.bottomTier.defaultMode,
        maxConcurrency: clampInt(ui.draftConfig.bottomTier.maxConcurrency, 1, 16, 4),
        maxSteps: clampInt(ui.draftConfig.bottomTier.maxSteps, 1, 100, 20),
      },
      strategies: {
        phase1CoordMapOnly: Boolean(ui.draftConfig.strategies.phase1CoordMapOnly),
        autoWorktreeOnWrite: Boolean(ui.draftConfig.strategies.autoWorktreeOnWrite),
        skipMidTierForSmallTasks: Boolean(ui.draftConfig.strategies.skipMidTierForSmallTasks),
        taskCardMode: ui.draftConfig.strategies.taskCardMode || 'auto',
      },
    };

    const result = await callTool('app_save_config', payload);
    const data = extractStructuredPayload(result);
    if (data && data.config) {
      applyServerState(data, { forceSyncDraft: true });
    } else {
      ui.isConfigDirty = false;
      await refreshState({ silent: true });
    }
    showToast('梯队与策略配置已保存', 'success');
  } catch (err) {
    showToast(`保存失败：${err.message}`, 'error');
  } finally {
    ui.savingConfig = false;
    render();
  }
}

async function submitProviderForm() {
  const f = ui.providerForm;
  const id = f.id.trim();
  const displayName = f.displayName.trim();
  const baseURL = f.baseURL.trim();

  if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) {
    showToast('中转站 ID 仅支持字母、数字、点、下划线和短横线', 'error');
    return;
  }
  if (!displayName) {
    showToast('请填写显示名称', 'error');
    return;
  }
  if (!baseURL || !/^https?:\/\//i.test(baseURL)) {
    showToast('Base URL 必须以 http:// 或 https:// 开头', 'error');
    return;
  }

  const models = parseModelsText(f.modelsText);
  const defaultModel = f.defaultModel.trim() || models[0] || '';
  if (defaultModel && !models.includes(defaultModel)) {
    models.unshift(defaultModel);
  }

  const defaultMaxTokens = id === 'd1' ? 64000 : 16384;
  const args = {
    id,
    displayName,
    baseURL,
    models,
    defaultModel,
    apiKeyEnv: f.apiKeyEnv.trim(),
    supportsReasoning: Boolean(f.supportsReasoning),
    contextWindow: clampInt(f.contextWindow, 4096, 4000000, 800000),
    maxTokens: clampInt(f.maxTokens, 256, 256000, defaultMaxTokens),
    supportsVision: Boolean(f.supportsVision),
    maxRequestImages: clampInt(f.maxRequestImages, 1, 64, 16),
  };

  if (f.apiKey.trim()) {
    args.apiKey = f.apiKey.trim();
  } else if (f.clearApiKey) {
    args.clearApiKey = true;
  }

  ui.providerFormBusy = true;
  render();
  try {
    const result = await callTool('app_upsert_provider', args);
    const data = extractStructuredPayload(result);
    ui.providerFormOpen = false;
    ui.providerForm = createEmptyProviderForm();
    ui.showApiKeyText = false;
    resetProviderModelPickerState();
    if (data && data.providers) {
      applyServerState(data);
    } else {
      await refreshState({ silent: true });
    }
    showToast(`中转站「${displayName}」已保存`, 'success');
  } catch (err) {
    showToast(`保存中转站失败：${err.message}`, 'error');
  } finally {
    ui.providerFormBusy = false;
    render();
  }
}

async function fetchProviderModels() {
  const f = ui.providerForm;
  const baseURL = (f.baseURL || '').trim();
  if (!baseURL) {
    showToast('请先填写 Base URL', 'error');
    return;
  }
  if (!/^https?:\/\//i.test(baseURL)) {
    showToast('Base URL 必须以 http:// 或 https:// 开头', 'error');
    return;
  }

  const args = { baseURL };
  if (f.apiKey.trim()) args.apiKey = f.apiKey.trim();
  if (f.apiKeyEnv.trim()) args.apiKeyEnv = f.apiKeyEnv.trim();
  if (ui.providerFormMode === 'edit' && f.id.trim() && !f.clearApiKey) {
    args.providerId = f.id.trim();
  }

  ui.fetchingModels = true;
  ui.fetchedModelsError = '';
  render();

  try {
    const result = await app.callServerTool({ name: 'app_fetch_models', arguments: args });
    const data = extractStructuredPayload(result);
    if (result?.isError || !data || data.ok === false) {
      const errMsg = data?.error || extractErrorText(result, '获取模型列表失败');
      ui.fetchedModelsError = errMsg;
      showToast(`获取模型失败：${errMsg}`, 'error');
      return;
    }

    const models = Array.isArray(data.models)
      ? [...new Set(data.models.map((m) => String(m || '').trim()).filter(Boolean))]
      : [];

    ui.fetchedModels = models;
    ui.fetchedModelsMeta = {
      count: typeof data.count === 'number' ? data.count : models.length,
      latencyMs: typeof data.latencyMs === 'number' ? data.latencyMs : null,
      statusCode: data.statusCode ?? null,
      endpointUsed: data.endpointUsed || '',
    };
    ui.fetchedModelsError = '';
    ui.modelSearchQuery = '';
    ui.modelPickerOpen = models.length > 0;

    if (models.length === 0) {
      showToast('接口连通正常，但未返回可用模型，请手动输入', 'info');
    } else {
      const latencyText = typeof ui.fetchedModelsMeta.latencyMs === 'number'
        ? ` (${ui.fetchedModelsMeta.latencyMs}ms)`
        : '';
      showToast(`已获取 ${models.length} 个模型${latencyText}`, 'success');
    }
  } catch (err) {
    const errMsg = err?.message || '获取模型列表失败';
    ui.fetchedModelsError = errMsg;
    showToast(`获取模型失败：${errMsg}`, 'error');
  } finally {
    ui.fetchingModels = false;
    render();
  }
}

function togglePickedModel(modelId) {
  if (!modelId) return;
  const current = parseModelsText(ui.providerForm.modelsText);
  const exists = current.includes(modelId);
  const next = exists ? current.filter((m) => m !== modelId) : [...current, modelId];
  ui.providerForm.modelsText = next.join(', ');
  const currentDefault = (ui.providerForm.defaultModel || '').trim();
  if (!exists && !currentDefault) ui.providerForm.defaultModel = modelId;
  else if (exists && currentDefault === modelId) ui.providerForm.defaultModel = next[0] || '';
  render();
}

function selectAllFilteredModels() {
  const query = (ui.modelSearchQuery || '').trim().toLowerCase();
  const filtered = query
    ? ui.fetchedModels.filter((m) => m.toLowerCase().includes(query))
    : ui.fetchedModels;
  if (filtered.length === 0) return;
  const merged = [...new Set([...parseModelsText(ui.providerForm.modelsText), ...filtered])];
  ui.providerForm.modelsText = merged.join(', ');
  if (!(ui.providerForm.defaultModel || '').trim() && merged.length > 0) {
    ui.providerForm.defaultModel = merged[0];
  }
  render();
}

function clearPickedModels() {
  ui.providerForm.modelsText = '';
  render();
}

function renderModelPickerItemsHtml() {
  const query = (ui.modelSearchQuery || '').trim().toLowerCase();
  const selectedSet = new Set(parseModelsText(ui.providerForm.modelsText));
  const filtered = query
    ? ui.fetchedModels.filter((m) => m.toLowerCase().includes(query))
    : ui.fetchedModels;

  if (filtered.length === 0) {
    return '<div class="model-picker-empty">没有匹配的模型，可尝试更换关键词或直接在上方文本框手动输入</div>';
  }
  return filtered.map((m) => {
    const isChecked = selectedSet.has(m);
    return `
      <label class="model-picker-item ${isChecked ? 'selected' : ''}">
        <input type="checkbox" data-action="toggle-picked-model" data-model-id="${escapeHtml(m)}" ${isChecked ? 'checked' : ''} />
        <span class="model-picker-name" title="${escapeHtml(m)}">${escapeHtml(m)}</span>
      </label>
    `;
  }).join('');
}

function updateModelPickerListInDom() {
  const listEl = document.getElementById('pform-model-picker-list');
  if (listEl) listEl.innerHTML = renderModelPickerItemsHtml();
}

async function deleteProvider(providerId) {
  try {
    const result = await callTool('app_delete_provider', { providerId });
    const data = extractStructuredPayload(result);
    ui.confirmDeleteProviderId = null;
    delete ui.testResults[providerId];
    if (data && data.providers) applyServerState(data);
    else await refreshState({ silent: true });
    showToast(`已删除中转站 ${providerId}`, 'success');
  } catch (err) {
    showToast(`删除失败：${err.message}`, 'error');
  }
}

async function testProvider(providerId) {
  ui.testingProviderIds.add(providerId);
  render();
  try {
    const pingChat = Boolean(ui.testPingChat[providerId]);
    const result = await callTool('app_test_provider', { providerId, pingChat });
    const data = extractStructuredPayload(result) || { ok: true, message: '连通测试完成' };
    ui.testResults[providerId] = data;
    if (data.ok) showToast(`${providerId} 连通正常 (${data.latencyMs ?? '-'}ms)`, 'success');
    else showToast(`${providerId} 连通异常：${data.error || data.message || '请检查配置'}`, 'error');
  } catch (err) {
    ui.testResults[providerId] = { ok: false, error: err.message || '测试请求失败' };
    showToast(`连通测试失败：${err.message}`, 'error');
  } finally {
    ui.testingProviderIds.delete(providerId);
    render();
  }
}

async function stopWorker(workerId) {
  ui.stoppingWorkerIds.add(workerId);
  render();
  try {
    const result = await callTool('app_stop_worker', { workerId });
    const data = extractStructuredPayload(result);
    if (data && data.workers) applyServerState(data);
    else await refreshState({ silent: true });
    showToast('已发送中止指令', 'info');
  } catch (err) {
    showToast(`中止失败：${err.message}`, 'error');
  } finally {
    ui.stoppingWorkerIds.delete(workerId);
    render();
  }
}

async function clearFinishedWorkers() {
  ui.clearingWorkers = true;
  render();
  try {
    const args = ui.selectedSwarmId ? { swarmId: ui.selectedSwarmId } : {};
    const result = await callTool('app_clear_finished_workers', args);
    const data = extractStructuredPayload(result);
    if (data && data.workers) applyServerState(data);
    else await refreshState({ silent: true });
    showToast('已清空当前蜂群已结束任务', 'success');
  } catch (err) {
    showToast(`清空失败：${err.message}`, 'error');
  } finally {
    ui.clearingWorkers = false;
    render();
  }
}

async function resetTopology() {
  try {
    const args = ui.selectedSwarmId ? { swarmId: ui.selectedSwarmId } : {};
    const result = await callTool('app_reset_topology', args);
    const data = extractStructuredPayload(result);
    stopGraphPlayback();
    ui.graph.live = true;
    ui.graph.cursor = 0;
    ui.graph.nodeOffsets = { hive: {}, mention: {} };
    ui.graph.hoveredKey = null;
    if (data) applyServerState(data);
    else await refreshState({ silent: true });
    showToast('已重置当前蜂群拓扑视图', 'success');
  } catch (err) {
    showToast(`重置拓扑失败：${err.message}`, 'error');
  }
}

async function switchSwarm(swarmId) {
  if (!swarmId || ui.switchingSwarm) return;
  ui.switchingSwarm = true;
  ui.confirmDeleteSwarm = false;
  render();
  try {
    const result = await callTool('app_switch_swarm', { swarmId });
    const data = extractStructuredPayload(result);
    ui.swarmMenuOpen = false;
    ui.landingMode = false;
    ui.detail = null;
    if (ui.activeTab === 'config') ui.activeTab = 'overview';
    if (data) applyServerState(data);
    else await refreshState({ silent: true });
  } catch (err) {
    showToast(`切换蜂群失败：${err.message}`, 'error');
  } finally {
    ui.switchingSwarm = false;
    render();
  }
}

async function createNewSwarm() {
  if (ui.switchingSwarm) return;
  ui.switchingSwarm = true;
  ui.confirmDeleteSwarm = false;
  render();
  try {
    const result = await callTool('app_create_swarm', {});
    const data = extractStructuredPayload(result);
    ui.landingMode = false;
    ui.activeTab = 'overview';
    ui.detail = null;
    ui.launchOpen = true;
    if (data) applyServerState(data);
    else await refreshState({ silent: true });
    showToast('已新建独立空白蜂群，可直接填写任务发起', 'success');
  } catch (err) {
    showToast(`新建蜂群失败：${err.message}`, 'error');
  } finally {
    ui.switchingSwarm = false;
    render();
  }
}

async function deleteSwarmById(targetId) {
  if (!targetId || ui.switchingSwarm) return;
  ui.switchingSwarm = true;
  ui.confirmDeleteSwarm = false;
  render();
  try {
    const result = await callTool('app_delete_swarm', { swarmId: targetId });
    const data = extractStructuredPayload(result);
    if (data) applyServerState(data);
    else await refreshState({ silent: true });
    showToast('已删除该蜂群', 'success');
  } catch (err) {
    showToast(`删除蜂群失败：${err.message}`, 'error');
  } finally {
    ui.switchingSwarm = false;
    render();
  }
}

async function deleteCurrentSwarm() {
  const targetId = ui.selectedSwarmId || ui.serverState.activeSwarmId;
  return deleteSwarmById(targetId);
}

function startRenameSwarm(targetId, currentTitle) {
  if (!targetId || ui.switchingSwarm) return;
  ui.confirmDeleteSwarm = false;
  ui.renamingSwarmId = targetId;
  ui.renameTitleDraft = String(currentTitle || '').trim();
  render();
  setTimeout(() => {
    const input = document.getElementById('swarm-rename-input');
    if (input) {
      input.focus();
      input.select();
    }
  }, 0);
}

function cancelRenameSwarm() {
  ui.renamingSwarmId = null;
  ui.renameTitleDraft = '';
  render();
}

async function submitRenameSwarm() {
  const targetId = ui.renamingSwarmId;
  const nextTitle = (ui.renameTitleDraft || '').trim();
  if (!targetId) return;
  if (!nextTitle) {
    showToast('蜂群名称不能为空', 'error');
    return;
  }
  ui.switchingSwarm = true;
  render();
  try {
    const result = await callTool('app_rename_swarm', { swarmId: targetId, title: nextTitle });
    const data = extractStructuredPayload(result);
    ui.renamingSwarmId = null;
    ui.renameTitleDraft = '';
    if (data) applyServerState(data);
    else await refreshState({ silent: true });
    showToast(`已重命名为「${nextTitle}」`, 'success');
  } catch (err) {
    showToast(`重命名失败：${err.message}`, 'error');
  } finally {
    ui.switchingSwarm = false;
    render();
  }
}

async function submitTaskCard(cardId, { useRecommended = false } = {}) {
  const card = (ui.serverState.taskCards || []).find((c) => c.id === cardId);
  if (!card) return;
  const draft = ensureCardDraft(card, ui.cardDrafts);

  ui.submittingCardId = cardId;
  render();
  try {
    const args = {
      cardId,
      customNote: (draft.customNote || '').trim(),
      useRecommended: Boolean(useRecommended),
    };
    if (!useRecommended) {
      args.answers = draft.answers;
    }

    const result = await callTool('app_submit_task_card', args);
    const data = extractStructuredPayload(result);
    delete ui.cardDrafts[cardId];
    if (data) applyServerState(data);
    else await refreshState({ silent: true });

    const replyText = data?.replyText || data?.card?.replyText || '';
    if (replyText && ui.hostCapabilities?.message) {
      try {
        const msgRes = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: replyText }],
        });
        if (msgRes?.isError) {
          showToast('已保存方案，但宿主拒绝自动发送消息，请复制摘要发送', 'info');
        } else {
          showToast('已确认方案并通知对话继续执行', 'success');
        }
      } catch (sendErr) {
        showToast(`方案已保存，自动回传失败：${sendErr.message}`, 'info');
      }
    } else {
      showToast('已保存确认方案', 'success');
    }
  } catch (err) {
    showToast(`提交失败：${err.message}`, 'error');
  } finally {
    ui.submittingCardId = null;
    render();
  }
}

async function dismissTaskCard(cardId) {
  ui.submittingCardId = cardId;
  render();
  try {
    const result = await callTool('app_dismiss_task_card', { cardId });
    const data = extractStructuredPayload(result);
    delete ui.cardDrafts[cardId];
    if (data) applyServerState(data);
    else await refreshState({ silent: true });
    showToast('已忽略该任务确认卡', 'info');
  } catch (err) {
    showToast(`操作失败：${err.message}`, 'error');
  } finally {
    ui.submittingCardId = null;
    render();
  }
}

async function copyTextFallback(text) {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // ignore and fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

async function sendHybridSwarmLaunch() {
  const task = ui.launchTask.trim();
  ui.launchBusy = true;
  render();
  try {
    // 若在引导首页直接发起新蜂群，先在服务端创建全新独立 swarmId，避免覆写当前会话旧蜂群
    let targetSwarmId = ui.selectedSwarmId || ui.serverState.activeSwarmId || '';
    if (ui.landingMode || !targetSwarmId || targetSwarmId === 'default') {
      try {
        const titleHint = task ? task.slice(0, 24) : '新蜂群';
        const created = await callTool('app_create_swarm', { title: titleHint });
        const data = extractStructuredPayload(created);
        if (data) {
          applyServerState(data);
          targetSwarmId = data.activeSwarmId || ui.selectedSwarmId || targetSwarmId;
        }
        ui.landingMode = false;
        ui.activeTab = 'overview';
        ui.detail = null;
      } catch {
        // 创建失败时继续走指令发送
      }
    }

    const swarmTag = targetSwarmId && targetSwarmId !== 'default' ? `[swarmId=${targetSwarmId}] ` : '';
    const promptText = task
      ? `/hybrid-swarm ${swarmTag}${task}`
      : `/hybrid-swarm ${swarmTag}请读取当前三层配置并启动三层混合蜂群协作。`;

    if (ui.hostCapabilities?.message) {
      const res = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: promptText }],
      });
      if (!res?.isError) {
        ui.launchOpen = false;
        ui.launchTask = '';
        showToast(`已发起 /hybrid-swarm 并绑定蜂群 ${targetSwarmId || ''}`.trim(), 'success');
        return;
      }
    }

    // 独立侧边栏面板未绑定聊天框或宿主拒绝直接发消息时，降级复制到剪贴板
    const copied = await copyTextFallback(promptText);
    if (copied) {
      ui.launchOpen = false;
      ui.launchTask = '';
      showToast('当前面板未直连对话，已复制含蜂群 ID 的启动指令，粘贴到任意对话发送即可', 'info');
    } else {
      showToast(`请手动发送：${promptText}`, 'error');
    }
  } catch (err) {
    showToast(`发送失败：${err.message}`, 'error');
  } finally {
    ui.launchBusy = false;
    render();
  }
}

async function sendRework(targetId, mode = 'message') {
  const tid = typeof targetId === 'string' ? targetId : String(targetId?.id || '');
  if (!tid) return;
  const directWorker = ui.serverState.workers.find((w) => w.id === tid) || null;
  const member = findMemberByIdOrName(tid);
  const worker = directWorker || (member ? findWorkerForMember(member) : null);

  const note = (ui.reworkPromptMap[tid] || '').trim();
  let promptText;
  if (worker) {
    const instruction = note || '请基于上次输出继续检查并完善实现。';
    promptText = [
      `请针对底层工人「${worker.name}」进行续聊返工：`,
      `- sessionId: ${worker.sessionId || '(无)'}`,
      `- 工作目录: ${worker.workdir || '(默认)'}`,
      `- 中转站/模型: ${worker.providerId || ''}/${worker.model || ''} (reasoning: ${worker.reasoningEffort || 'high'})`,
      `- 返工要求: ${instruction}`,
      '请直接调用 `start_relay_worker` 并传入上述 `sessionId` 延续上下文执行。',
    ].join('\n');
  } else {
    const displayName = formatActorDisplayName(member?.name || member?.id || tid);
    const roleDesc = member?.role || member?.duty || member?.title || member?.roleLabel || '';
    const instruction = note || '请跟进当前进度、核查并完善相关实现。';
    promptText = [
      `请针对成员 @${displayName}${roleDesc ? `（${roleDesc}）` : ''} 进行跟进/返工：`,
      `- 成员 ID: ${member?.id || tid}`,
      `- 模型: ${member?.model || '(默认)'}`,
      `- 跟进/返工要求: ${instruction}`,
    ].join('\n');
  }

  ui.reworkBusy = true;
  render();
  try {
    if (mode === 'context' && ui.hostCapabilities?.updateModelContext) {
      await app.updateModelContext({ content: [{ type: 'text', text: promptText }] });
      ui.reworkTargetId = null;
      ui.reworkWorkerId = null;
      showToast('已将返工上下文附加到下一条对话消息', 'success');
    } else if (ui.hostCapabilities?.message) {
      const res = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: promptText }],
      });
      if (res?.isError) showToast('宿主拒绝发送消息', 'error');
      else {
        ui.reworkTargetId = null;
        ui.reworkWorkerId = null;
        delete ui.reworkPromptMap[tid];
        showToast('已发送续聊返工指令到对话', 'success');
      }
    }
  } catch (err) {
    showToast(`发送返工失败：${err.message}`, 'error');
  } finally {
    ui.reworkBusy = false;
    render();
  }
}

function copyText(text, label = '内容') {
  if (!text) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => showToast(`已复制 ${label}`, 'info'))
      .catch(() => fallbackCopy(text, label));
  } else {
    fallbackCopy(text, label);
  }
}

function fallbackCopy(text, label) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(`已复制 ${label}`, 'info');
  } catch {
    showToast('当前环境不支持剪贴板复制', 'error');
  }
}

// ---------- Lookup Helpers ----------

function findMemberByIdOrName(idOrName) {
  const members = ui.serverState.swarmView?.members || [];
  return members.find((m) => m.id === idOrName || m.name === idOrName) || null;
}

function findWorkerForMember(member, preferredWorkerId = null) {
  if (!member) return null;
  const workers = ui.serverState.workers || [];
  if (preferredWorkerId) {
    const byRun = workers.find((w) => w.id === preferredWorkerId);
    if (byRun) return byRun;
  }
  if (member.workerId) {
    const exact = workers.find((w) => w.id === member.workerId);
    if (exact) return exact;
  }
  return workers.find((w) => w.id === member.id || w.name === member.name) || null;
}

function renderSelectChevron() {
  return `<span class="select-chevron" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 8 10 12 14 8"></polyline></svg></span>`;
}

function renderSearchIcon() {
  return `<span class="search-icon" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="9" r="6"></circle><line x1="13.5" y1="13.5" x2="17" y2="17"></line></svg></span>`;
}

function renderRefreshIcon() {
  return `<svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.5 10a6.5 6.5 0 1 1-1.6-4.25"></path><polyline points="16.5 3.5 16.5 7 13 7"></polyline></svg>`;
}

function renderDiffBadge(difficulty, tier) {
  const key = difficulty || (tier === 'top' ? 'L1' : tier === 'mid' ? 'L2' : 'L3');
  const meta = DIFF_META[key] || DIFF_META.L3;
  return `<span class="diff-badge ${meta.cls}">${meta.label}</span>`;
}

// ---------- Header & 5-Tab Nav ----------

function renderHeaderAndTabs() {
  const swarm = ui.serverState.swarmView;
  const swarms = Array.isArray(ui.serverState.swarms) ? ui.serverState.swarms : [];
  const activeId = ui.selectedSwarmId || ui.serverState.activeSwarmId || 'default';
  const current = swarms.find((s) => s.id === activeId) || swarms[0];
  const canDelete = swarms.length > 1 && current && (current.runningWorkers || 0) === 0;
  const fallbackTitle = swarm?.goal?.title || 'Hybrid Swarm 控制台';
  const eventsCount = (swarm?.events || []).length;
  const membersCount = (swarm?.members || []).length;
  const hasPendingCard = (ui.serverState.taskCards || []).some((c) => c.status === 'pending');
  const canMessage = Boolean(ui.hostCapabilities?.message);

  const currentSwarmEntry = swarms.find((s) => s.id === activeId);
  const currentSwarmTitle = currentSwarmEntry?.title || fallbackTitle;
  const isRenamingHeader = Boolean(ui.renamingSwarmId && ui.renamingSwarmId === activeId);

  return `
    <header class="sw-header">
      <div class="sw-topbar">
        <div class="sw-topbar-left">
          <button
            type="button"
            class="icon-btn sw-home-btn"
            data-action="go-home"
            title="返回蜂群引导首页"
            aria-label="返回蜂群引导首页"
          >
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 9.5L10 3.5L17 9.5"></path>
              <path d="M5.5 8.5V16.5H14.5V8.5"></path>
            </svg>
          </button>
          ${isRenamingHeader ? `
            <div class="sw-rename-row">
              <input
                id="swarm-rename-input"
                type="text"
                class="sw-rename-input"
                data-bind="swarm-rename"
                maxlength="80"
                value="${escapeHtml(ui.renameTitleDraft)}"
                placeholder="输入新的蜂群名称…"
                ${ui.switchingSwarm ? 'disabled' : ''}
              />
              <button type="button" class="btn btn-xs btn-primary" data-action="save-rename-swarm" ${ui.switchingSwarm ? 'disabled' : ''}>保存</button>
              <button type="button" class="btn btn-xs btn-ghost" data-action="cancel-rename-swarm" ${ui.switchingSwarm ? 'disabled' : ''}>取消</button>
            </div>
          ` : `
            <div class="sw-swarm-picker">
              <button
                type="button"
                class="sw-swarm-trigger ${ui.swarmMenuOpen ? 'is-open' : ''}"
                data-action="toggle-swarm-menu"
                ${ui.switchingSwarm ? 'disabled' : ''}
                aria-haspopup="listbox"
                aria-expanded="${ui.swarmMenuOpen ? 'true' : 'false'}"
                aria-label="切换当前蜂群"
                title="切换历史蜂群"
              >
                <span class="sw-swarm-trigger-text">${escapeHtml(currentSwarmTitle || fallbackTitle)}</span>
                <span class="sw-swarm-trigger-arrow" aria-hidden="true">
                  <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 8 10 12 14 8"></polyline></svg>
                </span>
              </button>
              ${ui.swarmMenuOpen ? `
                <div class="sw-swarm-menu" role="listbox" aria-label="历史蜂群列表">
                  ${(swarms.length > 0 ? swarms : [{ id: activeId, title: fallbackTitle, runningWorkers: 0, totalWorkers: 0 }]).map((s) => {
                    const isSelected = s.id === activeId;
                    const isRunning = (s.runningWorkers || 0) > 0;
                    const stat = isRunning
                      ? `运行中 ${s.runningWorkers}/${s.totalWorkers}`
                      : s.totalWorkers > 0
                        ? `${s.totalWorkers} 位成员`
                        : '待命';
                    return `
                      <button
                        type="button"
                        role="option"
                        aria-selected="${isSelected ? 'true' : 'false'}"
                        class="sw-swarm-option ${isSelected ? 'is-selected' : ''}"
                        data-action="select-swarm-option"
                        data-swarm-id="${escapeHtml(s.id)}"
                      >
                        <span class="sw-swarm-option-main">
                          <span class="${isRunning ? 'pulse-dot' : 'sw-swarm-dot'}"></span>
                          <span class="sw-swarm-option-title">${escapeHtml(s.title)}</span>
                        </span>
                        <span class="sw-swarm-option-meta">
                          <span>${escapeHtml(stat)}</span>
                          ${isSelected ? '<span class="sw-swarm-check" aria-hidden="true">✓</span>' : ''}
                        </span>
                      </button>
                    `;
                  }).join('')}
                </div>
              ` : ''}
            </div>
          `}
        </div>
        <div class="sw-topbar-actions">
          <div class="sw-swarm-ops">
            <button
              type="button"
              class="btn btn-xs btn-ghost"
              data-action="ask-rename-swarm"
              data-swarm-id="${escapeHtml(activeId)}"
              data-swarm-title="${escapeHtml(currentSwarmTitle)}"
              ${ui.switchingSwarm || isRenamingHeader ? 'disabled' : ''}
              title="修改当前蜂群名称"
            >重命名</button>
            <button
              type="button"
              class="btn btn-xs btn-ghost"
              data-action="create-swarm"
              ${ui.switchingSwarm ? 'disabled' : ''}
              title="创建一个全新的空白独立蜂群"
            >+ 新建</button>
            ${canDelete ? (
              ui.confirmDeleteSwarm
                ? `<button type="button" class="btn btn-xs btn-danger" data-action="confirm-delete-swarm" ${ui.switchingSwarm ? 'disabled' : ''}>确认删除</button>
                   <button type="button" class="btn btn-xs btn-ghost" data-action="cancel-delete-swarm">取消</button>`
                : `<button type="button" class="btn btn-xs btn-ghost sw-delete-btn" data-action="ask-delete-swarm" title="删除当前蜂群">删除</button>`
            ) : ''}
          </div>
          <div class="sw-topbar-right">
            <button
              type="button"
              class="live-pill ${ui.autoPoll ? 'is-live' : ''}"
              data-action="toggle-live-poll"
              title="${ui.autoPoll ? '实时自动刷新已开启（运行中每 2.5 秒同步一次），点击暂停' : '实时自动刷新已暂停，点击开启'}"
            >
              <span class="live-dot"></span>${ui.autoPoll ? '实时' : '暂停'}
            </button>
            <button
              type="button"
              class="icon-btn"
              data-action="refresh"
              title="立即手动刷新一次状态"
              ${ui.refreshing ? 'disabled' : ''}
            >${renderRefreshIcon()}</button>
            <button type="button" class="btn btn-sm" data-action="toggle-launch" title="${canMessage ? '在当前对话中发起 /hybrid-swarm 并绑定本蜂群' : '生成绑定本蜂群 ID 的 /hybrid-swarm 启动指令'}">
              发起任务
            </button>
          </div>
        </div>
      </div>

      ${ui.launchOpen ? renderLaunchDrawer(canMessage, activeId) : ''}

      <nav class="sw-tabs" role="tablist" aria-label="控制台分页">
        <button type="button" role="tab" aria-selected="${ui.activeTab === 'overview' && !ui.detail}" class="sw-tab ${ui.activeTab === 'overview' && !ui.detail ? 'active' : ''}" data-action="switch-tab" data-tab="overview">
          概览${hasPendingCard ? '<span class="sw-tab-dot is-blue" title="有待确认任务卡"></span>' : ''}
        </button>
        <button type="button" role="tab" aria-selected="${ui.activeTab === 'feed' && !ui.detail}" class="sw-tab ${ui.activeTab === 'feed' && !ui.detail ? 'active' : ''}" data-action="switch-tab" data-tab="feed">
          动态 <span class="sw-tab-num">${eventsCount}</span>
        </button>
        <button type="button" role="tab" aria-selected="${ui.activeTab === 'members' && !ui.detail}" class="sw-tab ${ui.activeTab === 'members' && !ui.detail ? 'active' : ''}" data-action="switch-tab" data-tab="members">
          成员 <span class="sw-tab-num">${membersCount}</span>
        </button>
        <button type="button" role="tab" aria-selected="${ui.activeTab === 'graph' && !ui.detail}" class="sw-tab ${ui.activeTab === 'graph' && !ui.detail ? 'active' : ''}" data-action="switch-tab" data-tab="graph">
          关系图
        </button>
        <button type="button" role="tab" aria-selected="${ui.activeTab === 'config' && !ui.detail}" class="sw-tab ${ui.activeTab === 'config' && !ui.detail ? 'active' : ''}" data-action="switch-tab" data-tab="config">
          配置${ui.isConfigDirty ? '<span class="sw-tab-dot is-amber" title="有未保存的配置"></span>' : ''}
        </button>
      </nav>
    </header>
  `;
}

function renderLaunchDrawer(canMessage = true, activeId = '') {
  return `
    <section class="launch-drawer" style="margin-bottom:8px;">
      <div class="launch-drawer-header">
        <span>${canMessage ? '向当前对话发起 /hybrid-swarm' : '生成绑定本蜂群的启动指令'} ${activeId && activeId !== 'default' ? `<code class="mono" style="font-size:11px;opacity:.75;">${escapeHtml(activeId)}</code>` : ''}</span>
        <button type="button" class="btn btn-ghost btn-xs" data-action="close-launch">关闭</button>
      </div>
      <textarea
        id="launch-task-input"
        class="textarea"
        rows="2"
        data-bind="launch-task"
        placeholder="输入要交由三层混合蜂群执行的任务（将自动绑定当前蜂群 ID）…"
      >${escapeHtml(ui.launchTask)}</textarea>
      <div class="launch-drawer-actions">
        <button type="button" class="btn btn-sm" data-action="close-launch">取消</button>
        <button type="button" class="btn btn-primary btn-sm" data-action="send-launch" ${ui.launchBusy ? 'disabled' : ''}>
          ${ui.launchBusy ? '处理中…' : (canMessage ? '发送 /hybrid-swarm' : '复制绑定指令')}
        </button>
      </div>
    </section>
  `;
}

// ---------- Tab 1: Overview (概览) ----------

function renderOverviewTab() {
  const swarm = ui.serverState.swarmView;
  const members = swarm.members || [];
  const threads = swarm.threads || [];
  const pendingCards = (ui.serverState.taskCards || []).filter((c) => c.status === 'pending');

  const coordinator = members.find((m) => m.id === 'coordinator' || m.tier === 'top') || {
    id: 'coordinator',
    name: 'coordinator',
    tier: 'top',
    difficulty: 'L1',
    model: ui.serverState.config.topTier.model,
    roleLabel: '顶层总控',
    status: 'idle',
    latestMessage: '等待任务指令',
  };
  const teamMembers = members.filter((m) => m.id !== coordinator.id);
  const runningMembers = teamMembers.filter((m) => m.status === 'running');
  const completedMembers = teamMembers.filter((m) => m.status === 'done');

  const totalTasks = swarm.summary?.totalTasks ?? teamMembers.length;
  const doneTasks = swarm.summary?.doneTasks ?? completedMembers.length;
  const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;

  return `
    <div class="ov-stack">
      <!-- 待确认任务卡置顶 -->
      ${pendingCards.map((card) => renderTaskCard(card, {
        cardDrafts: ui.cardDrafts,
        submittingCardId: ui.submittingCardId,
        inlineStandalone: false,
        canSendMessage: Boolean(ui.hostCapabilities?.message),
      })).join('')}

      <!-- 目标卡 -->
      <section class="sw-card">
        <div class="sw-goal-label">目标</div>
        <h2 class="sw-goal-title">${escapeHtml(swarm.goal?.title || 'Hybrid Swarm 控制台')}</h2>
        <p class="sw-goal-line">${escapeHtml(swarm.goal?.line || '由 1层 L1 调度 2层 L2，L2 按需调度 3层 L3。')}</p>
      </section>

      <!-- 三层消耗对比 + 可选 AGY 限额（无数据则完全不渲染） -->
      ${renderSwarmUsageBlock(swarm)}

      <!-- 进行中卡 -->
      ${runningMembers.length > 0 ? `
        <section class="sw-card ov-running-card">
          <div class="ov-card-head">
            <span class="ov-card-title">
              <span class="dot dot-info"></span>
              正在执行中 (${runningMembers.length})
            </span>
          </div>
          <div class="ov-task-list">
            ${runningMembers.map((m) => {
              const stepHint = m.steps
                ? `第 ${m.steps}${m.maxSteps ? `/${m.maxSteps}` : ''} 步 · ${m.latestMessage || '执行中…'}`
                : (m.latestMessage || '正在推进…');
              return `
                <div class="ov-task-row" data-action="open-member-detail" data-member-id="${escapeHtml(m.id)}" role="button" tabindex="0">
                  <div class="ov-task-left">
                    <span class="spinner" style="margin-top:2px;"></span>
                    <div class="ov-task-copy">
                      <span class="ov-task-name">${escapeHtml(m.taskSummary || m.roleLabel || m.name)}</span>
                      <span class="ov-task-sub">${escapeHtml(stepHint)}</span>
                    </div>
                  </div>
                  ${renderBeeCapsule(m, { clickable: false })}
                </div>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}

      <!-- 完成进度折叠卡 -->
      ${totalTasks > 0 ? `
        <section class="sw-card">
          <button type="button" class="ov-accordion-btn" data-action="toggle-completed-accordion">
            <span class="ov-card-title">
              <span class="ov-check">✓</span>
              ${doneTasks} / ${totalTasks} 项任务已完成
            </span>
            <span class="ov-progress-inline">
              <span class="mini-bar"><span class="mini-bar-fill" style="width:${pct}%"></span></span>
              <span class="field-hint">${ui.completedAccordionOpen ? '收起 ▴' : '展开 ▾'}</span>
            </span>
          </button>

          ${ui.completedAccordionOpen ? `
            <div class="ov-accordion-body">
              ${completedMembers.length === 0 ? '<div class="field-hint" style="padding:6px 2px;">暂无已完成项</div>' : `
                <div class="ov-task-list">
                  ${completedMembers.map((m) => `
                    <div class="ov-task-row" data-action="open-member-detail" data-member-id="${escapeHtml(m.id)}" role="button" tabindex="0">
                      <div class="ov-task-left">
                        <span class="ov-check">✓</span>
                        <div class="ov-task-copy">
                          <span class="ov-task-name">${escapeHtml(m.taskSummary || m.roleLabel || m.name)}</span>
                          ${m.latestMessage ? `<span class="ov-task-sub">${escapeHtml(m.latestMessage)}</span>` : ''}
                        </div>
                      </div>
                      ${renderBeeCapsule(m, { clickable: false })}
                    </div>
                  `).join('')}
                </div>
              `}
            </div>
          ` : ''}
        </section>
      ` : ''}

      <!-- 线程分组卡 -->
      ${threads.length > 0 ? `
        <div class="sw-section-label">
          <span>线程分组 (${threads.length})</span>
        </div>
        <div class="thread-list">
          ${threads.map((th) => {
            const total = th.totalTasks ?? (th.memberIds?.length || 0);
            const done = th.doneTasks ?? 0;
            const tPct = total > 0 ? Math.round((done / total) * 100) : 0;
            const stCls = th.status === 'done'
              ? 'is-done'
              : th.status === 'running'
                ? 'is-running'
                : (th.status === 'error' || th.status === 'aborted')
                  ? 'is-error'
                  : '';
            const dotCls = th.status === 'done'
              ? 'dot-success'
              : th.status === 'running'
                ? 'dot-info'
                : (th.status === 'error' || th.status === 'aborted')
                  ? 'dot-danger'
                  : 'dot-warning';
            const stateText = th.status === 'done'
              ? '已完成'
              : th.status === 'running'
                ? '推进中'
                : (th.status === 'error' || th.status === 'aborted')
                  ? '有异常'
                  : '等待中';

            return `
              <button type="button" class="thread-card" data-action="open-thread-detail" data-thread-id="${escapeHtml(th.id)}">
                <div class="thread-top">
                  <div class="thread-left">
                    <span class="dot ${dotCls}"></span>
                    <span class="thread-title">${escapeHtml(th.title || th.id)}</span>
                    <span class="thread-state ${stCls}">${stateText}</span>
                  </div>
                  <div class="thread-right">
                    <span class="mini-bar"><span class="mini-bar-fill ${stCls}" style="width:${tPct}%"></span></span>
                    <span>${done}/${total}</span>
                    <span>›</span>
                  </div>
                </div>
                ${th.goal ? `<div class="thread-goal">${escapeHtml(th.goal)}</div>` : ''}
              </button>
            `;
          }).join('')}
        </div>
      ` : ''}

      <!-- 底部团队成员栏 -->
      <div class="sw-section-label">
        <span>团队成员 (${members.length})</span>
      </div>

      <button type="button" class="coord-banner" data-action="open-member-detail" data-member-id="${escapeHtml(coordinator.id)}">
        ${renderBeeAvatar(coordinator, { size: 36, showStatusDot: true })}
        <div class="coord-copy">
          <div class="coord-head-line">
            <span class="coord-name">@${escapeHtml(formatActorDisplayName(coordinator.name || 'coordinator'))}</span>
            ${renderDiffBadge(coordinator.difficulty || 'L1', 'top')}
            <span class="field-hint mono">${escapeHtml(coordinator.model || '')}</span>
          </div>
          <span class="coord-latest">${escapeHtml(coordinator.latestMessage || coordinator.taskSummary || '顶层规划与总控')}</span>
        </div>
        <span class="field-hint">›</span>
      </button>

      ${swarm.midTierStandby && !teamMembers.some((m) => m.tier === 'mid') ? `
        <button type="button" class="mid-standby-row" data-action="switch-tab" data-tab="config" title="中层当前处于待命状态，仅在遇复杂模块或两振升级时拉起；点击可调整配置">
          <div class="mid-standby-left">
            ${renderBeeAvatar({ id: 'mid-standby', name: '中层', tier: 'mid', status: 'idle' }, { size: 32 })}
            <div class="mid-standby-copy">
              <div class="mid-standby-title">
                <span>中层 · 待命</span>
                ${renderDiffBadge('L2', 'mid')}
                <span class="pill pill-subtle" style="padding:0 6px;font-size:10.5px;">未激活 · 0 消耗</span>
              </div>
              <span class="mid-standby-sub mono">${escapeHtml(swarm.midTierStandby.model || swarm.midTierStandby.label || '')}</span>
            </div>
          </div>
          <span class="field-hint">配置 ›</span>
        </button>
      ` : ''}

      <div class="avatar-grid">
        <button type="button" class="avatar-tile" data-action="switch-tab" data-tab="members" title="查看全部成员列表">
          <span class="avatar-tile-all">全部</span>
          <span class="avatar-tile-name">${members.length} 位成员</span>
        </button>
        ${teamMembers.map((m, idx) => {
          const dName = formatActorDisplayName(m.name || m.id);
          return `
          <button
            type="button"
            class="avatar-tile"
            data-action="open-member-detail"
            data-member-id="${escapeHtml(m.id)}"
            title="@${escapeHtml(dName)} · ${escapeHtml(m.taskSummary || m.roleLabel || '')}"
          >
            ${renderBeeAvatar(m, { size: 40, showStatusDot: true, toneIndex: idx })}
            <span class="avatar-tile-name">${escapeHtml(dName)}</span>
          </button>
        `;
        }).join('')}
      </div>
    </div>
  `;
}

// ---------- Tab 2: Feed (动态) ----------

function renderFeedItemsHtml() {
  const events = ui.serverState.swarmView?.events || [];
  const q = (ui.feedSearch || '').trim().toLowerCase();
  const filter = ui.feedFilter || 'all';

  const filtered = events.filter((ev) => {
    if (filter !== 'all' && ev.kind !== filter) return false;
    if (!q) return true;
    const hay = `${ev.from || ''} ${ev.to || ''} ${ev.text || ''} #${ev.seq || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (filtered.length === 0) {
    return `
      <div class="empty-state" style="margin-top:8px;">
        <div class="empty-state-title">${events.length === 0 ? '暂无协作动态' : '没有匹配的动态'}</div>
        <div class="empty-state-desc">
          ${events.length === 0
            ? '当底层工人启动、返工、完成报告或生成任务确认卡时，消息会自动记录在这里。'
            : '请尝试更换搜索关键词或切换筛选分类。'}
        </div>
      </div>
    `;
  }

  return filtered.map((ev) => {
    const sender = findMemberByIdOrName(ev.from) || { id: ev.from, name: ev.from, tier: ev.from === 'coordinator' ? 'top' : 'bottom' };
    const kindMeta = EVENT_KIND_META[ev.kind] || { label: ev.kind || '动态', cls: '' };
    const timeStr = formatTimeShort(ev.ts);

    return `
      <article class="feed-item">
        ${renderBeeAvatar(sender, { size: 28 })}
        <div class="feed-body">
          <div class="feed-meta">
            <div class="feed-route">
              <button type="button" class="feed-actor" data-action="open-member-detail" data-member-id="${escapeHtml(sender.id || ev.from)}">@${escapeHtml(formatActorDisplayName(ev.from || 'system'))}</button>
              <span class="feed-arrow">→</span>
              <button type="button" class="feed-actor is-target" data-action="open-member-detail" data-member-id="${escapeHtml(ev.to || 'coordinator')}">@${escapeHtml(formatActorDisplayName(ev.to || 'all'))}</button>
              <span class="feed-kind ${kindMeta.cls}">${escapeHtml(kindMeta.label)}</span>
            </div>
            <span class="feed-seq">#${escapeHtml(ev.seq ?? '-')}${timeStr ? ` · ${escapeHtml(timeStr)}` : ''}</span>
          </div>
          <div class="feed-text">${renderInlineMarkdown(ev.text || '')}</div>
        </div>
      </article>
    `;
  }).join('');
}

function renderFeedTab() {
  const filters = [
    { id: 'all', label: '全部动态' },
    { id: 'dispatch', label: '派发任务' },
    { id: 'rework', label: '打回返工' },
    { id: 'report', label: '完成汇报' },
    { id: 'card', label: '任务确认卡' },
  ];
  const hasEvents = (ui.serverState.swarmView?.events || []).length > 0;

  return `
    <section class="section">
      <div class="feed-toolbar">
        <div class="search-box">
          ${renderSearchIcon()}
          <input
            id="feed-search"
            type="text"
            class="search-input"
            data-bind="feed-search"
            value="${escapeHtml(ui.feedSearch)}"
            placeholder="搜索动态、成员名或关键词…"
            autocomplete="off"
          />
        </div>
        <div class="filter-row">
          ${filters.map((f) => `
            <button
              type="button"
              class="filter-chip ${ui.feedFilter === f.id ? 'active' : ''}"
              data-action="set-feed-filter"
              data-value="${f.id}"
            >${f.label}</button>
          `).join('')}
        </div>
      </div>

      <div id="feed-list-container" class="feed-list">
        ${renderFeedItemsHtml()}
      </div>

      ${hasEvents ? `
        <button type="button" class="jump-latest-btn" data-action="scroll-feed-latest">↓ 最新</button>
      ` : ''}
    </section>
  `;
}

// ---------- Tab 3: Members (成员) ----------

function renderMembersListHtml() {
  const members = ui.serverState.swarmView?.members || [];
  const q = (ui.memberSearch || '').trim().toLowerCase();

  const coordinator = members.find((m) => m.id === 'coordinator' || m.tier === 'top');
  const others = members.filter((m) => m !== coordinator).filter((m) => {
    if (!q) return true;
    const hay = `${m.name || ''} ${m.model || ''} ${m.taskSummary || ''} ${m.latestMessage || ''} ${m.difficulty || ''}`.toLowerCase();
    return hay.includes(q);
  });

  const showCoord = coordinator && (!q || `${coordinator.name} ${coordinator.model} ${coordinator.taskSummary}`.toLowerCase().includes(q));

  function renderMemberRow(m, idx = null) {
    const st = STATUS_META[m.status] || STATUS_META.idle;
    const effortText = m.reasoningEffort ? ` · ${reasoningLabel(m.reasoningEffort)}` : '';
    return `
      <button type="button" class="member-row" data-action="open-member-detail" data-member-id="${escapeHtml(m.id)}">
        <div class="member-row-left">
          ${renderBeeAvatar(m, { size: 34, showStatusDot: true, toneIndex: idx })}
          <div class="member-row-copy">
            <div class="member-row-head">
              <span class="member-row-name">@${escapeHtml(formatActorDisplayName(m.name || m.id))}</span>
              ${renderDiffBadge(m.difficulty, m.tier)}
              <span class="pill ${st.cls}" style="padding:0 6px;font-size:10.5px;">${escapeHtml(st.label)}</span>
              ${Number(m.runCount || 0) > 1 ? `<span class="pill pill-subtle" style="padding:0 6px;font-size:10.5px;">${escapeHtml(m.runCount)} 轮</span>` : ''}
            </div>
            ${m.taskSummary ? `<span class="member-row-task">${escapeHtml(m.taskSummary)}</span>` : ''}
            ${m.latestMessage ? `<span class="member-row-latest">${escapeHtml(m.latestMessage)}</span>` : ''}
          </div>
        </div>
        <div class="member-row-right">
          <span class="mono">${escapeHtml(m.model || '-')}${escapeHtml(effortText)}</span>
          ${m.latestSeq ? `<span class="mono">#${escapeHtml(m.latestSeq)}</span>` : ''}
        </div>
      </button>
    `;
  }

  return `
    ${showCoord ? `
      <div class="member-list">${renderMemberRow(coordinator)}</div>
      <div class="tier-divider" style="margin:4px 0 8px;"></div>
    ` : ''}

    <div class="sw-section-label" style="margin-bottom:4px;">
      <span>团队成员 ${others.length}</span>
    </div>

    ${others.length === 0 ? `
      <div class="empty-state">
        <div class="empty-state-title">${members.length <= 1 ? '尚未派发中层或底层成员' : '没有匹配的成员'}</div>
        <div class="empty-state-desc">发起 /hybrid-swarm 或调用 start_relay_worker 后，所有中层与底层工人会实时显示在此列表中。</div>
      </div>
    ` : `
      <div class="member-list">
        ${others.map((m, idx) => renderMemberRow(m, idx)).join('')}
      </div>
    `}
  `;
}

function renderMembersTab() {
  const finishedCount = (ui.serverState.workers || []).filter((w) => w.status !== 'running').length;

  return `
    <section class="section">
      <div class="members-toolbar">
        <div class="search-box">
          ${renderSearchIcon()}
          <input
            id="members-search"
            type="text"
            class="search-input"
            data-bind="member-search"
            value="${escapeHtml(ui.memberSearch)}"
            placeholder="搜索成员、模型或任务…"
            autocomplete="off"
          />
        </div>
        ${finishedCount > 0 ? `
          <button
            type="button"
            class="btn btn-sm"
            data-action="clear-finished"
            ${ui.clearingWorkers ? 'disabled' : ''}
          >${ui.clearingWorkers ? '清空中…' : `清空已结束 (${finishedCount})`}</button>
        ` : ''}
      </div>

      <div id="members-list-container">
        ${renderMembersListHtml()}
      </div>
    </section>
  `;
}

// ---------- Level-2 Drilldown Detail Views ----------

function renderThreadDetailView(threadId) {
  const swarm = ui.serverState.swarmView;
  const thread = (swarm.threads || []).find((t) => t.id === threadId);
  if (!thread) {
    return `
      <section class="section">
        <div class="detail-backbar">
          <button type="button" class="btn btn-ghost btn-xs" data-action="close-detail">← 返回</button>
        </div>
        <div class="empty-state"><div class="empty-state-title">未找到该线程分组</div></div>
      </section>
    `;
  }

  const members = (thread.memberIds || [])
    .map((id) => findMemberByIdOrName(id))
    .filter(Boolean);
  const memberNames = new Set(members.flatMap((m) => [m.id, m.name]));
  const events = (swarm.events || []).filter(
    (ev) => ev.threadId === thread.id || memberNames.has(ev.from) || memberNames.has(ev.to)
  );
  const total = thread.totalTasks ?? members.length;
  const done = thread.doneTasks ?? 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return `
    <section class="section">
      <div class="detail-backbar">
        <div class="detail-breadcrumb">
          <button type="button" class="btn btn-ghost btn-xs" data-action="close-detail">← 返回</button>
          <span>线程详情</span>
          <span>/</span>
          <strong>${escapeHtml(thread.title || thread.id)}</strong>
        </div>
      </div>

      <section class="sw-card">
        <div class="thread-top" style="margin-bottom:6px;">
          <h2 class="sw-goal-title" style="margin:0;">${escapeHtml(thread.title || thread.id)}</h2>
          <div class="thread-right">
            <span class="mini-bar"><span class="mini-bar-fill" style="width:${pct}%"></span></span>
            <span>${done}/${total} 已完成</span>
          </div>
        </div>
        ${thread.goal ? `<p class="sw-goal-line">${escapeHtml(thread.goal)}</p>` : ''}
      </section>

      <div class="sw-section-label"><span>线程成员 (${members.length})</span></div>
      <div class="sw-card" style="padding:4px 10px;">
        <div class="member-list">
          ${members.map((m) => {
            const st = STATUS_META[m.status] || STATUS_META.idle;
            return `
              <button type="button" class="member-row" data-action="open-member-detail" data-member-id="${escapeHtml(m.id)}">
                <div class="member-row-left">
                  ${renderBeeAvatar(m, { size: 32, showStatusDot: true })}
                  <div class="member-row-copy">
                    <div class="member-row-head">
                      <span class="member-row-name">@${escapeHtml(formatActorDisplayName(m.name))}</span>
                      ${renderDiffBadge(m.difficulty, m.tier)}
                      <span class="pill ${st.cls}" style="padding:0 6px;font-size:10.5px;">${escapeHtml(st.label)}</span>
                    </div>
                    ${m.taskSummary ? `<span class="member-row-task">${escapeHtml(m.taskSummary)}</span>` : ''}
                  </div>
                </div>
                <div class="member-row-right">
                  <span class="mono">${escapeHtml(m.model || '-')}</span>
                  <span>›</span>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      </div>

      <div class="sw-section-label"><span>线程动态 (${events.length})</span></div>
      ${events.length === 0 ? '<div class="field-hint">暂无动态</div>' : `
        <div class="sw-card" style="padding:4px 12px;">
          <div class="feed-list">
            ${events.map((ev) => {
              const sender = findMemberByIdOrName(ev.from) || { id: ev.from, name: ev.from, tier: ev.from === 'coordinator' ? 'top' : 'bottom' };
              return `
                <article class="feed-item">
                  ${renderBeeAvatar(sender, { size: 24 })}
                  <div class="feed-body">
                    <div class="feed-meta">
                      <div class="feed-route">
                        <strong>@${escapeHtml(formatActorDisplayName(ev.from))}</strong>
                        <span class="feed-arrow">→</span>
                        <span class="field-hint">@${escapeHtml(formatActorDisplayName(ev.to))}</span>
                      </div>
                      <span class="feed-seq">#${escapeHtml(ev.seq)} · ${escapeHtml(formatTimeShort(ev.ts))}</span>
                    </div>
                    <div class="feed-text">${renderInlineMarkdown(ev.text || '')}</div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        </div>
      `}
    </section>
  `;
}

// ---------- Main Render ----------

function renderLandingView() {
  const cfg = ui.serverState.config || DEFAULT_CONFIG;
  const swarms = Array.isArray(ui.serverState.swarms) ? ui.serverState.swarms : [];
  const canMessage = Boolean(ui.hostCapabilities?.message);
  const topLabel = cfg.topTier?.label || cfg.topTier?.model || 'Gemini 4 Neon (High)';
  const midLabel = cfg.midTier?.enabledMode === 'off'
    ? '已关闭'
    : cfg.midTier?.backend === 'relay'
      ? `其他·${cfg.midTier?.relayModel || cfg.bottomTier?.model || '中转站'} (${cfg.midTier?.enabledMode === 'always' ? '常驻' : '自动'})`
      : `${cfg.midTier?.label || cfg.midTier?.model || 'Gemini 4 Hydrogen'} (${cfg.midTier?.enabledMode === 'always' ? '常驻' : '自动'})`;
  const bottomProvider = ui.serverState.providers.find((p) => p.id === cfg.bottomTier?.providerId);
  const bottomLabel = `${bottomProvider?.displayName || cfg.bottomTier?.providerId || '中转站'} · ${cfg.bottomTier?.model || '未选模型'} (${reasoningLabel(cfg.bottomTier?.reasoningEffort)})`;
  const hasKey = bottomProvider ? Boolean(bottomProvider.hasApiKey) : false;

  return `
    <div class="sw-landing">
      <header class="sw-landing-header">
        <div class="sw-landing-brand">
          ${renderBeeAvatar({ tier: 'top', size: 34, status: 'idle' })}
          <div>
            <h1 class="sw-landing-title">Hybrid Swarm 混合蜂群</h1>
            <p class="sw-landing-sub">每个新会话自动独立一个蜂群 · 三层模型与中转站配置全局共享</p>
          </div>
        </div>
        <div class="sw-landing-header-actions">
          <button type="button" class="btn btn-sm" data-action="landing-open-config">
            模型与中转站配置
          </button>
        </div>
      </header>

      <section class="sw-landing-hero">
        <div class="sw-landing-hero-title">开启新蜂群</div>
        <div class="sw-landing-tiers">
          <span class="sw-tier-chip"><span class="diff-badge diff-l1">1层 L1</span> ${escapeHtml(topLabel)}</span>
          <span class="sw-tier-chip"><span class="diff-badge diff-l2">2层 L2</span> ${escapeHtml(midLabel)}</span>
          <span class="sw-tier-chip"><span class="diff-badge diff-l3">3层 L3</span> ${escapeHtml(bottomLabel)}${!hasKey ? ' · <strong class="text-danger">未配密钥</strong>' : ''}</span>
        </div>

        ${canMessage ? `
          <textarea
            id="launch-task-input"
            class="textarea sw-landing-textarea"
            rows="3"
            data-bind="launch-task"
            placeholder="输入本次会话的任务目标（留空则仅以 /hybrid-swarm 唤醒三层协调者等待指令）…"
          >${escapeHtml(ui.launchTask)}</textarea>
          <div class="sw-landing-cta-row">
            <button type="button" class="btn btn-primary" data-action="send-launch" ${ui.launchBusy ? 'disabled' : ''}>
              ${ui.launchBusy ? '正在发起…' : '在当前会话启动新蜂群 (/hybrid-swarm)'}
            </button>
            <button type="button" class="btn" data-action="create-swarm" ${ui.switchingSwarm ? 'disabled' : ''}>
              + 进入空白控制台
            </button>
          </div>
        ` : `
          <p class="sw-landing-hint">在任意对话中输入 <code>/hybrid-swarm</code> 即可自动为该会话创建专属蜂群；也可以在此先新建空白蜂群或调整全局模型配置。</p>
          <div class="sw-landing-cta-row">
            <button type="button" class="btn btn-primary" data-action="create-swarm" ${ui.switchingSwarm ? 'disabled' : ''}>
              + 创建新蜂群控制台
            </button>
            <button type="button" class="btn" data-action="landing-open-config">
              调整三层模型与中转站
            </button>
          </div>
        `}
      </section>

      <section class="sw-landing-history">
        <div class="sw-landing-section-head">
          <span>历史蜂群（${swarms.length}）</span>
          <button type="button" class="btn btn-xs btn-ghost" data-action="refresh" ${ui.refreshing ? 'disabled' : ''}>刷新</button>
        </div>
        ${swarms.length === 0 ? `
          <div class="sw-landing-empty">暂无历史蜂群记录</div>
        ` : `
          <div class="sw-landing-list">
            ${swarms.map((s) => {
              const isRunning = (s.runningWorkers || 0) > 0;
              const stat = isRunning
                ? `运行中 ${s.runningWorkers}/${s.totalWorkers}`
                : s.totalWorkers > 0
                  ? `${s.totalWorkers} 个工人`
                  : '空白待命';
              if (ui.renamingSwarmId === s.id) {
                return `
                  <div class="sw-landing-item ${isRunning ? 'is-running' : ''}">
                    <div class="sw-rename-row" style="padding:2px 4px;">
                      <input
                        id="swarm-rename-input"
                        type="text"
                        class="sw-rename-input"
                        style="max-width:none;flex:1;"
                        data-bind="swarm-rename"
                        maxlength="80"
                        value="${escapeHtml(ui.renameTitleDraft)}"
                        placeholder="输入新的蜂群名称…"
                        ${ui.switchingSwarm ? 'disabled' : ''}
                      />
                      <button type="button" class="btn btn-xs btn-primary" data-action="save-rename-swarm" ${ui.switchingSwarm ? 'disabled' : ''}>保存</button>
                      <button type="button" class="btn btn-xs btn-ghost" data-action="cancel-rename-swarm" ${ui.switchingSwarm ? 'disabled' : ''}>取消</button>
                    </div>
                  </div>
                `;
              }
              return `
                <div class="sw-landing-item ${isRunning ? 'is-running' : ''}">
                  <button type="button" class="sw-landing-item-main" data-action="enter-swarm" data-swarm-id="${escapeHtml(s.id)}">
                    <span class="${isRunning ? 'pulse-dot' : 'dot'}"></span>
                    <span class="sw-landing-item-title">${escapeHtml(s.title)}</span>
                    <span class="sw-landing-item-meta">${escapeHtml(stat)} · ${escapeHtml(formatTimeShort(s.updatedAt))}</span>
                  </button>
                  <button type="button" class="btn btn-xs btn-ghost" data-action="ask-rename-swarm" data-swarm-id="${escapeHtml(s.id)}" data-swarm-title="${escapeHtml(s.title)}" title="重命名该蜂群">重命名</button>
                  ${!isRunning && swarms.length > 1 ? `
                    <button type="button" class="btn btn-xs btn-ghost" data-action="delete-swarm-item" data-swarm-id="${escapeHtml(s.id)}" title="删除该历史蜂群">删除</button>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `}
      </section>
    </div>
  `;
}

function renderMainContent() {
  if (ui.detail) {
    return ui.detail.type === 'thread'
      ? renderThreadDetailView(ui.detail.id)
      : renderMemberDetailView(ui.detail.id, {
          ui,
          STATUS_META,
          TRACE_TYPE_META,
          EVENT_KIND_META,
          escapeHtml,
          formatActorDisplayName,
          reasoningLabel,
          formatDuration,
          computeElapsedMs,
          formatTimeShort,
          formatNumber,
          formatCompactTokens,
          renderBeeAvatar,
          renderMarkdownSafe,
          renderInlineMarkdown,
          findMemberByIdOrName,
          findWorkerForMember,
        });
  }
  switch (ui.activeTab) {
    case 'feed':
      return renderFeedTab();
    case 'members':
      return renderMembersTab();
    case 'graph': {
      const graphRes = renderGraphTab(ui.serverState.swarmView, ui.graph);
      ui.graph.hoverItems = graphRes.hoverItems;
      return graphRes.html;
    }
    case 'config':
      return renderConfigTabView(ui, {
        escapeHtml,
        formatNumber,
        formatCompactTokens,
        parseModelsText,
        getProviderDefaultModelCandidates,
        renderModelPickerItemsHtml,
        renderSelectChevron,
        getSelectedProvider,
        getAgyBaseModelFamilies,
        parseAgyModelChoice,
        AGY_EFFORT_META,
        MID_MODE_OPTIONS,
        REASONING_OPTIONS,
        WORKER_MODE_OPTIONS,
      });
    case 'overview':
    default:
      return renderOverviewTab();
  }
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  const activeEl = document.activeElement;
  const activeId = activeEl && activeEl.id ? activeEl.id : null;
  const selStart = activeEl && 'selectionStart' in activeEl ? activeEl.selectionStart : null;
  const selEnd = activeEl && 'selectionEnd' in activeEl ? activeEl.selectionEnd : null;
  const prevPickerList = document.getElementById('pform-model-picker-list');
  const prevPickerScrollTop = prevPickerList ? prevPickerList.scrollTop : 0;

  if (ui.loading && !hasReceivedState) {
    root.classList.remove('inline-card-shell');
    root.innerHTML = `
      <div class="boot-loading">
        <div class="spinner"></div>
        <span>正在加载 Hybrid Swarm 控制台…</span>
      </div>
    `;
    return;
  }

  // 对话内嵌单任务确认卡模式
  if (ui.inlineCardId) {
    const inlineCard = (ui.serverState.taskCards || []).find((c) => c.id === ui.inlineCardId);
    if (inlineCard) {
      root.classList.add('inline-card-shell');
      root.innerHTML = `
        ${ui.errorBanner ? `<div class="inline-alert">${escapeHtml(ui.errorBanner)}</div>` : ''}
        ${renderTaskCard(inlineCard, {
          cardDrafts: ui.cardDrafts,
          submittingCardId: ui.submittingCardId,
          inlineStandalone: true,
          canSendMessage: Boolean(ui.hostCapabilities?.message),
        })}
      `;
      restoreFocus(activeId, selStart, selEnd);
      return;
    }
    ui.inlineCardId = null;
  }

  root.classList.remove('inline-card-shell');
  try {
    if (ui.landingMode) {
      root.innerHTML = `
        ${ui.errorBanner ? `<div class="inline-alert">${escapeHtml(ui.errorBanner)}</div>` : ''}
        ${renderLandingView()}
      `;
      restoreFocus(activeId, selStart, selEnd);
      return;
    }

    root.innerHTML = `
      ${renderHeaderAndTabs()}
      ${ui.errorBanner ? `<div class="inline-alert">${escapeHtml(ui.errorBanner)}</div>` : ''}
      <main>
        ${renderMainContent()}
      </main>
    `;
  } catch (renderErr) {
    console.error('[hybrid-swarm:ui] render failed:', renderErr);
    root.innerHTML = `
      <div class="inline-alert">面板渲染异常：${escapeHtml(renderErr?.message || String(renderErr))}</div>
    `;
    return;
  }

  if (prevPickerScrollTop > 0) {
    const nextPickerList = document.getElementById('pform-model-picker-list');
    if (nextPickerList) nextPickerList.scrollTop = prevPickerScrollTop;
  }
  restoreFocus(activeId, selStart, selEnd);
}

function restoreFocus(activeId, selStart, selEnd) {
  if (!activeId) return;
  const restored = document.getElementById(activeId);
  if (!restored) return;
  restored.focus({ preventScroll: true });
  if (typeof selStart === 'number' && typeof selEnd === 'number' && restored.setSelectionRange) {
    try {
      restored.setSelectionRange(selStart, selEnd);
    } catch {
      // ignore
    }
  }
}

// ---------- Event Delegation ----------

function setNestedConfig(path, value) {
  const parts = path.split('.');
  let obj = ui.draftConfig;
  for (let i = 0; i < parts.length - 1; i++) {
    obj = obj[parts[i]];
  }
  obj[parts[parts.length - 1]] = value;
  ui.isConfigDirty = true;
}

function markSaveBarDirtyInDom() {
  const saveBar = document.querySelector('.save-bar');
  if (saveBar && !saveBar.classList.contains('dirty')) {
    saveBar.classList.add('dirty');
    const status = saveBar.querySelector('.save-status');
    if (status) {
      status.innerHTML = '<span class="dot dot-warning"></span><span>有未保存的更改，保存后立即同步到插件配置</span>';
    }
  }
}

function handleActionElement(target) {
  const action = target.getAttribute('data-action');
  switch (action) {
    case 'go-home':
      ui.landingMode = true;
      ui.detail = null;
      stopGraphPlayback();
      render();
      break;
    case 'landing-open-config':
      ui.landingMode = false;
      ui.activeTab = 'config';
      ui.detail = null;
      render();
      break;
    case 'enter-swarm': {
      const sid = target.getAttribute('data-swarm-id');
      if (sid) switchSwarm(sid);
      break;
    }
    case 'toggle-swarm-menu':
      ui.swarmMenuOpen = !ui.swarmMenuOpen;
      render();
      break;
    case 'select-swarm-option': {
      const sid = target.getAttribute('data-swarm-id');
      ui.swarmMenuOpen = false;
      if (sid && sid !== ui.selectedSwarmId) {
        switchSwarm(sid);
      } else {
        render();
      }
      break;
    }
    case 'delete-swarm-item': {
      const sid = target.getAttribute('data-swarm-id');
      if (sid) deleteSwarmById(sid);
      break;
    }
    case 'create-swarm':
      createNewSwarm();
      break;
    case 'ask-rename-swarm': {
      const sid = target.getAttribute('data-swarm-id') || ui.selectedSwarmId || ui.serverState.activeSwarmId;
      const stitle = target.getAttribute('data-swarm-title') || '';
      startRenameSwarm(sid, stitle);
      break;
    }
    case 'save-rename-swarm':
      submitRenameSwarm();
      break;
    case 'cancel-rename-swarm':
      cancelRenameSwarm();
      break;
    case 'ask-delete-swarm':
      ui.confirmDeleteSwarm = true;
      render();
      break;
    case 'cancel-delete-swarm':
      ui.confirmDeleteSwarm = false;
      render();
      break;
    case 'confirm-delete-swarm':
      deleteCurrentSwarm();
      break;
    case 'refresh':
      refreshState();
      break;
    case 'toggle-live-poll':
      ui.autoPoll = !ui.autoPoll;
      syncPolling();
      render();
      break;
    case 'switch-tab': {
      const tab = target.getAttribute('data-tab');
      if (['overview', 'feed', 'members', 'graph', 'config'].includes(tab)) {
        ui.activeTab = tab;
        ui.detail = null;
        if (tab !== 'graph') stopGraphPlayback();
        render();
        if (tab !== 'config') refreshState({ silent: true });
      }
      break;
    }
    case 'expand-full-console':
      ui.inlineCardId = null;
      ui.activeTab = 'overview';
      render();
      break;
    case 'open-member-detail': {
      const id = target.getAttribute('data-member-id');
      if (id) {
        stopGraphPlayback();
        ui.detail = { type: 'member', id };
        render();
      }
      break;
    }
    case 'open-thread-detail': {
      const id = target.getAttribute('data-thread-id');
      if (id) {
        stopGraphPlayback();
        ui.detail = { type: 'thread', id };
        render();
      }
      break;
    }
    case 'close-detail':
      ui.detail = null;
      render();
      break;
    case 'toggle-detail-task': {
      const mid = target.getAttribute('data-member-id');
      if (mid) {
        if (ui.expandedDetailTaskIds.has(mid)) ui.expandedDetailTaskIds.delete(mid);
        else ui.expandedDetailTaskIds.add(mid);
        render();
      }
      break;
    }
    case 'toggle-completed-accordion':
      ui.completedAccordionOpen = !ui.completedAccordionOpen;
      render();
      break;
    case 'set-feed-filter':
      ui.feedFilter = target.getAttribute('data-value') || 'all';
      render();
      break;
    case 'scroll-feed-latest': {
      const el = document.getElementById('feed-list-container');
      if (el) el.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      break;
    }
    // Graph controls
    case 'graph-mode':
      ui.graph.mode = target.getAttribute('data-value') === 'mention' ? 'mention' : 'hive';
      render();
      break;
    case 'graph-start':
      stopGraphPlayback();
      ui.graph.live = false;
      ui.graph.cursor = 0;
      render();
      break;
    case 'graph-prev': {
      stopGraphPlayback();
      const total = (ui.serverState.swarmView?.events || []).length;
      const cur = ui.graph.live ? total : ui.graph.cursor;
      ui.graph.live = false;
      ui.graph.cursor = Math.max(0, cur - 1);
      render();
      break;
    }
    case 'graph-next': {
      stopGraphPlayback();
      const total = (ui.serverState.swarmView?.events || []).length;
      ui.graph.cursor = Math.min(total, ui.graph.cursor + 1);
      ui.graph.live = ui.graph.cursor >= total;
      render();
      break;
    }
    case 'graph-toggle-play':
      if (ui.graph.playing) {
        stopGraphPlayback();
        render();
      } else {
        startGraphPlayback();
      }
      break;
    case 'graph-live':
      stopGraphPlayback();
      ui.graph.live = true;
      ui.graph.cursor = (ui.serverState.swarmView?.events || []).length;
      render();
      break;
    case 'graph-toggle-uniform':
      ui.graph.uniformPace = !ui.graph.uniformPace;
      if (ui.graph.playing) startGraphPlayback();
      else render();
      break;
    case 'graph-toggle-speed':
      ui.graph.speed = ui.graph.speed === 1 ? 2 : 1;
      if (ui.graph.playing) startGraphPlayback();
      else render();
      break;
    case 'graph-zoom-in':
      ui.graph.zoom = Math.min(1.6, Math.round((ui.graph.zoom + 0.15) * 100) / 100);
      render();
      break;
    case 'graph-zoom-out':
      ui.graph.zoom = Math.max(0.7, Math.round((ui.graph.zoom - 0.15) * 100) / 100);
      render();
      break;
    case 'graph-zoom-reset':
      ui.graph.zoom = 1;
      render();
      break;
    case 'graph-toggle-hex-snap':
      ui.graph.hexSnap = !ui.graph.hexSnap;
      ui.graph.snapPreview = null;
      render();
      showToast(ui.graph.hexSnap ? '已开启蜂巢靠近磁吸密铺' : '已切换为自由像素拖动', 'info');
      break;
    case 'graph-reset-layout': {
      const mode = ui.graph.mode === 'mention' ? 'mention' : 'hive';
      ui.graph.nodeOffsets[mode] = {};
      ui.graph.hoveredKey = null;
      render();
      showToast('已恢复模块默认排布', 'info');
      break;
    }
    case 'reset-topology':
      resetTopology();
      break;
    // Task confirmation card actions
    case 'submit-task-card': {
      const cardId = target.getAttribute('data-card-id');
      if (cardId) submitTaskCard(cardId, { useRecommended: false });
      break;
    }
    case 'submit-task-card-recommended': {
      const cardId = target.getAttribute('data-card-id');
      if (cardId) submitTaskCard(cardId, { useRecommended: true });
      break;
    }
    case 'dismiss-task-card': {
      const cardId = target.getAttribute('data-card-id');
      if (cardId) dismissTaskCard(cardId);
      break;
    }
    // Launch & Config & Providers (v0.2.0 preserved + taskCardMode)
    case 'toggle-launch':
      ui.launchOpen = !ui.launchOpen;
      render();
      break;
    case 'close-launch':
      ui.launchOpen = false;
      render();
      break;
    case 'send-launch':
      sendHybridSwarmLaunch();
      break;
    case 'set-agy-effort': {
      const tierKey = target.getAttribute('data-tier');
      const nextEffort = target.getAttribute('data-value');
      if (tierKey === 'topTier' || tierKey === 'midTier') {
        const families = getAgyBaseModelFamilies();
        const parsed = parseAgyModelChoice(ui.draftConfig[tierKey].model, families);
        const built = buildAgyModelFromBaseAndEffort(parsed.baseId, nextEffort, families);
        ui.draftConfig[tierKey].model = built.model;
        ui.draftConfig[tierKey].label = built.label;
        ui.isConfigDirty = true;
        render();
      }
      break;
    }
    case 'set-mid-subagent': {
      const nextVal = target.getAttribute('data-value') || 'flash';
      const labelMap = {
        flash: 'Flash（推荐 · 轻量快跑）',
        inherit: 'Inherit（跟随当前主对话）',
        pro: 'Pro（强推理 · 复杂攻坚）',
        flash_lite: 'Flash Lite（极速极省）',
      };
      ui.draftConfig.midTier.model = nextVal;
      ui.draftConfig.midTier.label = labelMap[nextVal] || nextVal;
      ui.isConfigDirty = true;
      render();
      break;
    }
    case 'set-mid-mode':
      setNestedConfig('midTier.enabledMode', target.getAttribute('data-value'));
      render();
      break;
    case 'set-mid-backend':
      setNestedConfig('midTier.backend', target.getAttribute('data-value') === 'relay' ? 'relay' : 'agy');
      render();
      break;
    case 'set-mid-reasoning':
      setNestedConfig('midTier.reasoningEffort', target.getAttribute('data-value'));
      render();
      break;
    case 'toggle-mid-custom-model':
      ui.midCustomModelMode = !ui.midCustomModelMode;
      render();
      break;
    case 'set-reasoning':
      setNestedConfig('bottomTier.reasoningEffort', target.getAttribute('data-value'));
      render();
      break;
    case 'set-default-mode':
      setNestedConfig('bottomTier.defaultMode', target.getAttribute('data-value'));
      render();
      break;
    case 'set-task-card-mode':
      setNestedConfig('strategies.taskCardMode', target.getAttribute('data-value') || 'auto');
      render();
      break;
    case 'toggle-custom-model':
      ui.customModelMode = !ui.customModelMode;
      if (!ui.customModelMode) {
        const provider = getSelectedProvider();
        const models = provider?.models || [];
        if (models.length > 0 && !models.includes(ui.draftConfig.bottomTier.model)) {
          setNestedConfig('bottomTier.model', provider.defaultModel || models[0]);
        }
      }
      render();
      break;
    case 'save-config':
      saveConfig();
      break;
    case 'reset-config':
      ui.draftConfig = structuredClone(ui.serverState.config);
      ui.isConfigDirty = false;
      syncCustomModelMode();
      render();
      showToast('已还原未保存的修改', 'info');
      break;
    case 'open-add-provider':
      ui.providerFormMode = 'create';
      ui.providerForm = createEmptyProviderForm();
      ui.showApiKeyText = false;
      resetProviderModelPickerState();
      ui.providerFormOpen = true;
      render();
      break;
    case 'edit-provider': {
      const pid = target.getAttribute('data-provider-id');
      const p = ui.serverState.providers.find((x) => x.id === pid);
      if (!p) break;
      ui.providerFormMode = 'edit';
      ui.providerForm = {
        id: p.id || '',
        displayName: p.displayName || '',
        baseURL: p.baseURL || '',
        modelsText: Array.isArray(p.models) ? p.models.join(', ') : '',
        defaultModel: p.defaultModel || '',
        apiKeyEnv: p.apiKeyEnv || '',
        apiKey: '',
        clearApiKey: false,
        supportsReasoning: p.supportsReasoning !== false,
        contextWindow: typeof p.contextWindow === 'number' && p.contextWindow > 0 ? p.contextWindow : 800000,
        maxTokens: typeof p.maxTokens === 'number' && p.maxTokens > 0
          ? p.maxTokens
          : (p.id === 'd1' ? 64000 : 16384),
        supportsVision: p.supportsVision !== false,
        maxRequestImages: typeof p.maxRequestImages === 'number' && p.maxRequestImages > 0 ? p.maxRequestImages : 16,
        hasStoredKey: p.keySource === 'stored',
      };
      ui.showApiKeyText = false;
      resetProviderModelPickerState();
      ui.providerFormOpen = true;
      render();
      break;
    }
    case 'close-provider-form':
      ui.providerFormOpen = false;
      ui.showApiKeyText = false;
      resetProviderModelPickerState();
      render();
      break;
    case 'toggle-apikey-visible':
      ui.showApiKeyText = !ui.showApiKeyText;
      render();
      break;
    case 'fetch-provider-models':
      fetchProviderModels();
      break;
    case 'toggle-model-picker':
      ui.modelPickerOpen = !ui.modelPickerOpen;
      render();
      break;
    case 'close-model-picker':
      ui.modelPickerOpen = false;
      render();
      break;
    case 'select-all-filtered-models':
      selectAllFilteredModels();
      break;
    case 'clear-picked-models':
      clearPickedModels();
      break;
    case 'toggle-pform-default-manual':
      ui.defaultModelManualMode = !ui.defaultModelManualMode;
      render();
      break;
    case 'test-provider': {
      const pid = target.getAttribute('data-provider-id');
      if (pid) testProvider(pid);
      break;
    }
    case 'ask-delete-provider':
      ui.confirmDeleteProviderId = target.getAttribute('data-provider-id');
      render();
      break;
    case 'cancel-delete-provider':
      ui.confirmDeleteProviderId = null;
      render();
      break;
    case 'confirm-delete-provider': {
      const pid = target.getAttribute('data-provider-id');
      if (pid) deleteProvider(pid);
      break;
    }
    case 'clear-finished':
      clearFinishedWorkers();
      break;
    case 'stop-worker': {
      const wid = target.getAttribute('data-worker-id');
      if (wid) stopWorker(wid);
      break;
    }
    case 'toggle-rework': {
      const tid = target.getAttribute('data-target-id') || target.getAttribute('data-worker-id') || target.getAttribute('data-member-id') || '';
      if (tid) {
        ui.reworkTargetId = ui.reworkTargetId === tid ? null : tid;
        ui.reworkWorkerId = ui.reworkTargetId;
        render();
      }
      break;
    }
    case 'close-rework':
      ui.reworkTargetId = null;
      ui.reworkWorkerId = null;
      render();
      break;
    case 'send-rework-message': {
      const tid = target.getAttribute('data-target-id') || target.getAttribute('data-worker-id') || target.getAttribute('data-member-id') || '';
      if (tid) sendRework(tid, 'message');
      break;
    }
    case 'send-rework-context': {
      const tid = target.getAttribute('data-target-id') || target.getAttribute('data-worker-id') || target.getAttribute('data-member-id') || '';
      if (tid) sendRework(tid, 'context');
      break;
    }
    case 'select-member-run': {
      const mid = target.getAttribute('data-member-id');
      const rid = target.getAttribute('data-run-id');
      if (mid && rid) {
        ui.selectedRunByMember[mid] = rid;
        render();
      }
      break;
    }
    case 'copy-text':
      copyText(target.getAttribute('data-copy') || '', target.getAttribute('data-copy-label') || '内容');
      break;
    default:
      break;
  }
}

function updateGraphCanvasOnly() {
  const canvas = document.getElementById('graph-canvas');
  if (!canvas) return;
  const scene = buildGraphScene(ui.serverState.swarmView, ui.graph);
  ui.graph.hoverItems = scene.hoverItems;
  canvas.innerHTML = scene.svgHtml;
}

function hideGraphHoverCard() {
  ui.graph.hoveredKey = null;
  const card = document.getElementById('graph-hover-card');
  if (card) {
    card.classList.remove('is-visible');
    card.setAttribute('aria-hidden', 'true');
  }
}

function rectIntersectionArea(a, b) {
  const xOverlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const yOverlap = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return xOverlap * yOverlap;
}

function positionGraphHoverCard(card, stage, anchorEl, clientX, clientY) {
  const stageRect = stage.getBoundingClientRect();
  const cardW = card.offsetWidth || 256;
  const cardH = card.offsetHeight || 140;
  const pad = 8;
  const gap = 10;

  let anchorRect = null;
  if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
    const r = anchorEl.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      anchorRect = {
        left: r.left - stageRect.left,
        right: r.right - stageRect.left,
        top: r.top - stageRect.top,
        bottom: r.bottom - stageRect.top,
        cx: r.left - stageRect.left + r.width / 2,
        cy: r.top - stageRect.top + r.height / 2,
      };
    }
  }

  if (!anchorRect) {
    const cx = (clientX ?? stageRect.left + stageRect.width / 2) - stageRect.left;
    const cy = (clientY ?? stageRect.top + stageRect.height / 2) - stageRect.top;
    anchorRect = { left: cx, right: cx, top: cy, bottom: cy, cx, cy };
  }

  // 收集同画布内其它模块节点框，尽量展开在旁侧空白处而不挡住其它节点
  const otherBoxes = [];
  const allNodes = stage.querySelectorAll('#graph-canvas .graph-node');
  for (const node of allNodes) {
    if (anchorEl && (node === anchorEl || node.contains(anchorEl))) continue;
    const nr = node.getBoundingClientRect();
    if (nr.width <= 0 && nr.height <= 0) continue;
    otherBoxes.push({
      left: nr.left - stageRect.left,
      right: nr.right - stageRect.left,
      top: nr.top - stageRect.top,
      bottom: nr.bottom - stageRect.top,
      weight: node.classList.contains('is-coord') ? 1.5 : 1,
    });
  }

  const clampX = (x) => Math.max(pad, Math.min(stageRect.width - cardW - pad, x));
  const clampY = (y) => Math.max(pad, Math.min(stageRect.height - cardH - pad, y));

  const candidates = [
    {
      dir: 'right',
      rawLeft: anchorRect.right + gap,
      left: clampX(anchorRect.right + gap),
      top: clampY(anchorRect.cy - cardH / 2),
      overflow: Math.max(0, anchorRect.right + gap + cardW - (stageRect.width - pad)),
    },
    {
      dir: 'left',
      rawLeft: anchorRect.left - cardW - gap,
      left: clampX(anchorRect.left - cardW - gap),
      top: clampY(anchorRect.cy - cardH / 2),
      overflow: Math.max(0, pad - (anchorRect.left - cardW - gap)),
    },
    {
      dir: 'bottom',
      rawTop: anchorRect.bottom + gap,
      left: clampX(anchorRect.cx - cardW / 2),
      top: clampY(anchorRect.bottom + gap),
      overflow: Math.max(0, anchorRect.bottom + gap + cardH - (stageRect.height - pad)),
    },
    {
      dir: 'top',
      rawTop: anchorRect.top - cardH - gap,
      left: clampX(anchorRect.cx - cardW / 2),
      top: clampY(anchorRect.top - cardH - gap),
      overflow: Math.max(0, pad - (anchorRect.top - cardH - gap)),
    },
  ];

  // 偏好顺序：横向旁侧展开优先于上下展开
  const dirBias = { right: 0, left: 20, bottom: 120, top: 140 };
  let best = candidates[0];
  let bestScore = Infinity;

  for (const cand of candidates) {
    const cRect = {
      left: cand.left,
      right: cand.left + cardW,
      top: cand.top,
      bottom: cand.top + cardH,
    };
    const selfOverlap = rectIntersectionArea(cRect, anchorRect);
    let othersOverlap = 0;
    for (const box of otherBoxes) {
      othersOverlap += rectIntersectionArea(cRect, box) * box.weight;
    }
    const score =
      othersOverlap * 2 +
      selfOverlap * 3.5 +
      cand.overflow * 40 +
      (dirBias[cand.dir] || 0);
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  card.setAttribute('data-expand-dir', best.dir);
  card.style.left = `${Math.round(best.left)}px`;
  card.style.top = `${Math.round(best.top)}px`;
}

function showGraphHoverCard(hoverKey, anchorEl, clientX, clientY) {
  if (ui.graph.dragging?.moved) return;
  const item = ui.graph.hoverItems?.get(hoverKey);
  const stage = document.getElementById('graph-stage');
  const card = document.getElementById('graph-hover-card');
  if (!item || !stage || !card) {
    hideGraphHoverCard();
    return;
  }

  const keyChanged = ui.graph.hoveredKey !== hoverKey;
  if (keyChanged) {
    ui.graph.hoveredKey = hoverKey;
    card.innerHTML = renderGraphHoverCardContent(item);
    // 先重播旁侧展开动画，再定位
    card.classList.remove('is-visible');
    positionGraphHoverCard(card, stage, anchorEl, clientX, clientY);
    void card.offsetWidth;
    card.classList.add('is-visible');
  } else {
    card.classList.add('is-visible');
    positionGraphHoverCard(card, stage, anchorEl, clientX, clientY);
  }
  card.setAttribute('aria-hidden', 'false');
}

function bindEvents() {
  const root = document.getElementById('app');
  if (!root) return;

  root.addEventListener('click', (e) => {
    if (ui.swarmMenuOpen && !e.target.closest('.sw-swarm-picker')) {
      ui.swarmMenuOpen = false;
      render();
      return;
    }
    if (Date.now() < (ui.graph.suppressClickUntil || 0) && e.target.closest('.graph-node')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const target = e.target.closest('[data-action]');
    if (!target) return;
    handleActionElement(target);
  });

  // 关系图节点手动拖拽（蜂巢模式下支持靠近密铺晶格磁吸）
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const nodeEl = e.target.closest('#graph-canvas .graph-node');
    if (!nodeEl) return;

    const nodeId = nodeEl.getAttribute('data-node-id');
    const mode = nodeEl.getAttribute('data-node-mode') === 'mention' ? 'mention' : 'hive';
    if (!nodeId) return;

    const svg = nodeEl.closest('svg');
    const viewport = svg?.querySelector('.graph-viewport') || svg;
    const ctm = viewport?.getScreenCTM?.();
    const scaleX = ctm && Math.abs(ctm.a) > 0.01 ? ctm.a : 1;
    const scaleY = ctm && Math.abs(ctm.d) > 0.01 ? ctm.d : 1;

    const prevOff = ui.graph.nodeOffsets[mode]?.[nodeId] || { x: 0, y: 0 };
    const dragState = {
      nodeId,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: prevOff.x || 0,
      origY: prevOff.y || 0,
      scaleX,
      scaleY,
      moved: false,
    };
    ui.graph.dragging = dragState;

    const onMove = (ev) => {
      if (!ui.graph.dragging) return;
      const dxPx = ev.clientX - dragState.startClientX;
      const dyPx = ev.clientY - dragState.startClientY;
      if (!dragState.moved && Math.hypot(dxPx, dyPx) < 4) return;

      if (!dragState.moved) {
        dragState.moved = true;
        hideGraphHoverCard();
        document.getElementById('graph-stage')?.classList.add('is-dragging');
      }

      const rawX = Math.round((dragState.origX + dxPx / dragState.scaleX) * 10) / 10;
      const rawY = Math.round((dragState.origY + dyPx / dragState.scaleY) * 10) / 10;
      if (!ui.graph.nodeOffsets[dragState.mode]) {
        ui.graph.nodeOffsets[dragState.mode] = {};
      }

      if (dragState.mode === 'hive') {
        const snapRes = computeHiveSnap(
          ui.serverState.swarmView,
          ui.graph,
          dragState.nodeId,
          { x: rawX, y: rawY }
        );
        ui.graph.nodeOffsets.hive[dragState.nodeId] = snapRes.offset;
        ui.graph.snapPreview = snapRes.previewSlot
          ? { slot: snapRes.previewSlot, snapped: snapRes.snapped }
          : null;
      } else {
        ui.graph.snapPreview = null;
        ui.graph.nodeOffsets.mention[dragState.nodeId] = { x: rawX, y: rawY };
      }
      updateGraphCanvasOnly();
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.getElementById('graph-stage')?.classList.remove('is-dragging');
      const wasMoved = Boolean(dragState.moved);
      ui.graph.dragging = null;
      ui.graph.snapPreview = null;
      if (wasMoved) {
        ui.graph.suppressClickUntil = Date.now() + 180;
        render();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  // 关系图悬停显示模块/连线简介浮窗
  root.addEventListener('pointerover', (e) => {
    if (ui.graph.dragging?.moved) return;
    const hoverTarget = e.target.closest('#graph-canvas [data-hover-key]');
    if (!hoverTarget) return;
    const key = hoverTarget.getAttribute('data-hover-key');
    if (key) {
      showGraphHoverCard(key, hoverTarget, e.clientX, e.clientY);
    }
  });

  root.addEventListener('pointerout', (e) => {
    const fromTarget = e.target.closest('#graph-canvas [data-hover-key]');
    if (!fromTarget) return;
    const related = e.relatedTarget?.closest?.('#graph-canvas [data-hover-key]');
    if (related === fromTarget) return;
    if (related) {
      const nextKey = related.getAttribute('data-hover-key');
      if (nextKey) {
        showGraphHoverCard(nextKey, related, e.clientX, e.clientY);
        return;
      }
    }
    hideGraphHoverCard();
  });

  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = e.target.closest('[role="button"][data-action]');
    if (!target) return;
    e.preventDefault();
    handleActionElement(target);
  });

  root.addEventListener('change', (e) => {
    const el = e.target;

    if (el.getAttribute('data-swarm-switcher') === 'true') {
      const nextId = el.value;
      if (nextId && nextId !== ui.selectedSwarmId) {
        switchSwarm(nextId);
      }
      return;
    }

    // Task Card single/multi selections
    const singleCardId = el.getAttribute('data-tcard-single');
    if (singleCardId) {
      const card = (ui.serverState.taskCards || []).find((c) => c.id === singleCardId);
      const qId = el.getAttribute('data-q-id');
      if (card && qId) {
        const draft = ensureCardDraft(card, ui.cardDrafts);
        draft.answers[qId] = el.value;
        render();
      }
      return;
    }

    const multiCardId = el.getAttribute('data-tcard-multi');
    if (multiCardId) {
      const card = (ui.serverState.taskCards || []).find((c) => c.id === multiCardId);
      const qId = el.getAttribute('data-q-id');
      if (card && qId) {
        const draft = ensureCardDraft(card, ui.cardDrafts);
        const set = new Set(Array.isArray(draft.answers[qId]) ? draft.answers[qId] : []);
        if (el.checked) set.add(el.value);
        else set.delete(el.value);
        draft.answers[qId] = Array.from(set);
        render();
      }
      return;
    }

    const agyBaseTier = el.getAttribute('data-agy-base');
    if (agyBaseTier === 'topTier' || agyBaseTier === 'midTier') {
      const families = getAgyBaseModelFamilies();
      const prevParsed = parseAgyModelChoice(ui.draftConfig[agyBaseTier].model, families);
      const built = buildAgyModelFromBaseAndEffort(el.value, prevParsed.effort, families);
      ui.draftConfig[agyBaseTier].model = built.model;
      ui.draftConfig[agyBaseTier].label = built.label;
      ui.isConfigDirty = true;
      render();
      return;
    }

    const configKey = el.getAttribute('data-config');
    if (configKey) {
      const isTextOrNumber = el.tagName === 'INPUT' && el.type !== 'checkbox';
      let value = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'number') value = Number.parseInt(el.value, 10) || 1;
      setNestedConfig(configKey, value);

      if (configKey === 'bottomTier.providerId') {
        const nextProvider = ui.serverState.providers.find((p) => p.id === value);
        if (nextProvider) {
          const models = Array.isArray(nextProvider.models) ? nextProvider.models : [];
          if (!models.includes(ui.draftConfig.bottomTier.model)) {
            ui.draftConfig.bottomTier.model = nextProvider.defaultModel || models[0] || '';
          }
        }
        syncCustomModelMode();
      }
      if (isTextOrNumber) markSaveBarDirtyInDom();
      else render();
      return;
    }

    const pformKey = el.getAttribute('data-pform');
    if (pformKey) {
      ui.providerForm[pformKey] = el.type === 'checkbox' ? el.checked : el.value;
      if (pformKey === 'supportsVision' || pformKey === 'modelsText') render();
      return;
    }

    const action = el.getAttribute('data-action');
    if (action === 'toggle-picked-model') {
      togglePickedModel(el.getAttribute('data-model-id'));
      return;
    }
    if (action === 'toggle-ping-chat') {
      const pid = el.getAttribute('data-provider-id');
      if (pid) ui.testPingChat[pid] = el.checked;
    }
  });

  root.addEventListener('input', (e) => {
    const el = e.target;

    // Graph timeline slider
    if (el.getAttribute('data-action') === 'graph-scrub') {
      stopGraphPlayback();
      const val = Number.parseInt(el.value, 10) || 0;
      const total = (ui.serverState.swarmView?.events || []).length;
      ui.graph.cursor = Math.max(0, Math.min(total, val));
      ui.graph.live = ui.graph.cursor >= total;
      render();
      return;
    }

    // Task Card text inputs & custom note
    const textCardId = el.getAttribute('data-tcard-input');
    if (textCardId) {
      const card = (ui.serverState.taskCards || []).find((c) => c.id === textCardId);
      const qId = el.getAttribute('data-q-id');
      if (card && qId) {
        const draft = ensureCardDraft(card, ui.cardDrafts);
        draft.answers[qId] = el.value;
      }
      return;
    }

    const noteCardId = el.getAttribute('data-tcard-note');
    if (noteCardId) {
      const card = (ui.serverState.taskCards || []).find((c) => c.id === noteCardId);
      if (card) {
        const draft = ensureCardDraft(card, ui.cardDrafts);
        draft.customNote = el.value;
      }
      return;
    }

    const configKey = el.getAttribute('data-config');
    if (configKey && el.tagName === 'INPUT' && el.type !== 'checkbox') {
      const value = el.type === 'number' ? (Number.parseInt(el.value, 10) || 1) : el.value;
      setNestedConfig(configKey, value);
      markSaveBarDirtyInDom();
      return;
    }

    const pformKey = el.getAttribute('data-pform');
    if (pformKey && el.type !== 'checkbox') {
      ui.providerForm[pformKey] = el.value;
      return;
    }

    const bind = el.getAttribute('data-bind');
    if (bind === 'launch-task') {
      ui.launchTask = el.value;
    } else if (bind === 'swarm-rename') {
      ui.renameTitleDraft = el.value;
    } else if (bind === 'rework-prompt') {
      const tid = el.getAttribute('data-target-id') || el.getAttribute('data-worker-id') || el.getAttribute('data-member-id');
      if (tid) ui.reworkPromptMap[tid] = el.value;
    } else if (bind === 'pform-model-search') {
      ui.modelSearchQuery = el.value;
      updateModelPickerListInDom();
    } else if (bind === 'feed-search') {
      ui.feedSearch = el.value;
      const list = document.getElementById('feed-list-container');
      if (list) list.innerHTML = renderFeedItemsHtml();
    } else if (bind === 'member-search') {
      ui.memberSearch = el.value;
      const list = document.getElementById('members-list-container');
      if (list) list.innerHTML = renderMembersListHtml();
    }
  });

  root.addEventListener('keydown', (e) => {
    const el = e.target;
    if (el && el.getAttribute('data-bind') === 'swarm-rename') {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitRenameSwarm();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancelRenameSwarm();
      }
    }
  });

  root.addEventListener('submit', (e) => {
    if (e.target && e.target.id === 'provider-form') {
      e.preventDefault();
      submitProviderForm();
    }
  });
}

// ---------- Boot ----------

async function boot() {
  bindEvents();
  render();

  try {
    await app.connect();
    ui.connected = true;

    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

    ui.hostCapabilities = app.getHostCapabilities() || {};

    setTimeout(() => {
      if (!hasReceivedState && ui.connected) {
        refreshState();
      }
    }, 120);
  } catch (err) {
    ui.loading = false;
    ui.errorBanner = `连接 MCP 宿主失败：${err?.message || String(err)}`;
    render();
  }
}

boot();
