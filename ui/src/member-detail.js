/**
 * 成员详情视图（2×2 可视化仪表盘）
 *
 * 纯渲染模块：不直接访问全局状态，所有数据与格式化工具均通过 ctx 注入。
 * 导出：renderMemberDetailView(memberId, ctx)
 */

const FALLBACK_STATUS = { label: '未知', cls: 'pill-subtle', pulse: false };
const RUNNING_STATUSES = ['running', 'starting', 'queued', 'pending', 'thinking'];

const MARK_GLYPH = { ok: '✓', pending: '◌', retry: '↻', cross: '×' };
const MARK_CLASS = {
  ok: 'md-mark-ok',
  pending: 'md-mark-pending',
  retry: 'md-mark-retry',
  cross: 'md-mark-cross',
};

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clampPct(value) {
  const n = num(value, 0);
  if (n <= 0) return 0;
  if (n >= 100) return 100;
  return n;
}

function oneLine(text, max = 96) {
  const flat = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1)}…`;
}

/** 安全调用单参格式化函数，异常或空值时回退。 */
function safeText(fn, arg, fallback = '') {
  if (typeof fn !== 'function') return fallback;
  try {
    const out = fn(arg);
    return out == null ? fallback : String(out);
  } catch (err) {
    return fallback;
  }
}

function safeMs(fn, arg) {
  if (typeof fn !== 'function') return 0;
  try {
    return num(fn(arg), 0);
  } catch (err) {
    return 0;
  }
}

/** 合并相邻 tool_call + tool_result，保留 compaction / retry / error / thinking。 */
function buildTraceRecords(trace, TRACE_TYPE_META) {
  const src = Array.isArray(trace) ? trace : [];
  const records = [];

  for (let i = 0; i < src.length; i += 1) {
    const item = src[i] || {};
    const type = String(item.type || '');
    const next = src[i + 1];
    const nextType = next ? String(next.type || '') : '';

    if (type === 'tool_call' && next && nextType === 'tool_result') {
      const failed =
        next.ok === false || /error|fail|失败/i.test(String(next.summary || ''));
      records.push({
        mark: failed ? 'cross' : 'ok',
        tool: item.tool || next.tool || 'tool',
        summary: oneLine(item.summary || next.summary || '工具调用完成'),
        detail: [item.detail, next.detail].filter(Boolean).join('\n---\n'),
      });
      i += 1;
      continue;
    }

    if (type === 'tool_call') {
      records.push({
        mark: 'pending',
        tool: item.tool || 'tool',
        summary: oneLine(item.summary || '工具调用中…'),
        detail: item.detail || '',
      });
      continue;
    }

    if (type === 'tool_result') {
      records.push({
        mark: 'ok',
        tool: item.tool || 'tool',
        summary: oneLine(item.summary || '工具返回'),
        detail: item.detail || '',
      });
      continue;
    }

    if (type === 'error') {
      records.push({
        mark: 'cross',
        tool: '错误',
        summary: oneLine(item.summary || '执行出错'),
        detail: item.detail || '',
      });
      continue;
    }

    if (type === 'retry') {
      records.push({
        mark: 'retry',
        tool: '重试',
        summary: oneLine(item.summary || '触发重试'),
        detail: item.detail || '',
      });
      continue;
    }

    if (type === 'compaction') {
      records.push({
        mark: 'retry',
        tool: '上下文压缩',
        summary: oneLine(item.summary || '自动压缩上下文'),
        detail: item.detail || '',
      });
      continue;
    }

    if (type === 'thinking') {
      records.push({
        mark: 'pending',
        tool: '思考',
        summary: oneLine(item.summary || '模型推理'),
        detail: item.detail || '',
      });
      continue;
    }

    if (type) {
      const meta = (TRACE_TYPE_META || {})[type] || {};
      records.push({
        mark: 'pending',
        tool: meta.label || type,
        summary: oneLine(item.summary || ''),
        detail: item.detail || '',
      });
    }
  }

  return records;
}

/**
 * 渲染成员详情（2×2 仪表盘）。
 * @param {string} memberId 成员 id 或 name
 * @param {object} ctx 注入的 ui 状态与格式化工具
 * @returns {string} HTML 字符串
 */
export function renderMemberDetailView(memberId, ctx) {
  const {
    ui = {},
    STATUS_META = {},
    TRACE_TYPE_META = {},
    EVENT_KIND_META = {},
    escapeHtml = (v) => String(v == null ? '' : v),
    formatActorDisplayName = (v) => String(v == null ? '' : v),
    reasoningLabel = (v) => String(v == null ? '' : v),
    formatDuration = (ms) => `${Math.round(num(ms) / 1000)}s`,
    computeElapsedMs = null,
    formatTimeShort = (v) => String(v == null ? '' : v),
    formatNumber = (v) => String(num(v)),
    formatCompactTokens = (v) => String(num(v)),
    renderBeeAvatar = () => '',
    renderMarkdownSafe = (v) => escapeHtml(v),
    renderInlineMarkdown = (v) => escapeHtml(v),
    findMemberByIdOrName = () => null,
    findWorkerForMember = () => null,
  } = ctx || {};

  const esc = escapeHtml;

  const member =
    typeof findMemberByIdOrName === 'function' ? findMemberByIdOrName(memberId) : null;
  if (!member) {
    return `
      <section class="section">
        <div class="detail-backbar">
          <div class="detail-breadcrumb">
            <button type="button" class="btn btn-ghost btn-xs" data-action="close-detail">← 返回</button>
            <span>成员详情</span>
          </div>
        </div>
        <div class="field-hint">未找到成员：${esc(memberId)}</div>
      </section>
    `;
  }

  const runs = Array.isArray(member.runs) ? member.runs : [];
  const selectedRunId = ui?.selectedRunByMember?.[member.id] || null;
  const activeRun =
    runs.length > 0
      ? runs.find((r) => r.id === selectedRunId) || runs[runs.length - 1]
      : null;
  const matchedWorker =
    typeof findWorkerForMember === 'function'
      ? findWorkerForMember(member, activeRun?.id || null)
      : null;
  const w = matchedWorker || activeRun || null;
  const isViewingHistoricalRun =
    runs.length > 1 && activeRun && activeRun.id !== runs[runs.length - 1].id;

  const displayName = formatActorDisplayName(member.name || member.id);
  const statusKey = String(w?.status || member.status || '');
  const stMeta = STATUS_META[statusKey] || FALLBACK_STATUS;
  const isRunning = Boolean(w) && RUNNING_STATUSES.includes(String(w.status || ''));
  const isStopping = Boolean(ui?.stoppingWorkerIds?.has?.(w?.id));
  const stopDisabled = !(w && isRunning) || isStopping;

  const tierLabel =
    member.difficulty ||
    (member.tier === 'top' ? 'L1' : member.tier === 'mid' ? 'L2' : member.tier === 'bottom' ? 'L3' : 'L3');
  const modelName = String(w?.model || member.model || '未配置模型');
  const roleLabel = String(member.role || member.duty || member.title || '').trim();
  const reasoningEffort = String(w?.reasoningEffort || member.reasoningEffort || '');
  const reasoningText = reasoningEffort
    ? safeText(reasoningLabel, reasoningEffort, reasoningEffort)
    : '';

  const heroParts = [tierLabel, modelName];
  if (roleLabel) heroParts.push(roleLabel);
  if (reasoningText) heroParts.push(`思考:${reasoningText}`);
  const heroSub = heroParts.join(' · ');

  // ---------- 上下文（兼容 worker / member 回退） ----------
  const contextWindow = num(w?.contextWindow ?? member.contextWindow ?? 0, 0);
  const lastPromptTokens = num(w?.lastPromptTokens ?? member.lastPromptTokens ?? 0, 0);
  const hasContextMetric = contextWindow > 0 && lastPromptTokens > 0;
  const rawPct =
    w?.contextUsagePct != null && Number.isFinite(Number(w.contextUsagePct))
      ? num(w.contextUsagePct, 0)
      : contextWindow > 0
        ? (lastPromptTokens / contextWindow) * 100
        : 0;
  const ctxPct = clampPct(rawPct);
  const ctxWinCompact = contextWindow > 0 ? String(formatCompactTokens(contextWindow)) : '—';
  const ctxLevelClass = !hasContextMetric
    ? ''
    : ctxPct >= 80
      ? 'is-danger'
      : ctxPct >= 50
        ? 'is-warn'
        : 'is-ok';

  const ctxStats =
    w?.contextStats && typeof w.contextStats === 'object'
      ? w.contextStats
      : member.contextStats && typeof member.contextStats === 'object'
        ? member.contextStats
        : null;
  const preFoldPeak = num(ctxStats?.preFoldPeakTokens, 0);
  const foldedCount = num(ctxStats?.foldedCount, 0);
  const compactions = num(w?.compactions ?? member.compactions ?? ctxStats?.compactionCount ?? 0, 0);
  const hasContextStats =
    Boolean(ctxStats) && (preFoldPeak > lastPromptTokens || compactions > 0 || foldedCount > 0);

  // ---------- AGY 本地实时遥测识别（agy-sqlite） ----------
  const telemetrySource = String(
    w?.telemetrySource || member.telemetrySource || activeRun?.telemetrySource || '',
  );
  const ctxSource = String(ctxStats?.source || '');
  const isAgyLocal = telemetrySource === 'agy-sqlite' || ctxSource === 'agy-sqlite';
  const actualModel = String(w?.actualModel || member.actualModel || activeRun?.actualModel || '');
  const configuredModel = String(member.model || '');
  const showActualModel = Boolean(isAgyLocal && actualModel && actualModel !== configuredModel);

  let ctxFoot;
  if (isAgyLocal) {
    const segs = [];
    if (hasContextMetric) segs.push(`占用 ${esc(ctxPct.toFixed(1))}%`);
    if (compactions > 0) segs.push(`上下文压缩 ${esc(formatNumber(compactions))} 次`);
    if (segs.length === 0) segs.push('AGY 本地实时采集上下文');
    ctxFoot = segs.join(' · ');
  } else if (hasContextStats) {
    ctxFoot =
      `折叠统计：原始 ${esc(formatCompactTokens(preFoldPeak))} → 当前 ${esc(formatCompactTokens(lastPromptTokens))}` +
      `（防爆阈值 ${esc(ctxWinCompact)}${compactions > 0 ? ` · 自动压缩 ${esc(formatNumber(compactions))} 次` : ''}）`;
  } else if (hasContextMetric) {
    ctxFoot = `当前占用 ${esc(ctxPct.toFixed(1))}% · 达 80% 自动触发防爆压缩`;
  } else {
    ctxFoot = '由原生宿主自动管理上下文窗口';
  }

  // ---------- Token / 耗时 / 步数（usage 兼容 worker / member） ----------
  const usage = w?.usage || member.usage || {};
  const promptTokens = num(usage.promptTokens ?? usage.inputTokens, 0);
  const completionTokens = num(usage.completionTokens, 0);
  const cacheReadTokens = num(usage.cacheReadTokens, 0);
  const thinkingTokens = num(usage.thinkingTokens, 0);
  const totalTokens = num(usage.totalTokens, promptTokens + completionTokens + thinkingTokens);
  const cacheHitPercent =
    usage.cacheHitPercent != null && Number.isFinite(Number(usage.cacheHitPercent))
      ? num(usage.cacheHitPercent, 0)
      : null;
  const cacheHitLabel =
    cacheHitPercent != null
      ? Number.isInteger(cacheHitPercent)
        ? String(cacheHitPercent)
        : cacheHitPercent.toFixed(1)
      : '';
  const requestCount = num(
    w?.requestCount ?? member.requestCount ?? usage.requestCount ?? ctxStats?.requestCount,
    0,
  );
  const steps = num(w?.steps, 0);
  const maxSteps = num(w?.maxSteps, 0);
  const stepsLabel =
    maxSteps > 0
      ? `${esc(formatNumber(steps))}/${esc(formatNumber(maxSteps))} 步`
      : `${esc(formatNumber(steps))} 步`;

  let elapsedMs = w ? num(w.elapsedMs, 0) : num(member.elapsedMs, 0);
  if (w && isRunning) {
    const live = safeMs(computeElapsedMs, w);
    if (live > 0) elapsedMs = live;
  }

  // ---------- 改动文件 ----------
  // 多轮场景：切换特定历史轮时展示该轮改动；查看最新轮且有多轮累计时展示当前轮优先
  const fileStats =
    Array.isArray(w?.fileStats) && w.fileStats.length
      ? w.fileStats
      : !isViewingHistoricalRun && Array.isArray(member.fileStats)
        ? member.fileStats
        : [];
  const modifiedFiles = Array.isArray(w?.modifiedFiles)
    ? w.modifiedFiles
    : !isViewingHistoricalRun && Array.isArray(member.modifiedFiles)
      ? member.modifiedFiles
      : [];
  const fileRows = fileStats.length
    ? fileStats
        .map((f) => ({
          path: String(f?.path || f?.file || ''),
          added: num(f?.added, 0),
          removed: num(f?.removed, 0),
        }))
        .filter((f) => f.path)
    : modifiedFiles
        .map((p) => ({ path: String(p || ''), added: 0, removed: 0 }))
        .filter((f) => f.path);

  // ---------- 轨迹（兼容 L2/L3 成员回退） ----------
  const rawTrace =
    Array.isArray(w?.trace) && w.trace.length > 0
      ? w.trace
      : Array.isArray(member.trace)
        ? member.trace
        : [];
  const traceRecords = buildTraceRecords(rawTrace, TRACE_TYPE_META);

  // ---------- 返工 ----------
  const targetId = String(w?.id || member.id);
  const canMessage = Boolean(ui?.hostCapabilities?.message);
  const canContext = Boolean(ui?.hostCapabilities?.updateModelContext);
  const canRework = canMessage || canContext;
  const isReworkOpen = String(ui?.reworkTargetId || '') === targetId;
  const reworkDisabled = isRunning || !canRework;

  // ---------- 次级区数据 ----------
  const rawTask = String(w?.task || member.taskSummary || member.task || '').trim();
  const isTaskLong = rawTask.length > 72 || rawTask.includes('\n');
  const isTaskExpanded = Boolean(
    ui?.expandedDetailTaskIds && typeof ui.expandedDetailTaskIds.has === 'function'
      ? ui.expandedDetailTaskIds.has(member.id)
      : false,
  );
  const workdir = String(w?.workdir || member.workdir || '');
  const sessionId = String(w?.sessionId || member.sessionId || '');
  const finalOutput = String(w?.finalOutput || member.finalOutput || '');
  const errorText = String(w?.error || member.error || '');

  const swarm = ui?.serverState?.swarmView || {};
  const allEvents = Array.isArray(swarm.events) ? swarm.events : [];
  const memberKeys = new Set([member.id, member.name].filter(Boolean).map(String));
  const relatedEvents = allEvents
    .filter((ev) => ev && (memberKeys.has(String(ev.from)) || memberKeys.has(String(ev.to))))
    .slice(-12);

  const isHostQuotaMember =
    !isAgyLocal &&
    (member.tier === 'top' ||
      (member.tier === 'mid' && !matchedWorker && !hasContextMetric && num(totalTokens, 0) === 0));
  const swarmSummary = swarm.summary || {};
  const sentMsgCount = allEvents.filter((ev) => ev && memberKeys.has(String(ev.from))).length;
  const recvMsgCount = allEvents.filter((ev) => ev && memberKeys.has(String(ev.to))).length;

  return `
    <section class="section">
      <div class="detail-backbar">
        <div class="detail-breadcrumb">
          <button type="button" class="btn btn-ghost btn-xs" data-action="close-detail">← 返回</button>
          <span>成员详情</span>
          <span>/</span>
          <strong class="mono">@${esc(displayName)}</strong>
        </div>
      </div>

      <div class="md-hero">
        <div class="md-hero-left">
          ${renderBeeAvatar(member, { size: 42, showStatusDot: true })}
          <div class="md-hero-copy">
            <div class="md-hero-main">
              <h2 class="md-hero-name mono">@${esc(displayName)}</h2>
              <span class="pill ${esc(stMeta.cls || 'pill-subtle')}">
                ${stMeta.pulse ? '<span class="pulse-dot"></span>' : ''}${esc(stMeta.label || statusKey || '未知')}
              </span>
              ${isAgyLocal ? `<span class="pill md-agy-tag" title="数据来自 AGY 本地 SQLite 实时采集">AGY 本地实时</span>` : ''}
              ${showActualModel ? `<span class="pill pill-subtle md-actual-model mono" title="真实执行模型">${esc(actualModel)}</span>` : ''}
            </div>
            <div class="md-hero-sub mono" title="${esc(heroSub)}">${esc(heroSub)}</div>
          </div>
        </div>
        ${member.tier !== 'top' ? `
          <div class="md-action-dock">
            ${w && isRunning ? `
              <button
                type="button"
                class="btn btn-danger btn-sm"
                data-action="stop-worker"
                data-worker-id="${esc(w?.id || '')}"
                ${stopDisabled ? 'disabled' : ''}
                title="中止当前任务"
              >${isStopping ? '中止中…' : '中止'}</button>
            ` : ''}
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-action="toggle-rework"
              data-member-id="${esc(member.id)}"
              data-worker-id="${esc(w?.id || '')}"
              ${reworkDisabled ? 'disabled' : ''}
            >续聊返工</button>
          </div>
        ` : ''}
      </div>

      ${runs.length > 1 ? `
        <div class="md-run-bar" role="tablist" aria-label="执行轮次切换">
          <span class="md-run-label">执行轮次</span>
          <div class="md-run-pills">
            ${runs.map((r, idx) => {
              const isSelected = activeRun ? r.id === activeRun.id : idx === runs.length - 1;
              const rDot =
                r.status === 'done'
                  ? 'dot-success'
                  : r.status === 'running'
                    ? 'dot-info'
                    : (r.status === 'error' || r.status === 'aborted')
                      ? 'dot-danger'
                      : 'dot-warning';
              return `
                <button
                  type="button"
                  role="tab"
                  aria-selected="${isSelected}"
                  class="md-run-pill ${isSelected ? 'active' : ''}"
                  data-action="select-member-run"
                  data-member-id="${esc(member.id)}"
                  data-run-id="${esc(r.id)}"
                >
                  <span class="dot ${rDot}"></span>
                  <span>第 ${esc(r.runIndex || idx + 1)} 轮</span>
                </button>
              `;
            }).join('')}
          </div>
          ${num(member.totalUsage?.totalTokens, 0) > 0 || num(member.totalElapsedMs, 0) > 0 ? `
            <span class="md-run-summary field-hint mono">
              累计 ${esc(safeText(formatDuration, member.totalElapsedMs || 0, '—'))}${num(member.totalUsage?.totalTokens, 0) > 0 ? ` · ${esc(formatCompactTokens(member.totalUsage.totalTokens))} Tok` : ''}
            </span>
          ` : ''}
        </div>
      ` : ''}

      ${isReworkOpen ? `
        <div class="rework-box">
          <div class="field-hint">在对话中续聊返工：可附加补充上下文，或直接发送新指令。</div>
          <textarea
            id="rework-input-${esc(targetId)}"
            class="rework-input"
            data-bind="rework-prompt"
            data-target-id="${esc(targetId)}"
            rows="3"
            placeholder="描述返工原因或补充要求…"
          >${esc(ui?.reworkPromptMap?.[targetId] || '')}</textarea>
          <div class="rework-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-action="close-rework">取消</button>
            <button type="button" class="btn btn-sm" data-action="send-rework-context" data-target-id="${esc(targetId)}" ${ui?.reworkBusy ? 'disabled' : ''}>附加到下条消息</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="send-rework-message" data-target-id="${esc(targetId)}" ${ui?.reworkBusy ? 'disabled' : ''}>${ui?.reworkBusy ? '发送中…' : '发送到对话'}</button>
          </div>
        </div>
      ` : ''}

      ${errorText ? `
        <div class="md-error">
          <span class="md-error-label">错误</span>
          <span class="md-error-text mono">${esc(errorText)}</span>
        </div>
      ` : ''}

      ${isHostQuotaMember ? `
        <div class="md-grid">
          <div class="md-card md-card-ctx">
            <div class="md-card-head">
              <h3 class="md-card-title">额度与运行归属</h3>
              <span class="pill pill-subtle">${member.tier === 'top' ? '1层 L1' : '2层 L2'}</span>
            </div>
            <div class="md-ctx-num">
              <span class="md-ctx-host">AGY 宿主内置额度</span>
            </div>
            <div class="md-ctx-foot field-hint">
              当前模型 <span class="mono">${esc(modelName)}</span>，上下文窗口与 Token 计费由 Antigravity 宿主统一托管（插件侧不采集宿主私有账单）。
            </div>
          </div>

          <div class="md-card md-card-tokens">
            <div class="md-card-head">
              <h3 class="md-card-title">${member.tier === 'top' ? '总控调度概览' : '中层协作概览'}</h3>
            </div>
            <div class="md-token-pair">
              <div class="md-token-cell">
                <span class="md-token-label">${member.tier === 'top' ? '子任务进度' : '发出消息'}</span>
                <strong class="md-token-value mono">${member.tier === 'top'
                  ? `${esc(formatNumber(num(swarmSummary.doneTasks, 0)))} / ${esc(formatNumber(num(swarmSummary.totalTasks, 0)))}`
                  : esc(formatNumber(sentMsgCount))}</strong>
              </div>
              <div class="md-token-cell">
                <span class="md-token-label">${member.tier === 'top' ? '协作消息' : '收到消息'}</span>
                <strong class="md-token-value mono">${member.tier === 'top'
                  ? esc(formatNumber(sentMsgCount + recvMsgCount))
                  : esc(formatNumber(recvMsgCount))}</strong>
              </div>
            </div>
            <div class="md-token-foot field-hint">
              <span>发出 <strong>${esc(formatNumber(sentMsgCount))}</strong></span>
              <span class="md-token-dot">·</span>
              <span>收到 <strong>${esc(formatNumber(recvMsgCount))}</strong></span>
              ${member.latestMessage ? `<span class="md-token-dot">·</span><span>${esc(oneLine(member.latestMessage, 32))}</span>` : ''}
            </div>
          </div>

          ${fileRows.length > 0 ? `
            <div class="md-card md-card-files">
              <div class="md-card-head">
                <h3 class="md-card-title">改动文件</h3>
                <span class="pill pill-subtle">${esc(formatNumber(fileRows.length))}</span>
              </div>
              <div class="md-file-list">
                ${fileRows.map((f) => `
                  <div class="md-file-row">
                    <span class="md-file-path mono" title="${esc(f.path)}">${esc(f.path)}</span>
                    <span class="md-file-diff mono">
                      <span class="md-diff-add">+${esc(formatNumber(f.added))}</span>
                      <span class="md-diff-del">-${esc(formatNumber(f.removed))}</span>
                    </span>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          ${traceRecords.length > 0 ? `
            <div class="md-card md-card-trace">
              <div class="md-card-head">
                <h3 class="md-card-title">工具轨迹</h3>
                <span class="pill pill-subtle">${esc(formatNumber(traceRecords.length))}</span>
              </div>
              <div class="md-trace-list">
                ${traceRecords.map((rec) => `
                  <details class="md-trace-item">
                    <summary class="md-trace-row">
                      <span class="md-trace-mark ${MARK_CLASS[rec.mark] || 'md-mark-pending'}">${MARK_GLYPH[rec.mark] || '◌'}</span>
                      <span class="md-trace-tool mono">${esc(rec.tool)}</span>
                      <span class="md-trace-summary">${esc(rec.summary)}</span>
                    </summary>
                    <pre class="trace-detail">${esc(rec.detail || '（无更多详情）')}</pre>
                  </details>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      ` : `
        <div class="md-grid">
        <div class="md-card md-card-ctx">
          <div class="md-card-head">
            <h3 class="md-card-title">上下文用量 · ${esc(ctxWinCompact)} 防爆</h3>
            ${isAgyLocal ? '<span class="md-agy-tag-sm">AGY 本地实时</span>' : ''}
          </div>
          <div class="md-ctx-num ${ctxLevelClass}">
            ${hasContextMetric
              ? `${esc(formatCompactTokens(lastPromptTokens))}<span class="md-ctx-sep"> / </span>${esc(formatCompactTokens(contextWindow))}`
              : '<span class="md-ctx-host">宿主托管</span>'}
          </div>
          <div class="md-ctx-bar">
            <div class="md-ctx-fill ${ctxLevelClass}" style="width:${hasContextMetric ? ctxPct.toFixed(1) : '0'}%"></div>
            <div class="md-ctx-mark" title="80% 防爆阈值"></div>
          </div>
          <div class="md-ctx-foot field-hint">${ctxFoot}</div>
        </div>

        <div class="md-card md-card-tokens">
          <div class="md-card-head">
            <h3 class="md-card-title">Token 用量</h3>
            ${isAgyLocal ? '<span class="md-agy-tag-sm">AGY 本地实时</span>' : ''}
          </div>
          <div class="md-token-pair">
            <div class="md-token-cell">
              <span class="md-token-label">输入</span>
              <strong class="md-token-value mono">${promptTokens > 0 ? esc(formatCompactTokens(promptTokens)) : '—'}</strong>
            </div>
            <div class="md-token-cell">
              <span class="md-token-label">输出</span>
              <strong class="md-token-value mono">${completionTokens > 0 ? esc(formatCompactTokens(completionTokens)) : '—'}</strong>
            </div>
          </div>
          ${isAgyLocal || cacheReadTokens > 0 || thinkingTokens > 0 ? `
            <div class="md-token-extra">
              ${cacheReadTokens > 0 || cacheHitPercent != null ? `
                <span class="md-token-extra-item">缓存命中 <strong class="mono">${esc(formatCompactTokens(cacheReadTokens))}</strong>${cacheHitPercent != null ? `<span class="md-token-extra-pct">${esc(cacheHitLabel)}%</span>` : ''}</span>
              ` : ''}
              ${thinkingTokens > 0 ? `<span class="md-token-extra-item">思考 <strong class="mono">${esc(formatCompactTokens(thinkingTokens))}</strong></span>` : ''}
              ${requestCount > 0 ? `<span class="md-token-extra-item">请求 <strong class="mono">${esc(formatNumber(requestCount))}</strong> 次</span>` : ''}
            </div>
          ` : ''}
          <div class="md-token-foot field-hint">
            <span>耗时 <strong data-live-elapsed="${isRunning && w?.id ? esc(w.id) : ''}">${esc(safeText(formatDuration, elapsedMs, '—'))}</strong></span>
            <span class="md-token-dot">·</span>
            <span>${stepsLabel}</span>
            <span class="md-token-dot">·</span>
            <span>总计 <strong class="mono">${esc(formatNumber(totalTokens))}</strong> Token</span>
          </div>
        </div>

        <div class="md-card md-card-files">
          <div class="md-card-head">
            <h3 class="md-card-title">改动文件</h3>
            <span class="pill pill-subtle">${esc(formatNumber(fileRows.length))}</span>
          </div>
          ${fileRows.length === 0 ? `
            <div class="md-empty field-hint">本次未修改文件</div>
          ` : `
            <div class="md-file-list">
              ${fileRows.map((f) => `
                <div class="md-file-row">
                  <span class="md-file-path mono" title="${esc(f.path)}">${esc(f.path)}</span>
                  <span class="md-file-diff mono">
                    <span class="md-diff-add">+${esc(formatNumber(f.added))}</span>
                    <span class="md-diff-del">-${esc(formatNumber(f.removed))}</span>
                  </span>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div class="md-card md-card-trace">
          <div class="md-card-head">
            <h3 class="md-card-title">工具轨迹</h3>
            <span class="pill pill-subtle">${esc(formatNumber(traceRecords.length))}</span>
          </div>
          ${traceRecords.length === 0 ? `
            <div class="md-empty field-hint">暂无工具调用轨迹</div>
          ` : `
            <div class="md-trace-list">
              ${traceRecords.map((rec) => `
                <details class="md-trace-item">
                  <summary class="md-trace-row">
                    <span class="md-trace-mark ${MARK_CLASS[rec.mark] || 'md-mark-pending'}">${MARK_GLYPH[rec.mark] || '◌'}</span>
                    <span class="md-trace-tool mono">${esc(rec.tool)}</span>
                    <span class="md-trace-summary">${esc(rec.summary)}</span>
                  </summary>
                  <pre class="trace-detail">${esc(rec.detail || '（无更多详情）')}</pre>
                </details>
              `).join('')}
            </div>
          `}
        </div>
      </div>
      `}

      <div class="md-secondary">
        ${rawTask ? `
          <div class="drawer-block">
            <div class="drawer-label">
              <span>任务指令</span>
              ${isTaskLong ? `
                <button type="button" class="btn btn-ghost btn-xs" data-action="toggle-detail-task" data-member-id="${esc(member.id)}">
                  ${isTaskExpanded ? '收起' : '展开完整指令'}
                </button>
              ` : ''}
            </div>
            <p class="md-task-text ${isTaskLong && !isTaskExpanded ? 'is-clamped' : ''}">${esc(rawTask)}</p>
          </div>
        ` : ''}

        ${(workdir || sessionId) ? `
          <div class="drawer-block">
            <div class="drawer-label">运行环境</div>
            <div class="md-env">
              ${workdir ? `
                <button type="button" class="pill pill-mono md-env-item mono" data-action="copy-text" data-copy="${esc(workdir)}" data-copy-label="工作目录" title="${esc(workdir)}">
                  工作目录: ${esc(oneLine(workdir, 52))}
                </button>
              ` : ''}
              ${sessionId ? `
                <button type="button" class="pill pill-mono md-env-item mono" data-action="copy-text" data-copy="${esc(sessionId)}" data-copy-label="会话 ID" title="点击复制会话 ID">
                  会话 ID: ${esc(sessionId.slice(0, 16))}${sessionId.length > 16 ? '…' : ''}
                </button>
              ` : ''}
            </div>
          </div>
        ` : ''}

        ${finalOutput ? `
          <div class="drawer-block">
            <div class="drawer-label">
              <span>最终输出</span>
              <button type="button" class="btn btn-ghost btn-xs" data-action="copy-text" data-copy="${esc(finalOutput)}" data-copy-label="最终输出">复制输出</button>
            </div>
            <div class="output-box">${renderMarkdownSafe(finalOutput)}</div>
          </div>
        ` : ''}

        <div class="drawer-block">
          <div class="drawer-label">相关协作动态 (${esc(formatNumber(relatedEvents.length))})</div>
          ${relatedEvents.length === 0 ? `
            <div class="field-hint">暂无相关动态记录</div>
          ` : `
            <div class="feed-list">
              ${relatedEvents.map((ev) => {
                const sender =
                  (typeof findMemberByIdOrName === 'function' ? findMemberByIdOrName(ev.from) : null) || {
                    id: ev.from,
                    name: ev.from,
                    tier: ev.from === 'coordinator' ? 'top' : 'bottom',
                  };
                const kindMeta = EVENT_KIND_META[ev.kind] || { label: ev.kind || '动态', cls: '' };
                return `
                  <article class="feed-item">
                    ${renderBeeAvatar(sender, { size: 24 })}
                    <div class="feed-body">
                      <div class="feed-meta">
                        <div class="feed-route">
                          <strong>@${esc(formatActorDisplayName(ev.from))}</strong>
                          <span class="feed-arrow">→</span>
                          <span class="field-hint">@${esc(formatActorDisplayName(ev.to))}</span>
                          <span class="feed-kind ${esc(kindMeta.cls || '')}">${esc(kindMeta.label || '动态')}</span>
                        </div>
                        <span class="feed-seq">#${esc(ev.seq)} · ${esc(safeText(formatTimeShort, ev.ts, ''))}</span>
                      </div>
                      <div class="feed-text">${renderInlineMarkdown(ev.text || '')}</div>
                    </div>
                  </article>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </div>
    </section>
  `;
}
