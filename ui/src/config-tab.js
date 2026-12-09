// Tab 5 配置页（100% 保留 v0.2.0 全部配置能力 + v0.3.0 任务确认卡策略）

const SUBAGENT_TIER_OPTIONS = [
  { value: 'inherit', zh: 'Inherit', sub: '跟随主对话模型' },
  { value: 'pro', zh: 'Pro', sub: '强推理 · 重型' },
  { value: 'flash', zh: 'Flash', sub: '推荐 · 轻量快跑' },
  { value: 'flash_lite', zh: 'Lite', sub: '极速 · 极省' },
];

function renderSubagentTierControls(currentModel, disabled = false) {
  const active = SUBAGENT_TIER_OPTIONS.some((o) => o.value === currentModel) ? currentModel : 'flash';
  return `
    <div class="field">
      <span class="field-label">Subagent 能力档位 <span class="field-hint">具备 MCP 权限，可直接调度并验收 L3</span></span>
      <div class="segmented" role="group" aria-label="中层 Subagent 能力档位">
        ${SUBAGENT_TIER_OPTIONS.map((opt) => `
          <button
            type="button"
            class="seg-btn ${active === opt.value ? 'active' : ''}"
            data-action="set-mid-subagent"
            data-value="${opt.value}"
            ${disabled ? 'disabled' : ''}
          >
            <span>${opt.zh}</span>
            <span class="seg-sub">${opt.sub}</span>
          </button>
        `).join('')}
      </div>
      <span class="field-hint">AGY Subagent 由平台按档位路由（Inherit 100% 沿用当前对话模型）；如需精确指定模型与思考深度，可切换右侧「其他（中转站）」</span>
    </div>
  `;
}

const TASK_CARD_MODE_OPTIONS = [
  { value: 'auto', label: '自动判断（推荐）' },
  { value: 'always', label: '每次必弹' },
  { value: 'off', label: '关闭' },
];

