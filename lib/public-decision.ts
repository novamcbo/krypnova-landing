import type {
  PublicAssessmentStatus,
  PublicDecisionAction,
  PublicDecisionDirection,
  PublicDecisionIntent,
  PublicDecisionMode,
  PublicEntryPlan,
  PublicExecutionStatus,
  PublicMarketSignal,
  PublicSignalDirection,
} from "@/lib/signal-types";

type JsonRecord = Record<string, unknown>;
export type PublicDecisionRow = {
  exchange: unknown;
  symbol: unknown;
  action: unknown;
  approved?: unknown;
  executed?: unknown;
  payload: unknown;
  ts: unknown;
};

const ACTIONS: readonly PublicDecisionAction[] = ["BUY", "SELL", "WAIT", "HOLD", "WATCH", "WATCHLIST", "REJECT"];
const DIRECTIONS: readonly PublicDecisionDirection[] = ["LONG", "SHORT", "FLAT"];
const INTENTS: readonly PublicDecisionIntent[] = ["OPEN", "HOLD", "CLOSE", "REDUCE", "INCREASE"];
const EXECUTION_STATUSES: readonly PublicExecutionStatus[] = ["filled", "partially_filled", "not_executed", "pending", "submitted", "rejected", "cancelled", "canceled", "failed", "expired"];
const owns = (value: JsonRecord, key: string) => Object.prototype.hasOwnProperty.call(value, key);

function object(value: unknown): JsonRecord {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as JsonRecord;
  if (typeof value === "string") {
    try { const parsed: unknown = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as JsonRecord : {}; } catch { return {}; }
  }
  return {};
}

function number(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value: unknown): number | null { const n = number(value); return n !== null && n > 0 ? n : null; }
function boolean(value: unknown): boolean | null { return typeof value === "boolean" ? value : null; }
function rounded(value: number): number { return Math.abs(value) > Number.MAX_VALUE / 100 ? value : Math.round((value + Number.EPSILON) * 100) / 100; }

// Explicit units from the decision contract: confidence/final_score are fractions;
// mi_risk_score is already 0–100. Never guess units from a value's magnitude.
function fractionScore(value: unknown): number | null { const n = number(value); return n !== null && n >= 0 && n <= 1 ? rounded(n * 100) : null; }
function hundredScore(value: unknown): number | null { const n = number(value); return n !== null && n >= 0 && n <= 100 ? rounded(n) : null; }
function token<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  const candidate = typeof value === "string" ? value.trim().toUpperCase() : "";
  return allowed.includes(candidate as T) ? candidate as T : null;
}

function finalField(payload: JsonRecord, key: string, column: unknown): unknown {
  // Explicit null is final too: a stale SQL column must not resurrect an action.
  return owns(payload, key) ? payload[key] : column;
}

function finalRiskScore(payload: JsonRecord, metadata: JsonRecord): number | null {
  const legacyRisk = object(payload.risk_payload ?? payload.risk ?? payload.risk_analysis);
  const sources: Array<[JsonRecord, string]> = [
    [metadata, "mi_risk_score"],
    [object(metadata.market_intelligence), "risk_score"],
    [object(object(metadata.unified_sources).market_intelligence), "risk_score"],
    [object(metadata.risk_payload), "risk_score"],
    [metadata, "risk_score"],
    [legacyRisk, "risk_score"],
  ];
  // Older decision contracts used these documented 0–100 paths. An explicit
  // final null is not replaced with an earlier component's risk score.
  for (const [record, key] of sources) if (owns(record, key)) return hundredScore(record[key]);
  return null;
}

function venue(value: unknown): string | null {
  if (typeof value !== "string" || !/^[a-z][a-z0-9 _-]{0,31}$/i.test(value.trim())) return null;
  const key = value.trim().toLowerCase();
  return key === "coinbase_advanced" ? "coinbase" : key;
}

function symbol(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._:/-]{0,47}$/i.test(value.trim()) ? value.trim().toUpperCase() : null;
}

