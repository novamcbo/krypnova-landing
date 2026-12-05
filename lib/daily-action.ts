const MINUTE = 60_000;
const PLAN_MAX_AGE = 15 * MINUTE;
const CANDLE_MAX_AGE = 2 * MINUTE;

export type MinuteCandle = { start: number; end: number; high: number; low: number; close: number; trades: number };
export type WaitingPlan = { action: string; at: string; buy: number | null; sell: number | null };
export type TouchStatus = "no-plan" | "stale-market" | "waiting" | "buy-touched" | "sell-touched" | "both-touched";

export function positivePrice(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseBtcMinuteCandles(value: unknown, now: number): MinuteCandle[] {
  if (!value || typeof value !== "object") return [];
  const { error, result } = value as { error?: unknown; result?: Record<string, unknown> };
  if (!Array.isArray(error) || error.length || !result || typeof result !== "object") return [];
  const keys = Object.keys(result).filter(k => k !== "last");
  if (keys.length !== 1 || !["XXBTZUSD", "XBTUSD", "BTCUSD"].includes(keys[0])) return [];
  const rows = result[keys[0]];
  if (!Array.isArray(rows)) return [];
  const candles = new Map<number, MinuteCandle>();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 8) continue;
    const start = Number(row[0]) * 1000;
    const high = positivePrice(row[2]), low = positivePrice(row[3]), close = positivePrice(row[4]), open = positivePrice(row[1]);
    const trades = Number(row[7]);
    if (!Number.isSafeInteger(start) || start <= 0 || start % MINUTE || start + MINUTE > now || now - start > PLAN_MAX_AGE + 2 * MINUTE) continue;
    if (high === null || low === null || close === null || open === null || high < Math.max(close,open) || low > Math.min(close,open) || !Number.isSafeInteger(trades) || trades < 0) continue;
    candles.set(start, { start, end: start + MINUTE, high, low, close, trades });
  }
  return [...candles.values()].sort((a,b) => a.start-b.start);
}

export function observeWaitingPlan(plan: WaitingPlan | null, candles: MinuteCandle[], now: number): TouchStatus {
  const issuedAt = Date.parse(plan?.at ?? "");
  if (!plan || !["WAIT","BUY ON BREAKOUT","SELL ON BREAKDOWN"].includes(plan.action) || !Number.isFinite(issuedAt) || issuedAt > now || now-issuedAt > PLAN_MAX_AGE) return "no-plan";
  const { buy, sell } = plan;
  if ((buy === null && sell === null) || (buy !== null && sell !== null && buy <= sell)) return "no-plan";
  if (!lastFreshClose(candles, now)) return "stale-market";
  // Do not count movement that may have occurred before Exion issued the plan.
  const eligible = candles.filter(c => c.start >= issuedAt && c.end <= now && c.trades > 0);
  const buyTouched = buy !== null && eligible.some(c => c.high >= buy);
  const sellTouched = sell !== null && eligible.some(c => c.low <= sell);
  return buyTouched && sellTouched ? "both-touched" : buyTouched ? "buy-touched" : sellTouched ? "sell-touched" : "waiting";
}

export function lastFreshClose(candles: MinuteCandle[], now: number): MinuteCandle | null {
  return [...candles].reverse().find(c => c.trades > 0 && c.end <= now && now - c.end <= CANDLE_MAX_AGE) ?? null;
}

export async function loadBtcMinuteCandles(now: number): Promise<MinuteCandle[]> {
  // Keep the new feed in protected previews (or local tests) only.
  if (process.env.VERCEL_ENV !== "preview" && process.env.NODE_ENV !== "development") return [];
  try {
    const lookback = Math.floor(now / (5 * MINUTE)) * 5 * 60 - 20 * 60;
    const response = await fetch(`https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1&since=${lookback}`, {
      next: { revalidate: 20 }, signal: AbortSignal.timeout(3_500),
    });
    return response.ok ? parseBtcMinuteCandles(await response.json(), now) : [];
  } catch { return []; }
}
