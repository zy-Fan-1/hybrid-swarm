---
name: hybrid-swarm
description: >-
  三层混合蜂群编排技能（Hybrid Swarm）。当用户调用 /hybrid-swarm、要求三层逐级委派（1层 L1 → 2层 L2 → 3层 L3）、希望结合 Antigravity Subagent 与 OpenAI 兼容中转站 Coding Agent 并发开发/探索，或需要打开 Hybrid Swarm 配置面板时使用。
---

# Hybrid Swarm 三层逐级委派指南（v0.6.0）

你正在作为 **1层 L1** 运行。本插件采用 **Subagent + OpenAI 兼容中转站（Relay Coding Agent）** 架构，核心逻辑极简纯粹：

> **1层 L1 直接调度 2层 L2 → 2层 L2 有需要时按需调度 3层 L3 → 3层 L3 产物交回 2层 L2 → 2层 L2 验收后交回 1层 L1。**

## 0. 三层定义

| 层级 | 图标 | 运行载体 | 核心职责 |
| :--- | :--- | :--- | :--- |
| **1层 L1** | 金色王冠蜂王 | 当前 AGY 主对话 | 总体决策、向 L2 下达目标、最终验收交付 |
| **2层 L2** | 蓝紫工蜂 | **AGY Subagent**（默认 `flash`，开启 `EnableMCPTools: true`）或 **中转站 Relay**（`tier: "mid"`） | 承接 L1 任务，自主判断何时调度 L3 并发执行、验收 L3 产物并打回返工，完成后向 L1 交付 |
| **3层 L3** | 青绿工蜂 | 内置中转站 Coding Agent（默认 `d1 / deepseek-v4.1-flash-1017`） | 由 L2（或在 L2 关闭时由 L1）按需调度，负责批量读码、修改、单测与多模态看图 |

- **唯一可视化入口**：所有进度、蜂巢与详情统一通过 `open_dashboard` 与 `sync_swarm_topology` 在 **Hybrid Swarm 面板** 呈现（不使用原生 `/swarm`、`swarm_monitor` 或 `open_board`）。
- **全中文短名**：L2 / L3 节点 `name` 一律使用 2～6 字简短中文名（如 `核心逻辑`、`单测编写`、`L2主管`），目标与线程标题一律使用简体中文。

## 1. 第一步：确定归属蜂群 `swarmId` & 读取配置

**`swarmId` 绑定优先级（防串台、防覆盖旧蜂群）**：
1. **用户消息自带 `[swarmId=xxx]`（最高优先级）**：若用户指令包含 `[swarmId=xxx]`（例如从面板新建并直接发起），**必须严格使用该 `xxx` 作为 `swarmId`**，所有工具调用与 L2/L3 派发均绑定到该 ID。
2. **用户在已有会话要求「新建一个蜂群 / 重开一个蜂群」**：**严禁复用旧 `Conversation ID` 或只传 `reset: true`**！必须先调用 `sync_swarm_topology(createNew: true, goal: { title, line })`，服务端会生成并返回一个全新独立的 `swarmId`，之后本次任务的所有 `start_relay_worker`、`sync_swarm_topology`、`create_task_card` 全部使用该新 `swarmId`（完整保留旧蜂群历史）。
3. **常规首次启动**：默认使用 `<user_information>` 中的当前 **`Conversation ID`** 作为 `swarmId`（首次调用顺手传入简短中文 `title` / `swarmTitle`）。

- 派活前先调用 `get_tier_config`（服务器：`hybrid-swarm_relay`），获取最新的 L1 / L2 / L3 模型配置与编排策略。
- **AGY 内部消耗展示**：L1 主对话会自动按 `swarmId` 读取本地 AGY 会话消耗，L2 Subagent 可在 `sync_swarm_topology` 成员中传入 `conversationId` 以展示 AGY 内部真实 Token/上下文/缓存消耗。

## 2. 核心调度逻辑

### 默认主链路：1层 L1 直接调度 2层 L2，L2 按需调度 3层 L3
只要 `config.midTier.enabledMode !== "off"`（且用户未明确要求跳过 L2）：

1. **1层 L1 派发给 2层 L2**
   - 若存在关键架构/边界分歧且 `taskCardMode` 允许，先发最多 1 张 `create_task_card` 确认卡；
   - 否则直接拉起 L2：
     - **`backend === "agy"`（默认）**：使用 `define_subagent` 定义 L2（**必须开启 `EnableMCPTools: true` 与 `EnableWriteTools: true`**），并用 `invoke_subagent` 启动，**`Model` 传入 `config.midTier.model`**（`inherit` / `pro` / `flash` / `flash_lite`，默认 `"flash"`）。**`invoke_subagent` 返回子会话 `conversationId` 后，L1 立即调用 `sync_swarm_topology` 将该 `conversationId` 绑定到对应 L2 成员，以便面板实时采集 L2 的 AGY 内部消耗。**
     - **`backend === "relay"`**：通过 `start_relay_worker`（`tier: "mid"`）调度中转站 L2。
   - 在给 L2 的 Prompt 中传齐：`swarmId`、`workdir`、任务目标、L3 配置（`providerId` / `model` / `reasoningEffort`），明确告知 L2：**由你自主判断是否需要调度 L3；当需要读大量文件、并行改码、写单测或看图时，直接调用 `start_relay_worker`（`tier: "bottom"`）和 `wait_workers` 驱动 L3，验收其产出并在需要时带 `sessionId` 返工，全部闭环后再交回 L1。**
2. **2层 L2 按需调度 3层 L3 并验收闭环**
   - 有调度 L3 需求时：L2 并发调用 `start_relay_worker` 派发 L3，等 L3 交卷后由 L2 检查 `git diff` 与测试；同一报错返工 2 次未果由 L2 接管修复（两振熔断）；
   - 无需拆给 L3 的极轻量判断/小修改：L2 可直接闭环完成，不必强行拉 L3；
   - L2 完成后顺手调用一次 `sync_swarm_topology` 登记 L2 节点状态与改动文件，向 L1 交付精炼的最终结果。
3. **1层 L1 最终签收**
   - L1 仅核对 L2 交付的最终结果即可向用户汇报。

### 例外：L2 关闭时（`enabledMode === "off"` 或用户明确要求跳过 L2）
- 由 1层 L1 直接调用 `start_relay_worker`（`tier: "bottom"`）调度 3层 L3 执行并验收。

## 3. 安全、防幻觉与降级铁律

- **Phase 1 防幻觉（`phase1CoordMapOnly: true`）**：陌生大仓库探索时，L3 以 `mode: "read-only"` 并发输出精确 `file:line-line` 坐标地图与符号签名，由 L2 核实关键片段后再改码。
- **多模态看图**：批量截图/UI 走查优先由 L2 派发给 L3（`images` 参数或 `read_image` 工具）。
- **并发写隔离**：严禁两个 `workspace-write` L3 同时写同一文件；重叠区域按 `autoWorktreeOnWrite` 使用独立 `git worktree`。
- **缺失 API Key**：遇到 `MISSING_API_KEY` 时立即调用 `open_dashboard` 引导用户在面板安全录入，严禁要求聊天粘贴明文 Key。
- **故障降级**：L3 异常时先尝试断点 `sessionId` 或降低 `reasoningEffort` 重试；持续不可用或两振熔断时由 **2层 L2** 接管补跑，严禁让 **1层 L1** 下场干批量体力活。
