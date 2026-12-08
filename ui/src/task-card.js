// 交互式任务需求确认卡 / 问卷渲染（支持内嵌单卡模式与概览置顶渲染）

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function ensureCardDraft(card, cardDrafts) {
  if (!card || !card.id) return { answers: {}, customNote: '' };
  if (!cardDrafts[card.id]) {
    const answers = {};
    const questions = Array.isArray(card.questions) ? card.questions : [];
    for (const q of questions) {
      if (!q || !q.id) continue;
      if (card.answers && card.answers[q.id] !== undefined) {
        answers[q.id] = Array.isArray(card.answers[q.id])
          ? [...card.answers[q.id]]
          : card.answers[q.id];
      } else if (q.type === 'multi') {
        if (Array.isArray(q.defaultValue)) {
          answers[q.id] = [...q.defaultValue];
        } else if (q.defaultValue) {
          answers[q.id] = [String(q.defaultValue)];
        } else {
          const rec = (q.options || []).filter((o) => o.recommended).map((o) => o.value);
          answers[q.id] = rec;
        }
      } else {
        answers[q.id] = q.defaultValue !== undefined && q.defaultValue !== null
          ? String(q.defaultValue)
          : ((q.options || []).find((o) => o.recommended)?.value || (q.options || [])[0]?.value || '');
      }
    }
    cardDrafts[card.id] = {
      answers,
      customNote: card.customNote || '',
    };
  }
  return cardDrafts[card.id];
}

function renderDispatchPreview(preview) {
  if (!preview || typeof preview !== 'object') return '';
  const workers = Array.isArray(preview.bottomWorkers) ? preview.bottomWorkers : [];
  if (!preview.topTier && !preview.midTier && workers.length === 0 && !preview.note) {
    return '';
  }

  return `
    <div class="tcard-preview">
      <div class="tcard-preview-label">梯队调度预览</div>
      <div class="tcard-preview-rows">
        ${preview.topTier ? `
          <div class="tcard-preview-row">
            <span class="diff-badge diff-l3">L3 顶层</span>
            <span>${escapeHtml(typeof preview.topTier === 'string' ? preview.topTier : (preview.topTier.task || preview.topTier.model || '总控规划'))}</span>
          </div>
        ` : ''}
        ${preview.midTier ? `
          <div class="tcard-preview-row">
            <span class="diff-badge diff-l2">L2 中层</span>
            <span>${escapeHtml(typeof preview.midTier === 'string' ? preview.midTier : (preview.midTier.task || preview.midTier.model || '攻坚与验收'))}</span>
          </div>
        ` : ''}
        ${workers.map((w) => `
          <div class="tcard-preview-row">
            <span class="diff-badge diff-l1">${escapeHtml(w.difficulty || 'L1')} 底层</span>
            <span class="mono">@${escapeHtml(w.name || 'worker')}</span>
            <span class="tcard-preview-task">${escapeHtml(w.task || '')}</span>
            ${w.mode ? `<span class="tcard-preview-meta">${w.mode === 'workspace-write' ? '可写' : '只读'}</span>` : ''}
            ${w.reasoningEffort ? `<span class="tcard-preview-meta mono">${escapeHtml(w.reasoningEffort)}</span>` : ''}
          </div>
        `).join('')}
      </div>
      ${preview.note ? `<div class="tcard-preview-note">${escapeHtml(preview.note)}</div>` : ''}
    </div>
  `;
}

function renderQuestion(cardId, q, idx, draftAnswers, isReadonly) {
  const val = draftAnswers[q.id];
  const options = Array.isArray(q.options) ? q.options : [];

  let controlHtml = '';
  if (q.type === 'text') {
    controlHtml = `
      <input
        id="tcard-q-${escapeHtml(cardId)}-${escapeHtml(q.id)}"
        type="text"
        class="input"
        data-tcard-input="${escapeHtml(cardId)}"
        data-q-id="${escapeHtml(q.id)}"
        value="${escapeHtml(val || '')}"
        placeholder="${escapeHtml(q.placeholder || '请输入…')}"
        ${isReadonly ? 'disabled' : ''}
      />
    `;
  } else if (q.type === 'multi') {
    const selectedSet = new Set(Array.isArray(val) ? val : []);
    controlHtml = `
      <div class="tcard-options">
        ${options.map((opt) => {
          const checked = selectedSet.has(opt.value);
          return `
            <label class="tcard-option ${checked ? 'is-selected' : ''} ${isReadonly ? 'is-disabled' : ''}">
              <input
                type="checkbox"
                data-tcard-multi="${escapeHtml(cardId)}"
                data-q-id="${escapeHtml(q.id)}"
                value="${escapeHtml(opt.value)}"
                ${checked ? 'checked' : ''}
                ${isReadonly ? 'disabled' : ''}
              />
              <div class="tcard-option-copy">
                <div class="tcard-option-head">
                  <span class="tcard-option-label">${escapeHtml(opt.label || opt.value)}</span>
                  ${opt.recommended ? '<span class="tcard-rec-tag">推荐</span>' : ''}
                </div>
                ${opt.description ? `<span class="tcard-option-desc">${escapeHtml(opt.description)}</span>` : ''}
              </div>
            </label>
          `;
        }).join('')}
      </div>
    `;
  } else {
    // single
    controlHtml = `
      <div class="tcard-options">
        ${options.map((opt) => {
          const checked = String(val ?? '') === String(opt.value);
          return `
            <label class="tcard-option ${checked ? 'is-selected' : ''} ${isReadonly ? 'is-disabled' : ''}">
              <input
                type="radio"
                name="tcard-${escapeHtml(cardId)}-${escapeHtml(q.id)}"
                data-tcard-single="${escapeHtml(cardId)}"
                data-q-id="${escapeHtml(q.id)}"
                value="${escapeHtml(opt.value)}"
                ${checked ? 'checked' : ''}
                ${isReadonly ? 'disabled' : ''}
              />
              <div class="tcard-option-copy">
                <div class="tcard-option-head">
                  <span class="tcard-option-label">${escapeHtml(opt.label || opt.value)}</span>
                  ${opt.recommended ? '<span class="tcard-rec-tag">推荐</span>' : ''}
                </div>
                ${opt.description ? `<span class="tcard-option-desc">${escapeHtml(opt.description)}</span>` : ''}
              </div>
            </label>
          `;
        }).join('')}
      </div>
    `;
  }

  return `
    <div class="tcard-question">
      <div class="tcard-q-prompt">
        <span class="tcard-q-num">${idx + 1}.</span>
        <span>${escapeHtml(q.prompt || q.id)}</span>
        ${q.type === 'multi' ? '<span class="tcard-q-hint">可多选</span>' : ''}
      </div>
      ${q.reason ? `<div class="tcard-q-reason">推荐理由：${escapeHtml(q.reason)}</div>` : ''}
      ${controlHtml}
    </div>
  `;
}

