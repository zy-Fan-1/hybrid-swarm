<#
.SYNOPSIS
  Hybrid Swarm 一键构建、全量验证、脱敏扫描与本地插件目录同步脚本（Windows PowerShell 5.1 兼容）
.DESCRIPTION
  以当前 Git 仓库为唯一开发源：
  1. 重新打包前端单文件 ui/dist/app.html
  2. 对 server/*.mjs 与 ui/src/*.js 进行 Node 语法校验
  3. 运行核心逻辑与渲染回归自检（Member -> Runs[]、threadId、空线程剔除、edit_file 批量原子编辑、2x2 成员详情单/多轮渲染）
  4. 执行敏感信息与个人路径扫描
  5. 同步纯净运行时文件至本地插件目录（严格保留目标目录的 .data/ 与 node_modules/）
#>
param(
  [switch]$SkipSync,
  [string]$TargetDir = (Join-Path $env:USERPROFILE ".gemini\config\plugins\hybrid-swarm")
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "=== [1/5] 构建前端单文件 ui/dist/app.html ===" -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "ui")
try {
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "前端构建失败 (exit=$LASTEXITCODE)" }
} finally {
  Pop-Location
}

Write-Host "`n=== [2/5] 前后端 JS/MJS 语法检查 ===" -ForegroundColor Cyan
$SyntaxFiles = @(
  "server\index.mjs",
  "server\store.mjs",
  "server\agent.mjs",
  "server\workspace-tools.mjs",
  "ui\src\app.js",
  "ui\src\member-detail.js",
  "ui\src\graph.js",
  "ui\src\bees.js",
  "ui\src\labels.js",
  "ui\src\config-tab.js",
  "ui\src\task-card.js"
)
foreach ($rel in $SyntaxFiles) {
  $full = Join-Path $RepoRoot $rel
  if (Test-Path $full) {
    node --check $full
    if ($LASTEXITCODE -ne 0) { throw "语法检查失败: $rel" }
  }
}
Write-Host "全部 $($SyntaxFiles.Count) 个源码文件语法校验通过。" -ForegroundColor Green

Write-Host "`n=== [3/5] 核心引擎、存储聚合与 UI 渲染回归测试 ===" -ForegroundColor Cyan
$VerifyScript = @'
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.argv[2];
const { HybridSwarmStore } = await import(pathToFileURL(path.join(root, "server/store.mjs")).href);
const { executeWorkspaceTool } = await import(pathToFileURL(path.join(root, "server/workspace-tools.mjs")).href);
const { renderMemberDetailView } = await import(pathToFileURL(path.join(root, "ui/src/member-detail.js")).href);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hs-verify-"));
try {
  // 1) edit_file 原子批量编辑与 fileStats 统计
  const sampleFile = path.join(tmpDir, "demo.js");
  fs.writeFileSync(sampleFile, "const a = 1;\nconst b = 2;\nconst c = 3;\n", "utf8");
  const touched = new Set();
  const stats = new Map();
  const batchRes = await executeWorkspaceTool({
    mode: "workspace-write",
    workdir: tmpDir,
    toolName: "edit_file",
    args: {
      path: "demo.js",
      edits: [
        { target: "const a = 1;", replacement: "const a = 10;\nconst a2 = 11;" },
        { target: "const c = 3;", replacement: "const c = 30;" },
      ],
    },
    modifiedFiles: touched,
    fileStats: stats,
  });
  assert.ok(String(batchRes).includes("Successfully applied 2 edits"), "批量 edit_file 应成功");
  const updatedText = fs.readFileSync(sampleFile, "utf8");
  assert.ok(updatedText.includes("const a = 10;\nconst a2 = 11;"));
  assert.ok(updatedText.includes("const c = 30;"));
  assert.equal(stats.get("demo.js").added, 1);
  assert.equal(stats.get("demo.js").removed, 0);

  // 原子失败回滚测试
  let batchThrew = false;
  try {
    await executeWorkspaceTool({
      mode: "workspace-write",
      workdir: tmpDir,
      toolName: "edit_file",
      args: {
        path: "demo.js",
        edits: [
          { target: "const b = 2;", replacement: "const b = 20;" },
          { target: "NOT_EXIST_TEXT", replacement: "X" },
        ],
      },
      modifiedFiles: touched,
      fileStats: stats,
    });
  } catch {
    batchThrew = true;
  }
  assert.equal(batchThrew, true, "存在未匹配项时应抛出错误并整体中止");
  assert.ok(fs.readFileSync(sampleFile, "utf8").includes("const b = 2;"), "失败时不应部分写入");

  // 2) Store Member -> Runs[] 聚合、threadId 绑定、剔除空线程与不强造"其他"桶
  const dataDir = path.join(tmpDir, "data");
  const store = new HybridSwarmStore(dataDir);
  const swarmId = "verify-swarm-v05";
  store.syncTopology({
    swarmId,
    goal: { title: "验收测试蜂群", line: "验证轮次聚合与线程分组" },
    threads: [
      { id: "t_core", title: "核心模块", goal: "实现核心逻辑", difficulty: "L1" },
      { id: "t_empty", title: "空壳占位线程", goal: "不应显示", difficulty: "L1" },
    ],
  });

  store.addWorker({
    id: "w_run1",
    swarmId,
    threadId: "t_core",
    name: "核心逻辑",
    task: "第一轮实现",
    status: "error",
    mode: "workspace-write",
    providerId: "d1",
    model: "deepseek-v4.1-flash-1017",
    reasoningEffort: "high",
    workdir: tmpDir,
    sessionId: "sess-1",
    startedAt: "2026-12-09T01:00:00.000Z",
    finishedAt: "2026-12-09T01:01:00.000Z",
    elapsedMs: 60000,
    steps: 4,
    maxSteps: 20,
    contextWindow: 800000,
    lastPromptTokens: 20000,
    usage: { promptTokens: 20000, completionTokens: 2000, totalTokens: 22000 },
    modifiedFiles: ["a.js"],
    fileStats: [{ path: "a.js", added: 10, removed: 2 }],
    finalOutput: "",
    error: "首轮单测未过",
    trace: [],
  });
  store.addWorker({
    id: "w_run2",
    swarmId,
    threadId: "t_core",
    name: "核心逻辑",
    task: "第二轮返工修复",
    status: "done",
    mode: "workspace-write",
    providerId: "d1",
    model: "deepseek-v4.1-flash-1017",
    reasoningEffort: "high",
    workdir: tmpDir,
    sessionId: "sess-1",
    startedAt: "2026-12-09T01:02:00.000Z",
    finishedAt: "2026-12-09T01:03:00.000Z",
    elapsedMs: 60000,
    steps: 3,
    maxSteps: 20,
    contextWindow: 800000,
    lastPromptTokens: 28000,
    usage: { promptTokens: 28000, completionTokens: 3000, totalTokens: 31000 },
    modifiedFiles: ["a.js", "b.js"],
    fileStats: [{ path: "a.js", added: 5, removed: 1 }, { path: "b.js", added: 12, removed: 0 }],
    contextStats: { preFoldPeakTokens: 60000, foldedCount: 4 },
    finalOutput: "修复完成并通过测试",
    error: null,
    trace: [],
  });
  store.addWorker({
    id: "w_unassigned",
    swarmId,
    name: "单测编写",
    task: "补充单测",
    status: "done",
    mode: "workspace-write",
    providerId: "d1",
    model: "deepseek-v4.1-flash-1017",
    reasoningEffort: "high",
    workdir: tmpDir,
    sessionId: "sess-2",
    startedAt: "2026-12-09T01:04:00.000Z",
    finishedAt: "2026-12-09T01:05:00.000Z",
    elapsedMs: 45000,
    steps: 2,
    maxSteps: 20,
    contextWindow: 800000,
    lastPromptTokens: 15000,
    usage: { promptTokens: 15000, completionTokens: 1000, totalTokens: 16000 },
    modifiedFiles: ["test.js"],
    fileStats: [{ path: "test.js", added: 30, removed: 0 }],
    finalOutput: "测试全绿",
    error: null,
    trace: [],
  });

  const view = store.getSwarmView(swarmId);
  const bottomList = view.members.filter((m) => m.tier === "bottom");
  assert.equal(bottomList.length, 2, "同名两轮运行应聚合为 1 个成员，共 2 个底层成员");
  const coreMember = bottomList.find((m) => m.name === "核心逻辑");
  assert.equal(coreMember.runCount, 2);
  assert.equal(coreMember.runs.length, 2);
  assert.equal(coreMember.runs[0].id, "w_run1");
  assert.equal(coreMember.runs[1].id, "w_run2");
  assert.equal(coreMember.status, "done");
  assert.equal(coreMember.totalUsage.totalTokens, 53000);
  assert.equal(coreMember.threadId, "t_core");

  assert.equal(view.threads.some((t) => t.id === "t_empty"), false, "0 成员空壳线程应被剔除");
  assert.equal(view.threads.some((t) => t.title === "其他"), false, "<= 6 成员时不应强造'其他'桶");
  assert.equal(view.threads.some((t) => t.title === "单测编写"), true, "未分配成员应自动独立成线程");

  // 3) 2x2 成员详情渲染（含多轮切换条）
  const htmlLatest = renderMemberDetailView(coreMember.id, {
    ui: { serverState: { swarmView: view, workers: [] }, selectedRunByMember: {}, hostCapabilities: { message: true } },
    STATUS_META: { done: { label: "已完成", cls: "pill-success" }, error: { label: "出错", cls: "pill-danger" } },
    findMemberByIdOrName: () => coreMember,
    findWorkerForMember: () => null,
  });
  assert.ok(htmlLatest.includes("md-run-bar"), "多轮成员应渲染轮次切换条");
  assert.ok(htmlLatest.includes("第 1 轮") && htmlLatest.includes("第 2 轮"));
  assert.ok(htmlLatest.includes("上下文用量") && htmlLatest.includes("Token 用量") && htmlLatest.includes("改动文件") && htmlLatest.includes("工具轨迹"));

  const htmlRun1 = renderMemberDetailView(coreMember.id, {
    ui: { serverState: { swarmView: view, workers: [] }, selectedRunByMember: { [coreMember.id]: "w_run1" }, hostCapabilities: { message: true } },
    STATUS_META: { done: { label: "已完成", cls: "pill-success" }, error: { label: "出错", cls: "pill-danger" } },
    findMemberByIdOrName: () => coreMember,
    findWorkerForMember: () => null,
  });
  assert.ok(htmlRun1.includes("首轮单测未过"), "切到第 1 轮后应显示该轮错误信息");

  const singleMember = bottomList.find((m) => m.name === "单测编写");
  const htmlSingle = renderMemberDetailView(singleMember.id, {
    ui: { serverState: { swarmView: view, workers: [] }, selectedRunByMember: {}, hostCapabilities: { message: true } },
    STATUS_META: { done: { label: "已完成", cls: "pill-success" } },
    findMemberByIdOrName: () => singleMember,
    findWorkerForMember: () => null,
  });
  assert.equal(htmlSingle.includes("md-run-bar"), false, "单轮成员不应渲染轮次切换条");

  console.log("ALL_VERIFY_ASSERTIONS_PASSED (12/12)");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
'@
$VerifyPath = Join-Path $env:TEMP "hybrid_swarm_verify_v05.mjs"
Set-Content -Path $VerifyPath -Value $VerifyScript -Encoding UTF8
try {
  node $VerifyPath $RepoRoot
  if ($LASTEXITCODE -ne 0) { throw "回归验证未通过 (exit=$LASTEXITCODE)" }
} finally {
  Remove-Item -Path $VerifyPath -Force -ErrorAction SilentlyContinue
}

Write-Host "`n=== [4/5] 仓库脱敏与隐私扫描 ===" -ForegroundColor Cyan
$SensitivePatterns = @("sk-[A-Za-z0-9]{20,}", "C:\\Users\\[0-9a-zA-Z._-]+\\\.gemini")
$TrackedFiles = git -C $RepoRoot ls-files
$Leaks = @()
foreach ($f in $TrackedFiles) {
  if ($f -match "(^|/)\.data/" -or $f -match "(^|/)secrets\.json$") {
    $Leaks += "禁止追踪敏感运行数据文件: $f"
    continue
  }
  if ($f -like "ui/dist/*" -or $f -like "scripts/*") { continue }
  $full = Join-Path $RepoRoot $f
  if (-not (Test-Path $full)) { continue }
  $raw = Get-Content -Path $full -Raw -ErrorAction SilentlyContinue
  if (-not $raw) { continue }
  foreach ($pat in $SensitivePatterns) {
    if ($raw -match $pat) {
      $Leaks += "$f 命中敏感模式: $pat"
    }
  }
}
if ($Leaks.Count -gt 0) {
  $Leaks | ForEach-Object { Write-Warning $_ }
  throw "发现疑似敏感信息，已中断部署！"
}
Write-Host "脱敏扫描通过：无 API Key、无硬编码个人路径、无 .data 追踪文件。" -ForegroundColor Green

if ($SkipSync) {
  Write-Host "`n已指定 -SkipSync，跳过同步至本地插件目录。" -ForegroundColor Yellow
  exit 0
}

Write-Host "`n=== [5/5] 同步纯净代码至本地运行时插件目录 ===" -ForegroundColor Cyan
Write-Host "目标目录: $TargetDir"
if (-not (Test-Path $TargetDir)) {
  New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
}

$SyncFiles = @(
  "plugin.json",
  "README.md",
  "LICENSE",
  "assets\logo.svg",
  "skills\hybrid-swarm\SKILL.md",
  "server\index.mjs",
  "server\store.mjs",
  "server\agent.mjs",
  "server\workspace-tools.mjs",
  "server\package.json",
  "ui\dist\app.html",
  "ui\src\app.js",
  "ui\src\member-detail.js",
  "ui\src\graph.js",
  "ui\src\bees.js",
  "ui\src\labels.js",
  "ui\src\config-tab.js",
  "ui\src\task-card.js",
  "ui\src\styles.css",
  "ui\src\index.html",
  "ui\build.mjs",
  "ui\package.json"
)
# 也同步 .mcp.json（如果仓库中存在）
if (Test-Path (Join-Path $RepoRoot ".mcp.json")) {
  $SyncFiles += ".mcp.json"
}

foreach ($rel in $SyncFiles) {
  $src = Join-Path $RepoRoot $rel
  if (-not (Test-Path $src)) { continue }
  $dst = Join-Path $TargetDir $rel
  $dstDir = Split-Path -Parent $dst
  if (-not (Test-Path $dstDir)) {
    New-Item -ItemType Directory -Path $dstDir -Force | Out-Null
  }
  Copy-Item -Path $src -Destination $dst -Force
}

Write-Host "已同步 $($SyncFiles.Count) 个运行时文件，目标目录中的 .data/ 配置与密钥完好保留。" -ForegroundColor Green
Write-Host "`n=== Hybrid Swarm 部署与验证全部完成 ===" -ForegroundColor Green
