import type { PublicMarketSignal } from "@/lib/signal-types";

/** A recorded action remains meaningful when its scores are zero. */
export function signalActionLabel(signal: Pick<PublicMarketSignal, "action" | "direction" | "intent">): string {
  if (!signal.action) return "UNAVAILABLE";
  if (
    ["OPEN", "INCREASE"].includes(signal.intent ?? "") &&
    ["BUY", "SELL"].includes(signal.action) &&
    (signal.direction === "LONG" || signal.direction === "SHORT")
  ) {
    return `${signal.action} · ${signal.direction}`;
  }
  if (["CLOSE", "REDUCE"].includes(signal.intent ?? "") && signal.action !== signal.intent) {
    return `${signal.action} · ${signal.intent}`;
  }
  return signal.action;
}

export function formatScore(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? `${value.toFixed(2)} / 100`
    : "—";
}

export function signalExecutionLabel(signal: PublicMarketSignal): string {
  if (signal.execution.internalPaperFill) return "Filled in internal paper simulator";
  if (signal.executed === false) return "Not executed";
  if (signal.executed === true) return "Execution recorded";
  return "Execution not confirmed";
}

function price(value: number): string {
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: value >= 1000 ? 2 : value >= 1 ? 4 : 8,
  })}`;
}

/** Describe the stored assessment, rather than imply its price is live. */
export function buildDecisionSummary(signal: PublicMarketSignal): string {
  const identity = `${signal.symbol} (${signal.exchange})`;
  const action = signalActionLabel(signal);
  const observed = signal.price === null ? "" : ` at an assessment price of ${price(signal.price)}`;
  const lead = `Exion recorded ${action} for ${identity}${observed}.`;

  if (signal.status === "risk_blocked" || signal.blocked) {
    return `${lead} Entry was blocked by ${signal.status === "risk_blocked" ? "risk controls" : "entry controls"}. No approved entry plan is available for this decision. ${signalExecutionLabel(signal)}.`;
  }
  if (signal.plan) {
    const plan = signal.plan;
    const execution = signalExecutionLabel(signal);
    return `${lead} The approved ${plan.side.toLowerCase()} plan records entry ${price(plan.entryPrice)}, stop loss ${price(plan.stopLoss)} and take profit ${price(plan.takeProfit)}. ${execution}. These levels belong to the recorded assessment; they do not establish a probability of reaching the target.`;
  }
  if (signal.intent === "CLOSE" || signal.intent === "REDUCE") {
    return `${lead} This is a ${signal.intent.toLowerCase()} instruction for a position, not a new entry plan. ${signalExecutionLabel(signal)}.`;
  }
  if (!signal.action) {
    return `An Exion assessment is available for ${identity}${observed}, but its final action could not be confirmed. No entry plan is shown.`;
  }

  const scores = signal.confidence === null ? "" : ` Confidence score: ${formatScore(signal.confidence)}.`;
  const roi = signal.expectedRoi === null ? "" : ` Recorded expected net return: ${signal.expectedRoi > 0 ? "+" : ""}${signal.expectedRoi.toFixed(2)}%.`;
  const planStatus = signal.approved === false
    ? "No entry was approved in this assessment."
    : "No complete approved entry plan is available in this assessment.";
  return `${lead} ${planStatus}${scores}${roi} ${signalExecutionLabel(signal)}.`;
}