function identity(row: PublicDecisionRow, payload: JsonRecord): { exchange: string; symbol: string } {
  const rv = venue(row.exchange), pv = venue(payload.exchange), rs = symbol(row.symbol), ps = symbol(payload.symbol);
  if ((rv && pv && rv !== pv) || (rs && ps && rs !== ps)) throw new Error("Decision identity mismatch");
  const rawExchange = pv ?? rv, instrument = ps ?? rs;
  if (!rawExchange || !instrument) throw new Error("Decision identity unavailable");
  const names: Record<string, string> = { kraken: "Kraken", coinbase: "Coinbase", alpaca: "Alpaca" };
  return { exchange: names[rawExchange] ?? rawExchange, symbol: instrument };
}

function modeDetails(value: unknown): { mode: PublicDecisionMode; conflict: boolean } {
  const payload = object(value), metadata = object(payload.metadata), execution = object(metadata.execution_result);
  const legacyExecution = object(payload.execution);
  const candidates = [metadata.execution_mode, execution.execution_mode, execution.mode, execution.account_mode,
    payload.execution_mode, payload.mode, payload.trading_mode, metadata.mode, metadata.trading_mode, legacyExecution.mode];
  const modes = new Set<"Paper" | "Live">();
  for (const candidate of candidates) {
    const key = typeof candidate === "string" ? candidate.trim().toLowerCase() : "";
    if (["paper", "simulation", "simulated"].includes(key)) modes.add("Paper");
    else if (["live", "real"].includes(key)) modes.add("Live");
  }
  return { mode: modes.size === 1 ? [...modes][0] : "Unknown", conflict: modes.size > 1 };
}

export function publicDecisionMode(payload: unknown): PublicDecisionMode { return modeDetails(payload).mode; }

export function matchesDecisionMode(payload: unknown, wanted: "Paper" | "Live"): boolean {
  const resolved = modeDetails(payload);
  // Preserve legacy unclassified observations in the public Paper view, explicitly
  // labelled Unknown and with no plan. Unknown/conflicting records never pass Live.
  return !resolved.conflict && (resolved.mode === wanted || wanted === "Paper" && resolved.mode === "Unknown");
}

function timestamp(row: PublicDecisionRow, payload: JsonRecord): string {
  for (const value of [row.ts, payload.ts]) {
    if (!(value instanceof Date) && typeof value !== "string") continue;
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isFinite(date.getTime())) return date.toISOString();
  }
  throw new Error("Decision timestamp unavailable");
}

function legacySignal(action: PublicDecisionAction | null, intent: PublicDecisionIntent | null, blocked: boolean): PublicSignalDirection {
  if (action === "REJECT") return "REJECT";
  if (blocked || intent === "CLOSE" || intent === "REDUCE") return "WATCH";
  if (action === "BUY") return "LONG";
  if (action === "SELL") return "SHORT";
  return "WATCH";
}

