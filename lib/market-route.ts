// Shared browser/server route contract. No database, network or trading imports.
export type MarketIdentity = { exchange: string; instrument: string; assessmentAt?: string };
export type MarketSearch = { exchange?: string | string[]; instrument?: string | string[]; at?: string | string[] };
const QUOTES = ["USDT", "USDC", "USD", "EUR", "GBP", "JPY", "CAD", "PERP"];
const INSTRUMENT = /^[A-Z0-9]+(?:[./_:-][A-Z0-9]+)*$/;
const EXCHANGE = /^[a-z0-9][a-z0-9 _-]{0,31}$/;

export function exchangeKey(value: string): string {
  const key = value.trim().toLowerCase();
  return key === "coinbase_advanced" ? "coinbase" : key;
}
export function instrumentKey(value: string, exchange = ""): string {
  const raw = value.trim().toUpperCase();
  // Keep periods (equity class tickers); pair delimiters are equivalent.
  let key = raw.replace(/[/_:-]/g, "");
  if (exchangeKey(exchange) === "kraken") {
    const legacy = key.match(/^X([A-Z0-9]{2,})Z(USD|EUR|GBP|JPY|CAD)$/);
    if (legacy) key = legacy[1] + legacy[2];
    key = key.replace(/^XBT(?=USD|EUR|GBP|JPY|CAD|USDT|USDC)/, "BTC")
             .replace(/^XDG(?=USD|EUR|GBP|JPY|CAD|USDT|USDC)/, "DOGE");
  }
  return key;
}
export function marketSlug(symbol: string, exchange = ""): string {
  const key = instrumentKey(symbol, exchange);
  const suffix = QUOTES.find(q => key.endsWith(q) && key.length > q.length);
  return (suffix ? key.slice(0, -suffix.length) : key).toLowerCase();
}
export function isMarketSlug(value: string): boolean {
  return value.length <= 40 && /^[a-z0-9]+(?:\.[a-z0-9]+)*$/i.test(value);
}
export function parseMarketIdentity(slug: string, params: MarketSearch = {}): MarketIdentity | null {
  if (typeof params.exchange !== "string" || typeof params.instrument !== "string") return null;
  const exchange = exchangeKey(params.exchange);
  const instrument = params.instrument.trim().toUpperCase();
  if (!EXCHANGE.test(exchange) || instrument.length > 40 || !INSTRUMENT.test(instrument)) return null;
  if (marketSlug(instrument, exchange) !== slug.toLowerCase()) return null;
  if (params.at !== undefined && (typeof params.at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(params.at) || !Number.isFinite(Date.parse(params.at)) || new Date(params.at).toISOString() !== params.at)) return null;
  return { exchange, instrument, ...(typeof params.at === "string" ? { assessmentAt: params.at } : {}) };
}
export function hasMarketIdentity(params: MarketSearch = {}): boolean {
  return params.exchange !== undefined || params.instrument !== undefined || params.at !== undefined;
}
export function matchesMarketIdentity(symbol: string, exchange: string, identity: MarketIdentity): boolean {
  return exchangeKey(exchange) === exchangeKey(identity.exchange)
    && instrumentKey(symbol, exchange) === instrumentKey(identity.instrument, identity.exchange);
}
export function instrumentVariants(identity: MarketIdentity): string[] {
  const key = instrumentKey(identity.instrument, identity.exchange);
  const base = marketSlug(identity.instrument, identity.exchange).toUpperCase();
  const quote = key.slice(base.length);
  const variants = new Set([identity.instrument.toUpperCase(), key]);
  if (QUOTES.includes(quote)) {
    const aliases = [base];
    if (identity.exchange === "kraken" && base === "BTC") aliases.push("XBT");
    if (identity.exchange === "kraken" && base === "DOGE") aliases.push("XDG");
    for (const alias of aliases) {
      for (const sep of ["", "/", "-", "_", ":"]) variants.add(alias + sep + quote);
      if (identity.exchange === "kraken") variants.add("X" + alias + "Z" + quote);
    }
  }
  return Array.from(variants).flatMap(v => [v, v.toLowerCase()]);
}
export function marketAnalysisPath(symbol: string, exchange: string, assessmentAt?: string): string {
  const slug = marketSlug(symbol, exchange);
  const params = new URLSearchParams({ exchange: exchangeKey(exchange), instrument: symbol });
  if (assessmentAt) params.set("at", assessmentAt);
  return "/markets/" + encodeURIComponent(slug) + "?" + params.toString();
}
export function marketKey(symbol: string, exchange: string): string {
  return exchangeKey(exchange) + ":" + instrumentKey(symbol, exchange);
}
export function isUsdPair(identity: MarketIdentity): boolean {
  const key = instrumentKey(identity.instrument, identity.exchange);
  return key === marketSlug(identity.instrument, identity.exchange).toUpperCase() + "USD";
}
