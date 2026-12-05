import { instrumentKey, isUsdPair, marketSlug, matchesMarketIdentity, type MarketIdentity } from "./market-route";

export type PublicMarketPrice = { exchange: string; symbol: string; price: number; tradedAt: string };
export const MARKET_MAX_AGE_MS = 2 * 60_000;
export const DECISION_MAX_AGE_MS = 15 * 60_000;
const MAX_CLOCK_SKEW_MS = 5_000;

export function timestampIsRecent(value: string | null | undefined, now: number, maxAge: number): boolean {
  const age = now - Date.parse(value ?? "");
  return Number.isFinite(age) && age >= -MAX_CLOCK_SKEW_MS && age <= maxAge;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function parseKrakenTrade(raw: unknown, identity: MarketIdentity, now: number): PublicMarketPrice | null {
  const payload = object(raw);
  if (!Array.isArray(payload.error) || payload.error.length > 0) return null;
  const rows = object(payload.result).trades;
  if (!Array.isArray(rows)) return null;
  for (const rawTrade of [...rows].reverse()) {
    const trade = object(rawTrade);
    if (typeof trade.symbol !== "string" || !matchesMarketIdentity(trade.symbol, "kraken", identity)) continue;
    if (typeof trade.trade_ts !== "string" || !timestampIsRecent(trade.trade_ts, now, MARKET_MAX_AGE_MS)) continue;
    if (typeof trade.price !== "string" && typeof trade.price !== "number") continue;
    const price = Number(trade.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    return { exchange: "Kraken", symbol: trade.symbol, price, tradedAt: new Date(trade.trade_ts).toISOString() };
  }
  return null;
}

export async function loadPublicMarketPrice(identity: MarketIdentity | null): Promise<PublicMarketPrice | null> {
  // Public redistribution is opt-in only after confirming market-data rights.
  if (process.env.KRYPNOVA_ENABLE_KRAKEN_PUBLIC_TRADE_PRICE !== "true") return null;
  if (!identity || identity.exchange !== "kraken" || !isUsdPair(identity)) return null;
  const base = marketSlug(identity.instrument, identity.exchange).toUpperCase();
  if (!/^[A-Z0-9]{1,20}$/.test(base) || instrumentKey(identity.instrument, "kraken") !== base + "USD") return null;
  const url = new URL("https://api.kraken.com/0/public/PostTrade");
  url.searchParams.set("symbol", base + "/USD");
  url.searchParams.set("count", "1");
  try {
    const response = await fetch(url, {
      next: { revalidate: 15 },
      signal: AbortSignal.timeout(3_500),
      headers: { Accept: "application/json" },
    });
    return response.ok ? parseKrakenTrade(await response.json(), identity, Date.now()) : null;
  } catch {
    return null;
  }
}
