import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../lib/public-decision.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { normalizePublicDecision: normalize, publicDecisionMode, matchesDecisionMode } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
// SYNTHETIC regression cases: invented prices, dates, scores and trade plans.
// No production export or private assessment is stored in this repository.
const fixtures = JSON.parse(readFileSync(new URL("./fixtures/public-decisions.json", import.meta.url), "utf8"));
const filled = () => structuredClone(fixtures[0]);
const btc = () => structuredClone(fixtures[1]);

test("synthetic approved paper fill retains final levels and separate gross/net RR", () => {
  const signal = normalize(filled());
  assert.equal(signal.action, "BUY");
  assert.equal(signal.direction, "LONG");
  assert.equal(signal.intent, "OPEN");
  assert.equal(signal.mode, "Paper");
  assert.equal(signal.status, "paper_fill");
  assert.equal(signal.approved, true);
  assert.equal(signal.executed, true);
  assert.equal(signal.execution.internalPaperFill, true);
  assert.equal(signal.execution.submitted, false);
  assert.equal(signal.confidence, 76);
  assert.equal(signal.alpha, 42);
  assert.equal(signal.timeframe, "1h");
  assert.equal(signal.plan.entryPrice, 0.023456);
  assert.equal(signal.plan.entryPriceKind, "recorded_fill");
  assert.equal(signal.plan.stopLoss, 0.02275232);
  assert.equal(signal.plan.takeProfit, 0.02556704);
  assert.equal(signal.plan.grossRiskReward, 3);
  assert.equal(signal.plan.netRiskReward, 2.05);
  assert.equal(signal.plan.targetCount, 1);
  assert.ok(Math.abs(signal.plan.stopReturnPct + 3) < 1e-10);
  assert.equal(signal.expectedRoi, null);
});

test("six synthetic BTC alias records retain WAIT, zero scores and the risk veto", () => {
  assert.equal(fixtures.length, 7);
  assert.ok(fixtures.every(row => row.fixtureKind === "synthetic"));
  const risks = [12.34, 23.45, 34.56, 45.67, 56.78, 67.89];
  fixtures.slice(1).forEach((row, index) => {
    const signal = normalize(row);
    assert.equal(signal.action, "WAIT");
    assert.equal(signal.direction, "FLAT");
    assert.equal(signal.intent, "HOLD");
    assert.equal(signal.mode, "Paper");
    assert.equal(signal.status, "risk_blocked");
    assert.equal(signal.blockCode, "ENTRY_RISK_VETO");
    assert.equal(signal.blocked, true);
    assert.equal(signal.confidence, 0);
    assert.equal(signal.alpha, 0);
    assert.equal(signal.riskScore, risks[index]);
    assert.equal(signal.approved, false);
    assert.equal(signal.executed, false);
    assert.equal(signal.plan, null);
    assert.equal(signal.riskReward, null);
    assert.equal(signal.expectedRoi, null);
  });
});

test("payload final state wins over stale SQL columns, including explicit null", () => {
  const row = btc();
  row.action = "BUY"; row.approved = true; row.executed = true;
  assert.equal(normalize(row).action, "WAIT");
  assert.equal(normalize(row).approved, false);
  assert.equal(normalize(row).executed, false);
  row.payload.decision = null; row.payload.approved = null; row.payload.executed = null;
  const signal = normalize(row);
  assert.equal(signal.action, null);
  assert.equal(signal.approved, null);
  assert.equal(signal.executed, null);
  assert.equal(signal.plan, null);
});

test("SQL columns remain valid fallback only when final payload fields are absent", () => {
  const row = filled();
  delete row.payload.decision; delete row.payload.approved; delete row.payload.executed;
  const signal = normalize(row);
  assert.equal(signal.action, "BUY");
  assert.equal(signal.status, "paper_fill");
  assert.equal(signal.plan.stopLoss, 0.02275232);
});

test("a veto suppresses valid-looking entry levels and internal candidate actions", () => {
  const row = filled();
  row.payload.metadata.block_code = "ENTRY_RISK_VETO";
  row.payload.metadata.candidate = { decision: "BUY", stop_loss: 0.021, take_profit: 0.03 };
  const signal = normalize(row);
  assert.equal(signal.action, "BUY");
  assert.equal(signal.status, "blocked");
  assert.equal(signal.plan, null);
  assert.equal(signal.signal, "WATCH");
});

test("CLOSE and REDUCE are position management, never a new short entry", () => {
  for (const intent of ["CLOSE", "REDUCE"]) {
    const row = filled();
    row.payload.decision = "SELL";
    row.payload.metadata.intent = intent;
    const signal = normalize(row);
    assert.equal(signal.action, "SELL");
    assert.equal(signal.intent, intent);
    assert.equal(signal.status, "position_action");
    assert.equal(signal.plan, null);
    assert.equal(signal.signal, "WATCH");
  }
});

test("known mode uses final execution metadata; unknown is explicit and never Live", () => {
  const row = filled();
  assert.equal(publicDecisionMode(row.payload), "Paper");
  assert.equal(matchesDecisionMode(row.payload, "Live"), false);
  delete row.payload.metadata.execution_mode;
  const execution = row.payload.metadata.execution_result;
  delete execution.execution_mode; delete execution.mode; delete execution.account_mode;
  const signal = normalize(row);
  assert.equal(signal.mode, "Unknown");
  assert.equal(signal.plan, null);
  assert.equal(signal.execution.internalPaperFill, false);
  assert.equal(matchesDecisionMode(row.payload, "Paper"), true);
  assert.equal(matchesDecisionMode(row.payload, "Live"), false);
});