export function renderTaskCard(card, { cardDrafts, submittingCardId, inlineStandalone = false, canSendMessage = false }) {
  if (!card) return '';
  const draft = ensureCardDraft(card, cardDrafts);
  const questions = Array.isArray(card.questions) ? card.questions : [];
  const isPending = card.status === 'pending';
  const isBusy = submittingCardId === card.id;
  const stageLabel = card.stage === 'midway' ? '中途决策确认' : '开工前确认';

  return `
    <article class="tcard ${inlineStandalone ? 'tcard-standalone' : ''} ${!isPending ? 'tcard-settled' : ''}">
      <div class="tcard-header">
        <div class="tcard-title-group">
          <div class="tcard-eyebrow">
            <span class="tcard-stage-dot ${isPending ? 'is-pending' : 'is-done'}"></span>
            <span>${escapeHtml(stageLabel)}</span>
            ${card.status === 'submitted' ? '<span class="tcard-status-tag is-done">已提交开工</span>' : ''}
            ${card.status === 'dismissed' ? '<span class="tcard-status-tag">已忽略</span>' : ''}
          </div>
          <h2 class="tcard-title">${escapeHtml(card.title || '任务需求确认')}</h2>
          ${card.summary ? `<p class="tcard-summary">${escapeHtml(card.summary)}</p>` : ''}
        </div>

        ${inlineStandalone ? `
          <button type="button" class="btn btn-ghost btn-xs" data-action="expand-full-console">
            展开完整控制台
          </button>
        ` : ''}
      </div>

      ${renderDispatchPreview(card.dispatchPreview)}

      ${questions.length > 0 ? `
        <div class="tcard-questions">
          ${questions.map((q, idx) => renderQuestion(card.id, q, idx, draft.answers, !isPending || isBusy)).join('')}
        </div>
      ` : ''}

      ${isPending ? `
        <div class="tcard-note-wrap">
          <label class="field">
            <span class="field-label">补充说明（可选）</span>
            <input
              id="tcard-note-${escapeHtml(card.id)}"
              type="text"
              class="input"
              data-tcard-note="${escapeHtml(card.id)}"
              value="${escapeHtml(draft.customNote || '')}"
              placeholder="如有额外约束或偏好，可在此补充…"
              ${isBusy ? 'disabled' : ''}
            />
          </label>
        </div>

        <div class="tcard-footer">
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            data-action="dismiss-task-card"
            data-card-id="${escapeHtml(card.id)}"
            ${isBusy ? 'disabled' : ''}
          >忽略</button>

          <div class="tcard-footer-right">
            <button
              type="button"
              class="btn btn-sm"
              data-action="submit-task-card-recommended"
              data-card-id="${escapeHtml(card.id)}"
              ${isBusy ? 'disabled' : ''}
            >${isBusy ? '提交中…' : '全部按推荐一键开工'}</button>

            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-action="submit-task-card"
              data-card-id="${escapeHtml(card.id)}"
              ${isBusy ? 'disabled' : ''}
            >${isBusy ? '提交中…' : '提交所选并开工'}</button>
          </div>
        </div>
        ${!canSendMessage ? '<div class="tcard-cap-hint">提示：当前视图不直接连接对话，提交后可在对话中继续执行。</div>' : ''}
      ` : `
        ${card.replyText ? `
          <div class="tcard-submitted-reply">
            <div class="tcard-submitted-head">
              <span>已确认方案摘要</span>
              <button type="button" class="btn btn-ghost btn-xs" data-action="copy-text" data-copy="${escapeHtml(card.replyText)}" data-copy-label="确认摘要">复制</button>
            </div>
            <pre class="tcard-reply-pre">${escapeHtml(card.replyText)}</pre>
          </div>
        ` : ''}
      `}
    </article>
  `;
}
