import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

const source = readFileSync(new URL("../lib/public-signal-presentation.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { signalActionLabel, signalExecutionLabel, formatScore, buildDecisionSummary } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

const wait = {
  exchange: "Kraken", symbol: "BTC/USD", action: "WAIT", direction: "FLAT", intent: "HOLD",
  mode: "Paper", approved: false, executed: false, blocked: true, status: "risk_blocked",
  confidence: 0, alpha: 0, price: 60000, expectedRoi: null, plan: null,
  execution: { internalPaperFill: false },
};

test("a risk-veto WAIT with zero scores remains a recorded decision", () => {
  assert.equal(signalActionLabel(wait), "WAIT");
  assert.equal(formatScore(wait.confidence), "0.00 / 100");
  assert.match(buildDecisionSummary(wait), /recorded WAIT/);
  assert.match(buildDecisionSummary(wait), /risk controls/);
  assert.doesNotMatch(buildDecisionSummary(wait), /high-conviction|MONITORING|early setup|0% confidence/);
});

test("a synthetic paper plan preserves tiny prices and simulated execution", () => {
  const buy = { ...wait, symbol: "TEST/USD", action: "BUY", direction: "LONG", intent: "OPEN", approved: true, executed: true, blocked: false, status: "paper_fill", confidence: 76, price: .023456,
    execution: { internalPaperFill: true }, plan: { side: "LONG", entryPrice: .023456, stopLoss: .02275232, takeProfit: .02556704 } };
  assert.equal(signalActionLabel(buy), "BUY · LONG");
  assert.match(buildDecisionSummary(buy), /0\.02275232/);
  assert.match(buildDecisionSummary(buy), /0\.02556704/);
  assert.match(signalExecutionLabel(buy), /internal paper simulator/);
  assert.equal(formatScore(buy.confidence), "76.00 / 100");
});

test("a SELL close is described as a position action, not a short entry", () => {
  const close = { ...wait, action: "SELL", direction: "LONG", intent: "CLOSE", status: "position_action", blocked: false };
  assert.equal(signalActionLabel(close), "SELL · CLOSE");
  assert.match(buildDecisionSummary(close), /close instruction/);
  assert.doesNotMatch(buildDecisionSummary(close), /SHORT opportunity|approved short plan/);
});

test("missing scores are distinct from zero and expected return zero is retained", () => {
  assert.equal(formatScore(null), "—");
  assert.equal(formatScore(undefined), "—");
  assert.equal(formatScore(NaN), "—");
  const zeroReturn = { ...wait, blocked: false, status: "waiting", expectedRoi: 0 };
  assert.match(buildDecisionSummary(zeroReturn), /0\.00 \/ 100/);
  assert.match(buildDecisionSummary(zeroReturn), /net return: 0\.00%/);
  assert.equal(signalActionLabel({ ...wait, action: null }), "UNAVAILABLE");
});