test("conflicting modes suppress plans and cannot pass either named mode filter", () => {
  const row = filled();
  row.payload.metadata.execution_result.mode = "live";
  const signal = normalize(row);
  assert.equal(signal.mode, "Unknown");
  assert.equal(signal.status, "needs_review");
  assert.equal(signal.plan, null);
  assert.equal(matchesDecisionMode(row.payload, "Paper"), false);
  assert.equal(matchesDecisionMode(row.payload, "Live"), false);
});

test("score units are explicit and zero/null are distinct", () => {
  const row = filled();
  row.payload.confidence = 0.008;
  row.payload.final_score = 0;
  row.payload.metadata.mi_risk_score = 0.8;
  let signal = normalize(row);
  assert.equal(signal.confidence, 0.8);
  assert.equal(signal.alpha, 0);
  assert.equal(signal.riskScore, 0.8);
  row.payload.confidence = null;
  row.payload.metadata.confidence = 0.99;
  signal = normalize(row);
  assert.equal(signal.confidence, null);
  row.payload.confidence = 79;
  assert.equal(normalize(row).confidence, null, "an invalid fraction must not be guessed to be a percent");
});

test("final net expected return preserves null and zero, ignoring earlier ROI candidates", () => {
  const row = filled();
  row.payload.metadata.expected_roi = 0.5;
  row.payload.metadata.expected_net_roi = 0.4;
  assert.equal(normalize(row).expectedRoi, null);
  row.payload.metadata.net_roi_expected = 0;
  assert.equal(normalize(row).expectedRoi, 0);
  row.payload.metadata.net_roi_expected = -0.012;
  assert.equal(normalize(row).expectedRoi, -1.2);
});

test("legacy risk paths keep their 0–100 units only when the final path is absent", () => {
  const row = filled();
  delete row.payload.metadata.mi_risk_score;
  row.payload.metadata.unified_sources = { market_intelligence: { risk_score: 0.8 } };
  assert.equal(normalize(row).riskScore, 0.8);
  row.payload.metadata.mi_risk_score = null;
  assert.equal(normalize(row).riskScore, null);
});

test("plans require positive coherent levels, approval and an OPEN intent", () => {
  for (const change of [
    r => { r.payload.metadata.stop_loss = 0; },
    r => { r.payload.metadata.stop_loss = 1; },
    r => { r.payload.metadata.take_profit = 0.001; },
    r => { r.payload.approved = false; },
    r => { r.payload.metadata.execution_result.has_plan = false; },
    r => { r.payload.metadata.direction = "FLAT"; },
  ]) {
    const row = filled(); change(row);
    assert.equal(normalize(row).plan, null);
  }
  const short = filled();
  short.payload.decision = "SELL"; short.payload.executed = false;
  short.payload.metadata.direction = "SHORT";
  short.payload.metadata.rr_intelligence.entry_price = 100;
  short.payload.metadata.stop_loss = 103;
  short.payload.metadata.take_profit = 90;
  const signal = normalize(short);
  assert.equal(signal.plan.side, "SHORT");
  assert.equal(signal.plan.entryPriceKind, "plan_reference");
  assert.ok(Math.abs(signal.plan.targetReturnPct - 10) < 1e-10);
  assert.ok(Math.abs(signal.plan.stopReturnPct + 3) < 1e-10);
});

test("conflicting exchange or raw instrument cannot attach a plan to another header", () => {
  for (const [key, value] of [["symbol", "BTC/USD"], ["exchange", "coinbase"]]) {
    const row = filled(); row.payload[key] = value;
    assert.throws(() => normalize(row), /identity mismatch/);
  }
});

test("PostgreSQL Date timestamps and exported microseconds retain millisecond route identity", () => {
  const row = filled();
  const expected = new Date(row.ts).toISOString();
  assert.equal(normalize(row).updatedAt, expected);
  row.ts = new Date(row.ts);
  assert.equal(normalize(row).updatedAt, expected);
  row.payload = JSON.stringify(row.payload);
  assert.equal(normalize(row).updatedAt, expected);
});

test("projection never copies private fields, raw reasons, speculative probabilities or ETA", () => {
  const row = filled();
  row.user_id = "private-account-sentinel";
  row.decision_id = "private-decision-sentinel";
  row.payload.account = "private-account-sentinel";
  row.payload.metadata.block_reason = "private-balance-sentinel";
  row.payload.metadata.ensemble = { probability: 0.5 };
  row.payload.metadata.eta = 300;
  row.payload.metadata.execution_result.order_id = "private-order-sentinel";
  row.payload.metadata.execution_result.quantity = 99999;
  const result = normalize(row);
  const encoded = JSON.stringify(result);
  assert.doesNotMatch(encoded, /private-|user_id|decision_id|order_id|quantity|ensemble|probability|eta/);
  assert.equal(result.plan.targetCount, 1);
});

test("all synthetic inputs stay untouched and every projected numeric value is finite", () => {
  const before = JSON.stringify(fixtures);
  function check(value) {
    if (typeof value === "number") assert.ok(Number.isFinite(value));
    if (value && typeof value === "object") Object.values(value).forEach(check);
  }
  fixtures.map(normalize).forEach(check);
  assert.equal(JSON.stringify(fixtures), before);
});

test("nonfinite values and overflowing computed values cannot become public metrics", () => {
  const row = filled();
  row.payload.confidence = Infinity;
  row.payload.final_score = NaN;
  row.payload.metadata.net_roi_expected = Number.MAX_VALUE;
  const signal = normalize(row);
  assert.equal(signal.confidence, null);
  assert.equal(signal.alpha, null);
  assert.equal(signal.expectedRoi, null);
  row.payload.executed = false;
  row.payload.metadata.rr_intelligence.entry_price = 1e-308;
  row.payload.metadata.stop_loss = 1e-309;
  row.payload.metadata.take_profit = 1e308;
  assert.equal(normalize(row).plan, null);
});
