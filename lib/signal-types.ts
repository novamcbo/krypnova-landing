export type PublicSignalDirection = "LONG" | "SHORT" | "WATCH" | "REJECT";
export type PublicDecisionAction = "BUY" | "SELL" | "WAIT" | "HOLD" | "WATCH" | "WATCHLIST" | "REJECT";
export type PublicDecisionDirection = "LONG" | "SHORT" | "FLAT";
export type PublicDecisionIntent = "OPEN" | "HOLD" | "CLOSE" | "REDUCE" | "INCREASE";
export type PublicDecisionMode = "Paper" | "Live" | "Unknown";
export type PublicAssessmentStatus = "risk_blocked" | "blocked" | "paper_fill" | "execution_recorded" | "approved_plan" | "position_action" | "rejected" | "waiting" | "needs_review";
export type PublicExecutionStatus = "filled" | "partially_filled" | "not_executed" | "pending" | "submitted" | "rejected" | "cancelled" | "canceled" | "failed" | "expired";

export interface PublicEntryPlan {
  side: "LONG" | "SHORT";
  entryPrice: number;
  entryPriceKind: "recorded_fill" | "plan_reference";
  stopLoss: number;
  takeProfit: number;
  targetCount: 1;
  stopReturnPct: number;
  targetReturnPct: number;
  grossRiskReward: number | null;
  netRiskReward: number | null;
}

export interface PublicMarketSignal {
  exchange: string;
  symbol: string;
  signal: PublicSignalDirection;
  /** Final persisted action. `signal` is retained only for legacy consumers. */
  action: PublicDecisionAction | null;
  direction: PublicDecisionDirection | null;
  intent: PublicDecisionIntent | null;
  mode: PublicDecisionMode;
  timeframe: string | null;
  approved: boolean | null;
  executed: boolean | null;
  blocked: boolean;
  status: PublicAssessmentStatus;
  /** Public reason category; never a raw account-specific reason string. */
  blockCode: "ENTRY_RISK_VETO" | "ENTRY_BLOCKED" | null;
  execution: {
    status: PublicExecutionStatus | null;
    simulated: boolean | null;
    submitted: boolean | null;
    internalPaperFill: boolean;
  };
  /** Approved final entry plan, separate from a published waiting trigger. */
  plan: PublicEntryPlan | null;
  price: number | null;
  marketBias: "long" | "short" | "neutral" | null;
  auctionState: string | null;
  confidence: number | null;
  alpha: number | null;
  expectedRoi: number | null;
  riskReward: number | null;
  riskScore: number | null;
  updatedAt: string;
}

export interface MarketSnapshot {
  symbol: string;
  exchange: string;
  assetClass: string | null;
  price: number | null;
  pctChange: number | null;
  volume: number | null;
  updatedAt: string;
}

export interface PublicSignalStats {
  decisionsLast24h: number;
  assetsMonitored: number;
  lastDecisionAt: string | null;
}

export interface PublicSignalsResponse {
  signals: PublicMarketSignal[];
  mode: "Paper" | "Live";
  generatedAt: string;
  stale: boolean;
  message?: string;
  stats?: PublicSignalStats;
}