/** Whitelist a single persisted decision. Never return raw payload/account fields. */
export function normalizePublicDecision(row: PublicDecisionRow): PublicMarketSignal {
  const payload = object(row.payload), metadata = object(payload.metadata);
  const execution = object(metadata.execution_result), rr = object(metadata.rr_intelligence), risk = object(metadata.risk_payload);
  const marketIntelligence = object(metadata.market_intelligence);
  const profile = object(object(marketIntelligence.payload).market_profile);
  const biasMatch = /bias=(long|short|neutral)/i.exec(typeof profile.reason === "string" ? profile.reason : "");
  const action = token(finalField(payload, "decision", row.action), ACTIONS);
  const approved = boolean(finalField(payload, "approved", row.approved));
  const executed = boolean(finalField(payload, "executed", row.executed));
  const direction = token(metadata.direction, DIRECTIONS), intent = token(metadata.intent, INTENTS);
  const resolvedMode = modeDetails(payload), mode = resolvedMode.mode;
  const blocked = typeof metadata.block_code === "string" && metadata.block_code.trim().length > 0;
  const blockCode = blocked ? metadata.block_code === "ENTRY_RISK_VETO" ? "ENTRY_RISK_VETO" : "ENTRY_BLOCKED" : null;
  const executionStatus = typeof execution.status === "string" && EXECUTION_STATUSES.includes(execution.status as PublicExecutionStatus) ? execution.status as PublicExecutionStatus : null;
  const simulated = boolean(execution.simulated), submitted = boolean(execution.submitted);
  const internalPaperFill = mode === "Paper" && executed === true && simulated === true && submitted === false &&
    execution.execution_transport === "internal_simulation" && executionStatus === "filled";
  const filled = executed === true && (executionStatus === "filled" || executionStatus === "partially_filled");
  const fillPrice = filled ? positive(execution.filled_avg_price) : null;
  const entryPrice = fillPrice ?? positive(rr.entry_price) ?? positive(risk.entry_price);
  const stopLoss = positive(metadata.stop_loss), takeProfit = positive(metadata.take_profit);
  const sideMatches = action === "BUY" && direction === "LONG" || action === "SELL" && direction === "SHORT";
  const geometryValid = entryPrice !== null && stopLoss !== null && takeProfit !== null &&
    (direction === "LONG" ? stopLoss < entryPrice && entryPrice < takeProfit :
      direction === "SHORT" ? takeProfit < entryPrice && entryPrice < stopLoss : false);
  let plan: PublicEntryPlan | null = null;
  if (approved === true && !blocked && mode !== "Unknown" && !resolvedMode.conflict &&
      sideMatches && intent === "OPEN" && execution.has_plan !== false && geometryValid &&
      entryPrice !== null && stopLoss !== null && takeProfit !== null && (direction === "LONG" || direction === "SHORT")) {
    const sign = direction === "LONG" ? 1 : -1;
    plan = {
      side: direction, entryPrice, entryPriceKind: fillPrice !== null ? "recorded_fill" : "plan_reference",
      stopLoss, takeProfit, targetCount: 1,
      stopReturnPct: sign * (stopLoss / entryPrice - 1) * 100,
      targetReturnPct: sign * (takeProfit / entryPrice - 1) * 100,
      grossRiskReward: positive(owns(rr, "gross_rr") ? rr.gross_rr : metadata.risk_reward),
      netRiskReward: positive(rr.net_rr),
    };
    if (!Number.isFinite(plan.stopReturnPct) || !Number.isFinite(plan.targetReturnPct)) plan = null;
  }

  let status: PublicAssessmentStatus = "needs_review";
  if (blockCode === "ENTRY_RISK_VETO" && action === "WAIT") status = "risk_blocked";
  else if (blocked) status = "blocked";
  else if (resolvedMode.conflict) status = "needs_review";
  else if (intent === "CLOSE" || intent === "REDUCE") status = "position_action";
  else if (plan && internalPaperFill) status = "paper_fill";
  else if (plan && filled) status = "execution_recorded";
  else if (plan) status = "approved_plan";
  else if (action === "REJECT") status = "rejected";
  else if (action && ["WAIT", "HOLD", "WATCH", "WATCHLIST"].includes(action)) status = "waiting";

  const expectedNet = number(metadata.net_roi_expected);
  const expectedRoi = expectedNet === null ? null : expectedNet * 100;
  return {
    ...identity(row, payload),
    signal: legacySignal(action, intent, blocked), action, direction, intent, mode,
    timeframe: typeof payload.timeframe === "string" && /^[1-9]\d{0,3}(?:m|h|d|w)$/.test(payload.timeframe) ? payload.timeframe : null,
    approved, executed, blocked, status, blockCode,
    execution: { status: executionStatus, simulated, submitted, internalPaperFill },
    plan,
    price: positive(owns(metadata, "market_price") ? metadata.market_price : risk.current_price),
    marketBias: biasMatch ? biasMatch[1].toLowerCase() as "long" | "short" | "neutral" : null,
    auctionState: typeof profile.auction_state === "string" && /^[a-z0-9 _-]{1,64}$/i.test(profile.auction_state) ? profile.auction_state : null,
    confidence: fractionScore(payload.confidence),
    alpha: fractionScore(payload.final_score),
    expectedRoi: expectedRoi === null || !Number.isFinite(expectedRoi) ? null : rounded(expectedRoi),
    riskReward: plan?.grossRiskReward ?? null,
    riskScore: finalRiskScore(payload, metadata),
    updatedAt: timestamp(row, payload),
  };
}
