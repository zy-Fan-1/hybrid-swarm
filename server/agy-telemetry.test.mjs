import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  summarizeGenerations,
  decodeFields,
  readAgyConversationTelemetry,
  readAgyQuotaSnapshot,
} from "./agy-telemetry.mjs";

// ---------------------------------------------------------------------------
// 极简 Protobuf 编码辅助（仅测试用）
// ---------------------------------------------------------------------------
function encVarint(value) {
  let n = BigInt(value);
  const bytes = [];
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n > 0n) b |= 0x80;
    bytes.push(b);
  } while (n > 0n);
  return Buffer.from(bytes);
}
function tag(field, wire) {
  return encVarint((field << 3) | wire);
}
function varintField(field, value) {
  return Buffer.concat([tag(field, 0), encVarint(value)]);
}
function bytesField(field, buf) {
  return Buffer.concat([tag(field, 2), encVarint(buf.length), buf]);
}
function strField(field, str) {
  return bytesField(field, Buffer.from(str, "utf8"));
}

// 构造一条与真实 Antigravity 2.x 结构一致的 generation blob
function buildSyntheticGeneration() {
  const usage = Buffer.concat([
    varintField(2, 20541), // inputTokens（未缓存）
    varintField(3, 163), // outputTokens
    varintField(5, 18492), // cacheReadTokens
    varintField(9, 132), // thinkingTokens
    varintField(10, 31), // responseTokens
  ]);
  const context = Buffer.concat([
    varintField(1, 28855), // usedTokens
    varintField(4, 512000), // maxTokens
  ]);
  const start = bytesField(10, context); // chat.f9 = start -> f10 = context
  const ttft = Buffer.concat([varintField(1, 3), varintField(2, 53345400)]); // f11
  const streaming = Buffer.concat([varintField(2, 678001800)]); // f12
  const chat = Buffer.concat([
    varintField(3, 1526), // modelEnum
    bytesField(4, usage), // f4 = usage
    bytesField(9, start), // f9 = start
    bytesField(11, ttft), // f11 = ttft
    bytesField(12, streaming), // f12 = streaming
    strField(19, "gemini-4-hydrogen"), // f19 = responseModel
    strField(21, "Gemini 4 Hydrogen (Medium)"), // f21 = modelName
  ]);
  const generation = Buffer.concat([
    bytesField(1, chat), // f1 = chat
    strField(4, "exec-123"), // f4 = executionId
  ]);
  return { generation, chat, usage, context };
}

test("Protobuf 解码：witness 结构与字段位号", () => {
  const { generation, chat } = buildSyntheticGeneration();
  const gen = decodeFields(generation);
  assert.ok(Array.isArray(gen), "generation 应可解析");
  assert.ok(gen.some((f) => f.field === 1 && f.wire === 2), "应对应 field1=chat(bytes)");
  assert.ok(gen.some((f) => f.field === 4 && f.wire === 2), "应对应 field4=executionId");

  const parsedChat = decodeFields(chat);
  assert.ok(parsedChat.some((f) => f.field === 3 && f.wire === 0), "chat.f3=modelEnum(varint)");
  assert.ok(parsedChat.some((f) => f.field === 4 && f.wire === 2), "chat.f4=usage(bytes)");
  assert.ok(parsedChat.some((f) => f.field === 9 && f.wire === 2), "chat.f9=start(bytes)");
});

test("Protobuf 解码：summarizeGenerations 汇总消耗正确", () => {
  const { generation } = buildSyntheticGeneration();
  const summary = summarizeGenerations([generation], 0);

  assert.equal(summary.requestCount, 1);
  assert.equal(summary.usage.inputTokens, 20541);
  assert.equal(summary.usage.cacheReadTokens, 18492);
  assert.equal(summary.usage.completionTokens, 163);
  assert.equal(summary.usage.thinkingTokens, 132);
  // promptTokens = 20541 + 18492 = 39033
  assert.equal(summary.usage.promptTokens, 39033);
  // totalTokens = 20541 + 18492 + 163 = 39196
  assert.equal(summary.usage.totalTokens, 39196);
  // 缓存命中率 = 18492 / 39033 * 100 = 47.4
  assert.equal(summary.usage.cacheHitPercent, 47.4);
  // 最新一轮 prompt = input + cacheRead
  assert.equal(summary.lastPromptTokens, 39033);
  // context.maxTokens
  assert.equal(summary.contextWindow, 512000);
  // 模型名优先取 f21 modelName
  assert.equal(summary.actualModel, "Gemini 4 Hydrogen (Medium)");
  assert.equal(summary.responseModel, "gemini-4-hydrogen");
  // 时长 > 0
  assert.ok(summary.totalDurationMs > 0);
});

test("读取本机真实会话 69945ba1-...（若存在）返回有效 usage 与 actualModel", () => {
  const REAL_ID = "69945ba1-ff20-4d60-937c-a6b9ddf8da60";
  const real = readAgyConversationTelemetry(REAL_ID);
  if (!real) {
    console.log("[skip] 本机不存在真实会话，跳过该断言");
    return;
  }
  assert.equal(real.source, "agy-sqlite");
  assert.ok(real.usage && real.usage.totalTokens > 0, "真实会话 usage.totalTokens 应大于 0");
  assert.ok(real.actualModel, "真实会话应解析出 actualModel");
  assert.ok(real.requestCount >= 1);
  assert.ok(real.contextWindow > 0, "应解析出 contextWindow");
});

test("不存在的 conversationId 返回 null", () => {
  const missing = readAgyConversationTelemetry(`does-not-exist-${Date.now()}`);
  assert.equal(missing, null);
});

test("readAgyQuotaSnapshot：不存在路径返回 null", () => {
  const missingPath = path.join(os.tmpdir(), `no-such-quota-${Date.now()}.json`);
  const snap = readAgyQuotaSnapshot({ snapshotPath: missingPath });
  assert.equal(snap, null);
});

test("readAgyQuotaSnapshot：临时 JSON 返回脱敏 emailMasked 与 groups", () => {
  const tmpFile = path.join(os.tmpdir(), `quota-test-${Date.now()}.json`);
  const payload = {
    "fanzhiyan3@gmail.com": {
      email: "fanzhiyan3@gmail.com",
      observedAt: 1700000000000,
      groups: [
        {
          displayName: "Claude",
          buckets: [
            {
              bucketId: "5h",
              window: "5h",
              remainingFraction: 0.83,
              resetTimeMs: 1700003600000,
            },
            {
              bucketId: "week",
              window: "week",
              remainingPercent: 61.5,
              resetTimeMs: 1700600000000,
            },
          ],
        },
      ],
    },
  };
  fs.writeFileSync(tmpFile, JSON.stringify(payload), "utf8");
  try {
    const snap = readAgyQuotaSnapshot({ snapshotPath: tmpFile });
    assert.ok(snap, "应返回快照对象");
    assert.equal(snap.emailMasked, "fa***@gmail.com");
    assert.equal(snap.observedAt, 1700000000000);
    assert.equal(snap.groups.length, 1);
    assert.equal(snap.groups[0].displayName, "Claude");
    assert.equal(snap.groups[0].buckets.length, 2);
    // remainingFraction 0.83 -> 83
    assert.equal(snap.groups[0].buckets[0].remainingPercent, 83);
    // remainingPercent 直取
    assert.equal(snap.groups[0].buckets[1].remainingPercent, 61.5);
    assert.equal(snap.groups[0].buckets[0].resetTimeMs, 1700003600000);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      /* ignore */
    }
  }
});
