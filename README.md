# Hybrid Swarm（三层混合蜂群编排插件 v0.4.0）

**Hybrid Swarm** 是一款将 Antigravity 原生 `/swarm` 能力与自定义 OpenAI 兼容中转站（Relay Coding Agent）深度融合的三层混合编排插件。它内置仿原生 Swarm 极简中文可视化控制台与交互式任务确认卡，帮助你用最省配额的方式完成大型代码库探索、重构与并发开发。

## v0.4.0 核心亮点

- **按会话自动隔离的多蜂群 + 新会话引导页**：每个对话拥有独立 `swarmId` 蜂群空间、工作历史与任务确认卡，新会话打开面板直达干净的「新建蜂群」引导页，支持顶栏一键切换、新建或删除历史蜂群；三层模型与中转站 API Key 全局共享不重复配置。
- **一键拉取远端模型列表**：中转站新增/编辑表单支持填写 Base URL 与 API Key 后直接点击「获取模型」（无需先保存），自动兼容 `/models` 与 `/v1/models`，并提供可搜索多选列表及联动默认模型下拉框。
- **仿原生 Swarm 极简中文 5 Tab 控制台**：提供 **`概览` / `动态` / `成员` / `关系图` / `配置`** 五大视图，适配明暗双主题与窄侧边栏/全屏宽屏，采用 1px 极细分割线与低饱和状态色。
- **原创像素风小蜜蜂角色与蜂巢 / 关系图回放**：用 `L3 金色王冠蜂王`、`L2 蓝紫工蜂`、`L1 青绿工蜂` 区分三层；支持 **蜂巢视图** 与 **提及图视图** 切换、时间轴匀速回放（`1× / 2×`）及画布缩放复位。
- **二层钻取详情页**：点击任意成员头像、列表项、蜂巢节点或线程卡，即可进入二层详情页查看 `L1/L2/L3` 难度、上下文使用率与压缩统计、Token 用量、修改文件清单、完整工具调用时间线，并支持一键**中止任务**或带 `sessionId` **续聊返工**。
- **L1 / L2 / L3 难度分级省额路由 + 两振熔断**：
  - **L1 常规/轻量活**：100% 优先派发给底层中转站模型（纯 L1 任务不开启原生 `/swarm` 与 `monitor`）；
  - **L2 复杂模块/Diff 审查**：按需拉起中层原生 Swarm（`gemini-4-hydrogen-high`）；底层同一报错返工 2 次未果自动两振熔断升级中层接管；
  - **L3 核心架构与签收**：顶层（`gemini-4-neon-high`）专注规划、精读核心源码与最终拍板。
- **智能「任务需求确认卡」**：支持 `自动判断（推荐）` / `每次必弹` / `关闭` 三种模式；大任务存在关键架构/边界分歧时在对话流内嵌弹出 1～4 题确认卡（每题附推荐默认值与理由 + 梯队预览），支持**一键按推荐开工**或提交自定义选择。

## 安装与部署

1. 克隆本仓库或下载 Release 源码包至本机 Antigravity 插件目录：
   - Windows: `%USERPROFILE%\.gemini\config\plugins\hybrid-swarm`
   - macOS / Linux: `~/.gemini/config/plugins/hybrid-swarm`
2. 安装 MCP Server 依赖（Node.js >= 20）：
   ```bash
   cd ~/.gemini/config/plugins/hybrid-swarm/server
   npm install
   ```
   > `ui/dist/app.html` 已预打包为单文件 HTML；如需二次修改前端 UI，可在 `ui/` 目录执行 `npm install && node build.mjs`。
3. 在 Antigravity 的 **Customizations（自定义）** 中确认已启用 **Hybrid Swarm**，打开 **Hybrid Swarm** 面板进入「模型与中转站配置」填入你的 OpenAI 兼容中转站地址与 API Key（支持一键「获取模型」和「测试连通」）。

## 三层架构分工