export function renderConfigTabView(ui, helpers) {
  const {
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
  } = helpers;

  function renderAgyTierControls(tierKey, currentFullModelId, disabled = false) {
    const families = getAgyBaseModelFamilies();
    const parsed = parseAgyModelChoice(currentFullModelId, families);
    const supportedEfforts = parsed.family?.efforts || [];

    return `
      <div class="field">
        <span class="field-label">基础模型</span>
        <div class="select-wrap">
          <select
            class="select"
            data-agy-base="${tierKey}"
            ${disabled ? 'disabled' : ''}
          >
            ${parsed.isCustom ? `<option value="${escapeHtml(parsed.baseId)}" selected>${escapeHtml(parsed.baseId)} (自定义)</option>` : ''}
            ${families.map((fam) => `
              <option value="${escapeHtml(fam.baseId)}" ${fam.baseId === parsed.baseId ? 'selected' : ''}>
                ${escapeHtml(fam.label)}
              </option>
            `).join('')}
          </select>
          ${renderSelectChevron()}
        </div>
      </div>

      ${supportedEfforts.length > 0 ? `
        <div class="field">
          <span class="field-label">思考深度</span>
          <div class="segmented" role="group" aria-label="${tierKey === 'topTier' ? '顶层' : '中层'}思考深度">
            ${supportedEfforts.map((eff) => {
              const meta = AGY_EFFORT_META[eff] || { zh: eff, en: eff };
              return `
                <button
                  type="button"
                  class="seg-btn ${parsed.effort === eff ? 'active' : ''}"
                  data-action="set-agy-effort"
                  data-tier="${tierKey}"
                  data-value="${eff}"
                  ${disabled ? 'disabled' : ''}
                >
                  <span>${meta.zh}</span>
                  <span class="seg-sub">${meta.en}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}
    `;
  }

  function renderKeyStatusBadge(provider) {
    if (!provider) return '<span class="pill pill-danger">未选择中转站</span>';
    if (provider.keySource === 'stored') {
      return '<span class="pill pill-success"><span class="dot dot-success"></span>已保存本地密钥</span>';
    }
    if (provider.keySource === 'env') {
      const envName = provider.apiKeyEnv ? ` (${escapeHtml(provider.apiKeyEnv)})` : '';
      return `<span class="pill pill-info"><span class="dot dot-info"></span>环境变量${envName}</span>`;
    }
    return '<span class="pill pill-danger"><span class="dot dot-danger"></span>未配置密钥</span>';
  }

  function renderStrategySwitch(key, title, subtitle, checked) {
    return `
      <label class="switch-row">
        <div class="switch-copy">
          <span class="switch-title">${escapeHtml(title)}</span>
          <span class="switch-sub">${escapeHtml(subtitle)}</span>
        </div>
        <span class="switch">
          <input type="checkbox" data-config="${key}" ${checked ? 'checked' : ''} />
          <span class="switch-track"></span>
        </span>
      </label>
    `;
  }

  function renderTestResult(res) {
    const ok = Boolean(res.ok);
    const parts = [];
    if (res.statusCode !== undefined && res.statusCode !== null) {
      parts.push(`HTTP ${res.statusCode}`);
    }
    if (typeof res.latencyMs === 'number') {
      parts.push(`${res.latencyMs}ms`);
    }
    if (typeof res.modelsCount === 'number') {
      parts.push(`发现 ${res.modelsCount} 个模型`);
    }
    if (res.chatStatusCode !== undefined && res.chatStatusCode !== null) {
      parts.push(`Chat HTTP ${res.chatStatusCode} (${res.chatLatencyMs ?? '-'}ms)`);
    }
    const detail = res.error || res.message || (ok ? '连接成功' : '连接失败');

    return `
      <div class="test-result ${ok ? 'ok' : 'err'}">
        <strong>${ok ? '连通成功' : '连通失败'}</strong>
        ${parts.length > 0 ? `<span class="mono">${escapeHtml(parts.join(' · '))}</span>` : ''}
        <span>${escapeHtml(detail)}</span>
      </div>
    `;
  }

  function renderProviderCard(p, isActive) {
    const isTesting = ui.testingProviderIds.has(p.id);
    const testRes = ui.testResults[p.id];
    const isConfirmDelete = ui.confirmDeleteProviderId === p.id;
    const pingChat = Boolean(ui.testPingChat[p.id]);
    const ctxWindow = typeof p.contextWindow === 'number' && p.contextWindow > 0 ? p.contextWindow : 800000;
    const maxOut = typeof p.maxTokens === 'number' && p.maxTokens > 0 ? p.maxTokens : 16384;
    const supportsVision = p.supportsVision !== false;
    const maxReqImages = typeof p.maxRequestImages === 'number' && p.maxRequestImages > 0 ? p.maxRequestImages : 16;

    return `
      <article class="provider-card ${isActive ? 'active-provider' : ''}">
        <div class="provider-top">
          <div class="provider-info">
            <div class="provider-title-row">
              <span class="provider-name">${escapeHtml(p.displayName || p.id)}</span>
              <span class="pill pill-subtle pill-mono">${escapeHtml(p.id)}</span>
              ${isActive ? '<span class="pill pill-info">当前底层</span>' : ''}
              ${renderKeyStatusBadge(p)}
              <span class="pill pill-subtle pill-num" title="最大上下文窗口：${formatNumber(ctxWindow)} tokens">${escapeHtml(formatCompactTokens(ctxWindow))} 上下文</span>
              <span class="pill pill-subtle pill-num" title="单次回复最大输出：${formatNumber(maxOut)} tokens">${escapeHtml(formatCompactTokens(maxOut))} 输出</span>
              ${supportsVision ? `<span class="pill pill-subtle" title="支持多模态看图（单次最多 ${escapeHtml(maxReqImages)} 张）">多模态</span>` : ''}
            </div>
            <div class="provider-url">${escapeHtml(p.baseURL)}</div>
            <div class="provider-meta">
              <span class="mono">默认模型: ${escapeHtml(p.defaultModel || '-')}</span>
              <span>${p.supportsReasoning === false ? '不传 reasoning_effort' : '支持 reasoning_effort'}</span>
              ${Array.isArray(p.models) && p.models.length > 0 ? `<span>${p.models.length} 个模型</span>` : ''}
              ${p.apiKeyEnv ? `<span class="mono">ENV: ${escapeHtml(p.apiKeyEnv)}</span>` : ''}
            </div>
          </div>

          <div class="provider-actions">
            <label class="checkbox-inline" title="同时发送最小 /chat/completions 探测请求">
              <input type="checkbox" data-action="toggle-ping-chat" data-provider-id="${escapeHtml(p.id)}" ${pingChat ? 'checked' : ''} />
              <span>测对话</span>
            </label>
            <button
              type="button"
              class="btn btn-sm"
              data-action="test-provider"
              data-provider-id="${escapeHtml(p.id)}"
              ${isTesting ? 'disabled' : ''}
            >
              ${isTesting ? '测试中…' : '测试连通'}
            </button>
            <button
              type="button"
              class="btn btn-sm"
              data-action="edit-provider"
              data-provider-id="${escapeHtml(p.id)}"
            >编辑</button>
            ${isConfirmDelete ? `
              <button
                type="button"
                class="btn btn-danger btn-sm"
                data-action="confirm-delete-provider"
                data-provider-id="${escapeHtml(p.id)}"
              >确认删除</button>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-action="cancel-delete-provider"
              >取消</button>
            ` : `
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-action="ask-delete-provider"
                data-provider-id="${escapeHtml(p.id)}"
              >删除</button>
            `}
          </div>
        </div>

        ${testRes ? renderTestResult(testRes) : ''}
      </article>
    `;
  }

  function renderProviderForm() {
    const f = ui.providerForm;
    const isEdit = ui.providerFormMode === 'edit';
    const selectedModels = parseModelsText(f.modelsText);
    const candidateModels = getProviderDefaultModelCandidates();
    const hasCandidates = candidateModels.length > 0;
    const showManualDefault = ui.defaultModelManualMode || !hasCandidates;
    const currentDefault = (f.defaultModel || '').trim();
    const defaultInCandidates = currentDefault && candidateModels.includes(currentDefault);
    const fetchedCount = ui.fetchedModels.length;
    const selectedInFetchedCount = fetchedCount > 0
      ? ui.fetchedModels.filter((m) => selectedModels.includes(m)).length
      : 0;

    return `
      <form class="provider-form-card" id="provider-form">
        <div class="provider-form-header">
          <h3 class="provider-form-title">${isEdit ? `编辑中转站：${escapeHtml(f.id)}` : '新增 OpenAI 兼容中转站'}</h3>
          <button type="button" class="btn btn-ghost btn-xs" data-action="close-provider-form">关闭</button>
        </div>

        <div class="form-grid">
          <label class="field">
            <span class="field-label">中转站 ID <span class="field-hint">英文/数字/-/_</span></span>
            <input
              type="text"
              class="input input-mono"
              data-pform="id"
              value="${escapeHtml(f.id)}"
              placeholder="例如 custom-relay / openrouter / deepseek"
              ${isEdit ? 'readonly disabled' : ''}
              required
            />
          </label>

          <label class="field">
            <span class="field-label">显示名称</span>
            <input
              type="text"
              class="input"
              data-pform="displayName"
              value="${escapeHtml(f.displayName)}"
              placeholder="例如 OpenAI-Compatible Relay"
              required
            />
          </label>

          <label class="field field-full">
            <span class="field-label">Base URL <span class="field-hint">通常以 /v1 结尾</span></span>
            <input
              type="url"
              class="input input-mono"
              data-pform="baseURL"
              value="${escapeHtml(f.baseURL)}"
              placeholder="https://api.example.com/v1"
              required
            />
          </label>

          <div class="field field-full">
            <span class="field-label">
              <span>API Key（本机安全直存）</span>
              ${isEdit && f.hasStoredKey ? `
                <label class="checkbox-inline">
                  <input type="checkbox" data-pform="clearApiKey" ${f.clearApiKey ? 'checked' : ''} />
                  <span>清除已存本地密钥</span>
                </label>
              ` : ''}
            </span>
            <div class="input-row">
              <input
                type="${ui.showApiKeyText ? 'text' : 'password'}"
                class="input input-mono"
                data-pform="apiKey"
                value="${escapeHtml(f.apiKey)}"
                autocomplete="off"
                placeholder="留空则保留现有密钥；直存本机插件数据，不进对话上下文"
              />
              <button type="button" class="btn btn-sm" data-action="toggle-apikey-visible">
                ${ui.showApiKeyText ? '隐藏' : '显示'}
              </button>
            </div>
          </div>

          <label class="field field-full">
            <span class="field-label">环境变量名（可选）</span>
            <input
              type="text"
              class="input input-mono"
              data-pform="apiKeyEnv"
              value="${escapeHtml(f.apiKeyEnv)}"
              placeholder="例如 RELAY_API_KEY"
            />
          </label>

          <div class="field field-full">
            <span class="field-label">
              <span>模型列表 <span class="field-hint">英文逗号分隔，或一键拉取勾选</span></span>
              ${fetchedCount > 0 ? `
                <button type="button" class="btn btn-ghost btn-xs" data-action="toggle-model-picker">
                  ${ui.modelPickerOpen ? '收起列表' : `展开模型列表 (${fetchedCount})`}
                </button>
              ` : ''}
            </span>
            <div class="input-row">
              <input
                id="pform-models-text"
                type="text"
                class="input input-mono"
                data-pform="modelsText"
                value="${escapeHtml(f.modelsText)}"
                placeholder="deepseek-chat, deepseek-reasoner"
              />
              <button
                type="button"
                class="btn btn-sm"
                data-action="fetch-provider-models"
                ${ui.fetchingModels ? 'disabled' : ''}
                title="直接请求当前 Base URL 的 /models 接口，无需先保存"
              >
                ${ui.fetchingModels ? '<span class="btn-spinner" aria-hidden="true"></span>获取中…' : '获取模型'}
              </button>
            </div>
            ${ui.fetchedModelsError ? `
              <div class="model-fetch-error">${escapeHtml(ui.fetchedModelsError)}</div>
            ` : ''}
            ${ui.modelPickerOpen && fetchedCount > 0 ? `
              <div class="model-picker">
                <div class="model-picker-bar">
                  <div class="model-picker-meta">
                    <span>已获取 <strong class="mono">${fetchedCount}</strong> 个模型${typeof ui.fetchedModelsMeta?.latencyMs === 'number' ? ` · <span class="mono">${ui.fetchedModelsMeta.latencyMs}ms</span>` : ''}</span>
                    ${selectedInFetchedCount > 0 ? `<span class="pill pill-info pill-num">已选 ${selectedInFetchedCount}</span>` : ''}
                  </div>
                  <div class="model-picker-bar-actions">
                    <button type="button" class="btn btn-ghost btn-xs" data-action="select-all-filtered-models">全选当前</button>
                    ${selectedModels.length > 0 ? '<button type="button" class="btn btn-ghost btn-xs" data-action="clear-picked-models">清空</button>' : ''}
                    <button type="button" class="btn btn-ghost btn-xs" data-action="close-model-picker">收起</button>
                  </div>
                </div>
                <div class="model-picker-search">
                  <input
                    id="pform-model-search"
                    type="text"
                    class="input input-sm input-mono"
                    data-bind="pform-model-search"
                    value="${escapeHtml(ui.modelSearchQuery)}"
                    placeholder="搜索过滤模型名称…"
                    autocomplete="off"
                  />
                </div>
                <div id="pform-model-picker-list" class="model-picker-list">
                  ${renderModelPickerItemsHtml()}
                </div>
              </div>
            ` : ''}
          </div>

          <div class="field field-full">
            <span class="field-label">
              <span>默认模型</span>
              ${hasCandidates ? `
                <button type="button" class="btn btn-ghost btn-xs" data-action="toggle-pform-default-manual">
                  ${showManualDefault ? '从列表选择' : '手动输入'}
                </button>
              ` : ''}
            </span>
            ${showManualDefault ? `
              <input
                id="pform-default-model"
                type="text"
                class="input input-mono"
                data-pform="defaultModel"
                value="${escapeHtml(f.defaultModel)}"
                placeholder="deepseek-chat"
              />
            ` : `
              <div class="select-wrap">
                <select class="select input-mono" data-pform="defaultModel">
                  <option value="" ${!currentDefault ? 'selected' : ''}>自动使用列表首个模型</option>
                  ${currentDefault && !defaultInCandidates ? `
                    <option value="${escapeHtml(currentDefault)}" selected>${escapeHtml(currentDefault)} (当前)</option>
                  ` : ''}
                  ${candidateModels.map((m) => `
                    <option value="${escapeHtml(m)}" ${m === currentDefault ? 'selected' : ''}>${escapeHtml(m)}</option>
                  `).join('')}
                </select>
                ${renderSelectChevron()}
              </div>
            `}
          </div>

          <label class="field">
            <span class="field-label">最大上下文 (tokens)</span>
            <input
              type="number"
              min="4096"
              max="4000000"
              step="1"
              class="input input-mono"
              data-pform="contextWindow"
              value="${escapeHtml(f.contextWindow)}"
              placeholder="800000"
            />
            <span class="field-hint">默认 800K；达到 80% 时自动触发上下文压缩</span>
          </label>

          <label class="field">
            <span class="field-label">最大输出 (tokens)</span>
            <input
              type="number"
              min="256"
              max="256000"
              step="1"
              class="input input-mono"
              data-pform="maxTokens"
              value="${escapeHtml(f.maxTokens)}"
              placeholder="64000"
            />
            <span class="field-hint">单次回复最大输出 tokens</span>
          </label>
        </div>

        <div class="provider-form-switches">
          <label class="switch-row">
            <div class="switch-copy">
              <span class="switch-title">支持 reasoning_effort 参数</span>
              <span class="switch-sub">开启后，当思考深度设为低/高/极高时会自动随请求发送 reasoning_effort</span>
            </div>
            <span class="switch">
              <input type="checkbox" data-pform="supportsReasoning" ${f.supportsReasoning ? 'checked' : ''} />
              <span class="switch-track"></span>
            </span>
          </label>

          <div class="vision-switch-group">
            <label class="switch-row">
              <div class="switch-copy">
                <span class="switch-title">支持多模态看图</span>
                <span class="switch-sub">默认开启；允许底层工人调用 read_image 或直接传入图片分析</span>
              </div>
              <span class="switch">
                <input type="checkbox" data-pform="supportsVision" ${f.supportsVision ? 'checked' : ''} />
                <span class="switch-track"></span>
              </span>
            </label>
            ${f.supportsVision ? `
              <label class="vision-sub-row">
                <div class="vision-sub-copy">
                  <span class="vision-sub-label">单次最大图片数</span>
                  <span class="field-hint">单次请求允许附带的图片上限（1–64），默认 16</span>
                </div>
                <input
                  type="number"
                  min="1"
                  max="64"
                  step="1"
                  class="input input-mono input-compact"
                  data-pform="maxRequestImages"
                  value="${escapeHtml(f.maxRequestImages)}"
                  placeholder="16"
                />
              </label>
            ` : ''}
          </div>
        </div>

        <div class="launch-drawer-actions">
          <button type="button" class="btn btn-sm" data-action="close-provider-form">取消</button>
          <button type="submit" class="btn btn-primary btn-sm" ${ui.providerFormBusy ? 'disabled' : ''}>
            ${ui.providerFormBusy ? '保存中…' : (isEdit ? '更新中转站' : '保存中转站')}
          </button>
        </div>
      </form>
    `;
  }

  const cfg = ui.draftConfig;
  const providers = ui.serverState.providers;
  const selectedProvider = getSelectedProvider();
  const providerModels = selectedProvider && Array.isArray(selectedProvider.models)
    ? selectedProvider.models
    : [];
  const currentBottomModel = cfg.bottomTier.model || '';
  const showCustomModelInput = ui.customModelMode || providerModels.length === 0;
  const midDisabled = cfg.midTier.enabledMode === 'off';
  const midBackend = cfg.midTier.backend === 'relay' ? 'relay' : 'agy';
  const midProviderId = cfg.midTier.providerId || cfg.bottomTier.providerId || providers[0]?.id || '';
  const midProvider = providers.find((p) => p.id === midProviderId) || selectedProvider;
  const midProviderModels = midProvider && Array.isArray(midProvider.models) ? midProvider.models : [];
  const currentMidRelayModel = cfg.midTier.relayModel || '';
  const showMidCustomModel = ui.midCustomModelMode || midProviderModels.length === 0;
  const midReasoning = cfg.midTier.reasoningEffort || 'high';
  const taskCardMode = cfg.strategies.taskCardMode || 'auto';

  return `
    <div class="section">
      <div class="section-header">
        <div class="section-title-group">
          <h2 class="section-title">三层梯队配置</h2>
          <span class="section-subtitle">高阶规划由 AGY 模型负责，高吞吐探路与实操修改交给底层中转模型</span>
        </div>
      </div>

      <div class="tier-stack">
        <!-- L1 -->
        <section class="tier-card">
          <div class="tier-head">
            <div class="tier-identity">
              <div class="tier-title-line">
                <span class="diff-badge diff-l1">1层 L1</span>
              </div>
              <span class="tier-desc">当前主对话窗口，负责总体决策并直接调度 L2</span>
            </div>
            <div class="tier-head-meta">
              <span class="pill pill-subtle pill-mono">${escapeHtml(cfg.topTier.model)}</span>
            </div>
          </div>
          <div class="tier-body">
            ${renderAgyTierControls('topTier', cfg.topTier.model, false)}
          </div>
        </section>

        <!-- L2 -->
        <section class="tier-card ${midDisabled ? 'tier-dimmed' : ''}">
          <div class="tier-head">
            <div class="tier-identity">
              <div class="tier-title-line">
                <span class="diff-badge diff-l2">2层 L2</span>
              </div>
              <span class="tier-desc">由 L1 调度，具备 MCP 权限，有需要时自主调度并验收 L3</span>
            </div>
            <div class="tier-head-meta">
              <span class="pill pill-subtle pill-mono">${midDisabled
                ? '已关闭'
                : midBackend === 'relay'
                  ? escapeHtml(currentMidRelayModel || cfg.bottomTier.model || '中转站模型')
                  : escapeHtml(cfg.midTier.model || 'flash')}</span>
            </div>
          </div>
          <div class="tier-body">
            <div class="tier-body tier-body-dimmable">
              <div class="field">
                <span class="field-label">模型来源</span>
                <div class="segmented segmented-compact" role="group" aria-label="中层模型来源">
                  <button
                    type="button"
                    class="seg-btn ${midBackend === 'agy' ? 'active' : ''}"
                    data-action="set-mid-backend"
                    data-value="agy"
                    ${midDisabled ? 'disabled' : ''}
                  >AGY Subagent</button>
                  <button
                    type="button"
                    class="seg-btn ${midBackend === 'relay' ? 'active' : ''}"
                    data-action="set-mid-backend"
                    data-value="relay"
                    ${midDisabled ? 'disabled' : ''}
                  >其他（中转站）</button>
                </div>
              </div>

              ${midBackend === 'agy' ? renderSubagentTierControls(cfg.midTier.model, midDisabled) : `
                <div class="form-grid">
                  <div class="field">
                    <span class="field-label">中转站 Provider</span>
                    <div class="select-wrap">
                      <select class="select" data-config="midTier.providerId" ${midDisabled ? 'disabled' : ''}>
                        ${providers.length === 0
                          ? '<option value="">请先在下方新增中转站</option>'
                          : providers.map((p) => `
                            <option value="${escapeHtml(p.id)}" ${p.id === midProviderId ? 'selected' : ''}>
                              ${escapeHtml(p.displayName)} (${escapeHtml(p.id)})
                            </option>
                          `).join('')}
                      </select>
                      ${renderSelectChevron()}
                    </div>
                  </div>

                  <div class="field">
                    <span class="field-label">
                      <span>中层模型</span>
                      ${midProviderModels.length > 0 ? `
                        <button type="button" class="btn btn-ghost btn-xs" data-action="toggle-mid-custom-model" ${midDisabled ? 'disabled' : ''}>
                          ${showMidCustomModel ? '从列表选择' : '自定义输入'}
                        </button>
                      ` : ''}
                    </span>
                    ${showMidCustomModel ? `
                      <input
                        type="text"
                        class="input input-mono"
                        data-config="midTier.relayModel"
                        value="${escapeHtml(currentMidRelayModel)}"
                        placeholder="留空则跟随底层模型"
                        ${midDisabled ? 'disabled' : ''}
                      />
                    ` : `
                      <div class="select-wrap">
                        <select class="select input-mono" data-config="midTier.relayModel" ${midDisabled ? 'disabled' : ''}>
                          <option value="" ${!currentMidRelayModel ? 'selected' : ''}>跟随底层 (${escapeHtml(cfg.bottomTier.model || '-')})</option>
                          ${midProviderModels.map((m) => `
                            <option value="${escapeHtml(m)}" ${m === currentMidRelayModel ? 'selected' : ''}>${escapeHtml(m)}</option>
                          `).join('')}
                        </select>
                        ${renderSelectChevron()}
                      </div>
                    `}
                  </div>
                </div>

                <div class="field">
                  <span class="field-label">思考深度 <span class="field-hint mono">reasoning_effort</span></span>
                  <div class="segmented" role="group" aria-label="中层中转站思考深度">
                    ${REASONING_OPTIONS.map((opt) => `
                      <button
                        type="button"
                        class="seg-btn ${midReasoning === opt.value ? 'active' : ''}"
                        data-action="set-mid-reasoning"
                        data-value="${opt.value}"
                        ${midDisabled ? 'disabled' : ''}
                      >
                        <span>${opt.zh}</span>
                        <span class="seg-sub">${opt.en}</span>
                      </button>
                    `).join('')}
                  </div>
                </div>
              `}
            </div>
            <div class="tier-divider"></div>
            <div class="field">
              <span class="field-label">中层启用策略</span>
              <div class="segmented segmented-compact" role="group" aria-label="中层启用模式">
                ${MID_MODE_OPTIONS.map((opt) => `
                  <button
                    type="button"
                    class="seg-btn ${cfg.midTier.enabledMode === opt.value ? 'active' : ''}"
                    data-action="set-mid-mode"
                    data-value="${opt.value}"
                  >${opt.label}</button>
                `).join('')}
              </div>
            </div>
          </div>
        </section>

        <!-- L3 -->
        <section class="tier-card">
          <div class="tier-head">
            <div class="tier-identity">
              <div class="tier-title-line">
                <span class="diff-badge diff-l3">3层 L3</span>
              </div>
              <span class="tier-desc">内置 OpenAI 兼容中转站 Coding Agent，由 L2 按需调度执行</span>
            </div>
            <div class="tier-head-meta">
              ${selectedProvider ? renderKeyStatusBadge(selectedProvider) : ''}
            </div>
          </div>

          <div class="tier-body">
            <div class="form-grid">
              <div class="field">
                <span class="field-label">中转站 Provider</span>
                <div class="select-wrap">
                  <select class="select" data-config="bottomTier.providerId">
                    ${providers.length === 0
                      ? '<option value="">请先在下方新增中转站</option>'
                      : providers.map((p) => `
                        <option value="${escapeHtml(p.id)}" ${p.id === cfg.bottomTier.providerId ? 'selected' : ''}>
                          ${escapeHtml(p.displayName)} (${escapeHtml(p.id)})
                        </option>
                      `).join('')}
                  </select>
                  ${renderSelectChevron()}
                </div>
              </div>

              <div class="field">
                <span class="field-label">
                  <span>底层模型</span>
                  ${providerModels.length > 0 ? `
                    <button type="button" class="btn btn-ghost btn-xs" data-action="toggle-custom-model">
                      ${showCustomModelInput ? '从列表选择' : '自定义输入'}
                    </button>
                  ` : ''}
                </span>
                ${showCustomModelInput ? `
                  <input
                    id="bottom-model-input"
                    type="text"
                    class="input input-mono"
                    data-config="bottomTier.model"
                    value="${escapeHtml(currentBottomModel)}"
                    placeholder="例如 deepseek-chat"
                  />
                ` : `
                  <div class="select-wrap">
                    <select class="select input-mono" data-config="bottomTier.model">
                      ${providerModels.map((m) => `
                        <option value="${escapeHtml(m)}" ${m === currentBottomModel ? 'selected' : ''}>${escapeHtml(m)}</option>
                      `).join('')}
                    </select>
                    ${renderSelectChevron()}
                  </div>
                `}
              </div>
            </div>

            <div class="field">
              <span class="field-label">
                <span>思考深度 <span class="field-hint mono">reasoning_effort</span></span>
                ${selectedProvider && selectedProvider.supportsReasoning === false
                  ? '<span class="field-hint">当前中转站已标记不支持</span>'
                  : ''}
              </span>
              <div class="segmented" role="group" aria-label="底层思考深度">
                ${REASONING_OPTIONS.map((opt) => `
                  <button
                    type="button"
                    class="seg-btn ${cfg.bottomTier.reasoningEffort === opt.value ? 'active' : ''}"
                    data-action="set-reasoning"
                    data-value="${opt.value}"
                  >
                    <span>${opt.zh}</span>
                    <span class="seg-sub">${opt.en}</span>
                  </button>
                `).join('')}
              </div>
            </div>

            <div class="tier-divider"></div>

            <div class="field">
              <span class="field-label">默认执行模式</span>
              <div class="segmented segmented-compact" role="group" aria-label="默认执行模式">
                ${WORKER_MODE_OPTIONS.map((opt) => `
                  <button
                    type="button"
                    class="seg-btn ${cfg.bottomTier.defaultMode === opt.value ? 'active' : ''}"
                    data-action="set-default-mode"
                    data-value="${opt.value}"
                  >${opt.label}</button>
                `).join('')}
              </div>
            </div>

            <div class="form-grid">
              <label class="field">
                <span class="field-label">最大并发工人数</span>
                <input
                  type="number"
                  min="1"
                  max="16"
                  step="1"
                  class="input input-mono"
                  data-config="bottomTier.maxConcurrency"
                  value="${escapeHtml(cfg.bottomTier.maxConcurrency)}"
                />
                <span class="field-hint">同时并行运行的底层中转工人数上限，默认 4</span>
              </label>

              <label class="field">
                <span class="field-label">单任务最大步数</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  class="input input-mono"
                  data-config="bottomTier.maxSteps"
                  value="${escapeHtml(cfg.bottomTier.maxSteps)}"
                />
                <span class="field-hint">防死循环熔断上限：底层每调一次工具（读/改/跑命令）算 1 步，默认 20</span>
              </label>
            </div>
          </div>
        </section>
      </div>

      <!-- 编排策略（含 v0.3.0 任务确认卡策略） -->
      <section class="card">
        <div class="section-header" style="margin-bottom:8px;">
          <div class="section-title-group">
            <h3 class="section-title">编排策略</h3>
          </div>
        </div>

        <div class="field" style="margin-bottom:12px;">
          <span class="field-label">任务确认卡策略</span>
          <div class="segmented segmented-wide" role="group" aria-label="任务确认卡策略">
            ${TASK_CARD_MODE_OPTIONS.map((opt) => `
              <button
                type="button"
                class="seg-btn ${taskCardMode === opt.value ? 'active' : ''}"
                data-action="set-task-card-mode"
                data-value="${opt.value}"
              >${opt.label}</button>
            `).join('')}
          </div>
          <span class="field-hint">自动判断：简单明确任务直接开工，仅在大型复杂任务存在架构/边界分歧时弹出 1–4 题确认卡</span>
        </div>

        <div class="tier-divider" style="margin-bottom:6px;"></div>

        <div class="switch-list">
          ${renderStrategySwitch(
            'strategies.phase1CoordMapOnly',
            '第一阶段大仓库仅输出 file:line 坐标地图，核心原文由上层亲读',
            '防止底层总结产生幻觉：探路阶段强制输出可核验文件路径与行号范围',
            cfg.strategies.phase1CoordMapOnly
          )}
          ${renderStrategySwitch(
            'strategies.autoWorktreeOnWrite',
            '多任务并行改代码自动使用 git worktree 隔离',
            '并行写入涉及重叠区域时隔离工作副本，避免多工人互相覆盖改动',
            cfg.strategies.autoWorktreeOnWrite
          )}
          ${renderStrategySwitch(
            'strategies.skipMidTierForSmallTasks',
            '极简小任务跳过 L2 中层，直接 L1 → L3 → L1 执行',
            'L2 中层处于「智能按复杂度」时生效，避免小活多一道中转损耗',
            cfg.strategies.skipMidTierForSmallTasks
          )}
        </div>
      </section>

      <!-- Save Bar -->
      <div class="save-bar ${ui.isConfigDirty ? 'dirty' : ''}">
        <div class="save-status">
          ${ui.isConfigDirty
            ? '<span class="dot dot-warning"></span><span>有未保存的更改，保存后立即同步到插件配置</span>'
            : '<span class="dot dot-success"></span><span>配置已同步，/hybrid-swarm 将按当前梯队执行</span>'}
        </div>
        <div class="save-actions">
          ${ui.isConfigDirty ? '<button type="button" class="btn btn-sm" data-action="reset-config">还原</button>' : ''}
          <button type="button" class="btn btn-primary btn-sm" data-action="save-config" ${ui.savingConfig ? 'disabled' : ''}>
            ${ui.savingConfig ? '保存中…' : '保存配置'}
          </button>
        </div>
      </div>

      <!-- Relay Providers Management -->
      <section class="section" style="margin-top:4px;">
        <div class="section-header">
          <div class="section-title-group">
            <h2 class="section-title">中转站管理</h2>
            <span class="section-subtitle">OpenAI 兼容接口 · 密钥仅存本机插件数据，绝不进入对话上下文</span>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="open-add-provider">
            + 新增中转站
          </button>
        </div>

        ${ui.providerFormOpen ? renderProviderForm() : ''}

        <div class="provider-list">
          ${providers.length === 0 ? `
            <div class="empty-state">
              <div class="empty-state-title">尚未配置任何中转站</div>
              <div class="empty-state-desc">点击右上角「+ 新增中转站」添加任意 OpenAI 兼容 API（如本地路由、DeepSeek、OpenRouter 等）。</div>
            </div>
          ` : providers.map((p) => renderProviderCard(p, p.id === cfg.bottomTier.providerId)).join('')}
        </div>
      </section>
    </div>
  `;
}