1. **顶层（Top Tier — L3 架构规划与最终签收）**
   - 默认模型：`gemini-4-neon-high`
   - 负责拆解需求、精读核心 3～5 段源码、把控架构边界与最终验收，不浪费高阶配额做批量读文件或机械修改。
2. **中层（Middle Tier — L2 疑难模块与 Diff 验收）**
   - 默认模型：`gemini-4-hydrogen-high`（基于原生 Swarm Worker）
   - 负责复杂并发/状态机开发及对底层产出的 `git diff` / 测试审查。支持设为 `auto`（小任务自动跳过中层，直接走 Top + Bottom 省配额模式）、`always` 或 `never`。
3. **底层（Bottom Tier — L1 批量探索、常规实现与测试）**
   - 默认示例：`custom-relay` 中转站 / `deepseek-chat`（思考深度默认 `high`，可在配置面板替换为任意模型）
   - 通过内置 MCP 服务 `hybrid-swarm_relay` 驱动，支持任意 OpenAI 兼容 `/v1/chat/completions` 接口，可对单个子任务按需切换思考深度（`off` / `low` / `high` / `max`）。
   - **默认上下文与输出配额**：收录模型默认配置 `800K` 上下文窗口（`contextWindow`）与自定义最大输出 Token（`maxOutputTokens`）。
   - **默认多模态视觉支持**：默认开启 `supportsVision: true`，支持通过 `start_relay_worker` 的 `images` 参数传入图片路径，或由底层 Worker 自主调用只读工具 `read_image` 处理批量截图、拼图与 UI 走查。

## 快速使用

- **在对话中直接触发**：输入 `/hybrid-swarm` 并描述你的开发、重构或探索任务。
- **打开可视化控制台**：对助手说「打开 Hybrid Swarm 配置面板」，即可通过 `open_dashboard` 唤起控制台，在 **概览 / 动态 / 成员 / 关系图 / 配置** 间切换，管理：
  - 三层各自的模型名称（基础模型 + 思考深度分段选择）与中层触发策略；
  - 多个 OpenAI 兼容中转站（Base URL、模型列表、API Key、上下文窗口与多模态开关）；
  - 底层思考深度（Reasoning Effort）与策略开关（任务确认卡策略、Phase 1 仅输出精确坐标地图防幻觉、并发写入自动 `git worktree` 隔离等）。

## API Key 安全说明

- 所有中转站 API Key 均在插件配置面板内直接保存至插件本地数据目录（`${PLUGIN_DATA}`），**不会**写入对话历史，也**不会**在工具返回中回显明文。
- 若运行底层任务时提示 `MISSING_API_KEY`，助手会自动打开配置面板供你安全录入。

## 与原生 `/swarm` 的关系

- `Hybrid Swarm` 完整集成并遵守原生 `/swarm` 协议（消息板、监控、面板展示、Worktree/Share 隔离），并要求原生中文任务/线程标题统一使用简体中文。
- **低成本 `monitor` 规则**：启用原生 `swarm_monitor` 时必须显式指定低成本模型（统一使用 `gemini-4-hydrogen-low`，备选 `gemini-4-hydrogen-medium`），禁止省略 `model` 参数以免继承顶层高阶模型空耗配额；纯 L1 简单任务或不需要监控时严禁开启 `monitor`。

## 引擎可靠性与故障降级特性

- **SSE 流式与双层上下文防爆**：底层引擎采用 SSE 流式请求防止 30s 超时，支持多轮 `reasoning_content` 原样回传；内置双层上下文保护（早期工具输出与旧图零成本折叠 + 触及 `80%` `contextWindow` 自动 LLM 压缩）。
- **失败断点续跑与两振阶梯降级**：底层任务中途失败时仍会保留断点 `sessionId` 供重试或降低 `reasoningEffort` 续跑；同一报错返工 2 次未果或底层持续不可用时，触发两振熔断并阶梯降级由中层原生 Swarm Worker（`gemini-4-hydrogen-high` / `gemini-4-hydrogen-medium`）接管补跑，绝不让顶层下场批量读文件或吞多张高清大图。
