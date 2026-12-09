import { positivePrice, type WaitingPlan } from "@/lib/daily-action";
import { matchesDecisionMode, normalizePublicDecision, publicDecisionMode } from "@/lib/public-decision";
import { Pool, type QueryResultRow } from "pg";
import { instrumentVariants, marketKey, matchesMarketIdentity, type MarketIdentity } from "@/lib/market-route";
import type {
  MarketSnapshot,
  PublicMarketSignal,
  PublicSignalStats,
} from "@/lib/signal-types";

type JsonRecord = Record<string, unknown>;

type DecisionRow = QueryResultRow & {
  exchange: unknown;
  symbol: unknown;
  action: unknown;
  approved: unknown;
  executed: unknown;
  payload: unknown;
  ts: unknown;
};

declare global {
  // eslint-disable-next-line no-var
  var krypnovaSignalsPool: Pool | undefined;
}

const signalConnectionString =
  process.env.EXION_DATABASE_URL ??
  process.env.KRYPNOVA_CORE_DATABASE_URL ??
  process.env.DATABASE_URL;

const signalsPool = signalConnectionString
  ? global.krypnovaSignalsPool ??
    new Pool({
      connectionString: normalizePostgresUrl(signalConnectionString),
      ssl:
        process.env.NODE_ENV === "production"
          ? { rejectUnauthorized: false }
          : undefined,
      max: 4,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    })
  : null;

if (signalsPool && signalsPool.listenerCount("error") === 0) {
  signalsPool.on("error", (error: Error & { code?: string }) => {
    console.error("[public-signals] idle connection error", {
      name: error.name,
      code: error.code ?? "UNKNOWN",
    });
  });
}

if (process.env.NODE_ENV !== "production" && signalsPool) {
  global.krypnovaSignalsPool = signalsPool;
}

function normalizePostgresUrl(value: string): string {
  return value
    .replace(/^postgresql\+asyncpg:\/\//, "postgresql://")
    .replace(/^postgres\+asyncpg:\/\//, "postgres://");
}

function asRecord(value: unknown): JsonRecord {
  if (!value) return {};
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as JsonRecord;
  }
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return asRecord(parsed);
    } catch {
      return {};
    }
  }
  return {};
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

function displayExchange(value: unknown): string {
  const raw = String(value ?? "Unknown").trim();
  const names: Record<string, string> = {
    alpaca: "Alpaca",
    coinbase: "Coinbase",
    coinbase_advanced: "Coinbase",
    kraken: "Kraken",
  };
  return names[raw.toLowerCase()] ?? raw;
}

function normalizeRow(row: DecisionRow): PublicMarketSignal | null {
  try {
    return normalizePublicDecision(row);
  } catch {
    // One malformed or mismatched record must not attach another instrument's
    // plan to this market or make the entire public feed unavailable.
    return null;
  }
}

export async function loadPublicSignals(options?: {
  limit?: number;
  mode?: "Paper" | "Live";
  userId?: string;
}): Promise<PublicMarketSignal[]> {
  if (!signalsPool) {
    throw new Error("The market intelligence database is not configured.");
  }

  const limit = clamp(Math.trunc(options?.limit ?? 8), 1, 20);
  const mode = options?.mode ?? "Paper";
  const userId = options?.userId ?? process.env.PUBLIC_SIGNALS_USER_ID ?? "";
  const fetchLimit = Math.min(limit * 6, 120);

  const result = await signalsPool.query<DecisionRow>(
    `
      SELECT exchange, symbol, action, approved, executed, payload, ts
      FROM krypnova_decision_events
      WHERE ($1 = '' OR user_id = $1)
      ORDER BY ts DESC, decision_id DESC
      LIMIT $2
    `,
    [userId, fetchLimit],
  );

  const unique = new Map<string, PublicMarketSignal>();

  for (const row of result.rows) {
    const payload = asRecord(row.payload);
    if (!matchesDecisionMode(payload, mode)) continue;

    const normalized = normalizeRow(row);
    if (!normalized) continue;
    const key = marketKey(normalized.symbol, normalized.exchange);
    if (!unique.has(key)) unique.set(key, normalized);
  }

  // Surface the richest assessments first: cards full of zeros read as
  // "broken" to visitors, so signals with real metrics take priority and
  // recency breaks ties.
  return Array.from(unique.values())
    .sort((a, b) => {
      const richness = signalRichness(b) - signalRichness(a);
      if (richness !== 0) return richness;
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    })
    .slice(0, limit);
}

function signalRichness(signal: PublicMarketSignal): number {
  let score = 0;
  if (signal.confidence) score += 2;
  if (signal.alpha) score += 2;
  if (signal.expectedRoi) score += 1;
  if (signal.riskReward) score += 1;
  if (signal.riskScore !== null) score += 1;
  if (signal.signal === "LONG" || signal.signal === "SHORT") score += 3;
  return score;
}

const QUOTE_SUFFIXES = ["USDT", "USDC", "ZUSD", "USD", "EUR", "GBP", "PERP"];

const BASE_ALIASES: Record<string, string> = {
  XBT: "BTC",
  XDG: "DOGE",
};

// Reduce any pair notation (BTC-USD, XXBTZUSD, ETH/USD, SUIUSD) to its base
// asset so a visitor's "btc" can match every exchange's naming scheme.
export function baseAsset(symbol: string): string {
  let value = symbol.toUpperCase().replace(/[/\-_:]/g, "").trim();
  const kraken = value.match(/^X([A-Z0-9]{2,})Z(USD|EUR|GBP|JPY|CAD)$/);
  if (kraken) value = kraken[1] + kraken[2];
  for (const quote of QUOTE_SUFFIXES) {
    if (value.endsWith(quote) && value.length > quote.length) {
      value = value.slice(0, -quote.length);
      break;
    }
  }
  return BASE_ALIASES[value] ?? value;
}

export function baseAssetAliases(base: string): string[] {
  return [
    base,
    ...Object.keys(BASE_ALIASES).filter((alias) => BASE_ALIASES[alias] === base),
  ];
}

export async function findSymbolSignal(query: string, identity?: MarketIdentity | null): Promise<PublicMarketSignal | null> {
  return (await findSymbolAssessment(query, identity))?.signal ?? null;
}

export async function findSymbolAssessment(
  query: string,
  identity?: MarketIdentity | null,
): Promise<{ signal: PublicMarketSignal; plan: WaitingPlan | null; publishedAction: string | null } | null> {
  if (!signalsPool) {
    throw new Error("The market intelligence database is not configured.");
  }

  const base = baseAsset(query);
  if (!identity && (base.length > 40 || !/^[A-Z0-9]+(?:\.[A-Z0-9]+)*$/.test(base))) return null;

  const patterns = baseAssetAliases(base).map((alias) => `%${alias}%`);
  const pinned = identity?.assessmentAt;
  const exact = "symbol = ANY($2::varchar[]) AND (lower(exchange::text) = $3 OR ($3 = 'coinbase' AND lower(exchange::text) = 'coinbase_advanced'))";

  const userId = process.env.PUBLIC_SIGNALS_USER_ID ?? "";
  const result = await signalsPool.query<DecisionRow>(
    `
      SELECT exchange, symbol, action, approved, executed, payload, ts
      FROM krypnova_decision_events
      WHERE ($1 = '' OR user_id = $1)
        AND ${identity ? exact : "replace(replace(upper(symbol), '-', ''), '/', '') LIKE ANY($2::text[])"}
        ${pinned ? "AND ts >= $4::timestamptz AND ts < $4::timestamptz + interval '1 millisecond' AND upper(symbol) = $5" : ""}
      ORDER BY ts DESC, decision_id DESC
      LIMIT 40
    `,
    identity ? [userId, instrumentVariants(identity), identity.exchange, ...(pinned ? [pinned, identity.instrument.toUpperCase()] : [])] : [userId, patterns],
  ).catch((error: unknown) => {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "UNKNOWN";
    // Log only a bounded error code and public route identity, never a SQL error
    // message, raw payload, connection string, or private account identifier.
    console.error("[public-assessment] lookup_failed", {
      code: /^[A-Z0-9_]{1,40}$/.test(code) ? code : "UNKNOWN",
      exchange: identity?.exchange ?? null,
      instrument: identity?.instrument ?? base,
      pinned: Boolean(pinned),
      scoped: Boolean(userId),
    });
    throw error;
  });

  let identityExcluded = 0, modeExcluded = 0, invalidRows = 0;
  const matches = result.rows
    .filter((row) => {
      const matchesIdentity = identity ? matchesMarketIdentity(String(row.symbol ?? ""), String(row.exchange ?? ""), identity) : baseAsset(String(row.symbol ?? "")) === base;
      if (!matchesIdentity) { identityExcluded += 1; return false; }
      if (!matchesDecisionMode(asRecord(row.payload), "Paper")) { modeExcluded += 1; return false; }
      return true;
    })
    .flatMap((row) => {
      const signal = normalizeRow(row);
      if (!signal) { invalidRows += 1; return []; }
      const payload = asRecord(row.payload);
      // Never use a support/resistance estimate, an entry price, or a private
      // account's plan as a substitute for explicitly published triggers.
      const published = asRecord(payload.public_market_plan);
      const action = signal.action;
      const scopedPaper = Boolean(userId) && publicDecisionMode(payload) === "Paper";
      const publishedAction = scopedPaper && action && ["WAIT", "BUY", "SELL", "LONG", "SHORT", "BUY ON BREAKOUT", "SELL ON BREAKDOWN", "REJECT"].includes(action) ? action : null;
      const plan: WaitingPlan | null = scopedPaper && action && !signal.blocked &&
        String(published.action ?? "").trim().toUpperCase() === action
        ? { action, at: signal.updatedAt, buy: positivePrice(published.buy_trigger), sell: positivePrice(published.sell_trigger) }
        : null;
      return [{ signal, plan, publishedAction }];
    });
  const assessment = pinned ? matches.find(s => s.signal.updatedAt === pinned && s.signal.symbol === identity?.instrument) ?? null : matches[0] ?? null;
  if (!assessment) {
    console.warn("[public-assessment] no_eligible_decision", {
      exchange: identity?.exchange ?? null,
      instrument: identity?.instrument ?? base,
      pinned: Boolean(pinned),
      scoped: Boolean(userId),
      rows: result.rows.length,
      identityExcluded,
      modeExcluded,
      invalidRows,
      eligibleRows: matches.length,
    });
  }
  // Rows are already ordered by the actual decision timestamp and event ID.
  // A newer monitoring decision supersedes an older scored assessment.
  return assessment;
}

// Fallback source when Exion has no decision event for a symbol: the
// top-movers market scanner also covers Alpaca equities, so stock tickers
// like TSLA resolve to live market data instead of a dead end.
export async function findMarketSnapshot(
  query: string,
  identity?: MarketIdentity | null,
): Promise<MarketSnapshot | null> {
  if (!signalsPool) {
    throw new Error("The market intelligence database is not configured.");
  }

  const base = baseAsset(query);
  if (!identity && !/^[A-Z0-9]{1,40}$/.test(base)) return null;

  type SnapshotRow = QueryResultRow & {
    exchange: unknown;
    symbol: unknown;
    asset_class: unknown;
    last_price: unknown;
    pct_change: unknown;
    volume: unknown;
    ts: unknown;
  };

  const result = await signalsPool.query<SnapshotRow>(
    `
      SELECT exchange, symbol, asset_class, last_price, pct_change, volume, ts
      FROM top_movers_snapshots
      WHERE ${identity ? "symbol = ANY($1::varchar[]) AND (lower(exchange::text) = $2 OR ($2 = 'coinbase' AND lower(exchange::text) = 'coinbase_advanced'))" : "replace(replace(upper(symbol), '-', ''), '/', '') LIKE $1"}
      ORDER BY ts DESC
      LIMIT 20
    `,
    identity ? [instrumentVariants(identity), identity.exchange] : [`${base}%`],
  );

  const match = result.rows.find(
    (row) => identity ? matchesMarketIdentity(String(row.symbol ?? ""), String(row.exchange ?? ""), identity) : baseAsset(String(row.symbol ?? "")) === base,
  );
  if (!match) return null;

  const toNumber = (value: unknown): number | null => {
    if (value === null || value === undefined || value === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  return {
    symbol: String(match.symbol ?? "").trim().toUpperCase(),
    exchange: displayExchange(match.exchange),
    assetClass: match.asset_class ? String(match.asset_class) : null,
    price: toNumber(match.last_price),
    pctChange: toNumber(match.pct_change),
    volume: toNumber(match.volume),
    updatedAt: new Date(String(match.ts)).toISOString(),
  };
}

export async function loadSignalStats(options?: {
  userId?: string;
}): Promise<PublicSignalStats> {
  if (!signalsPool) {
    throw new Error("The market intelligence database is not configured.");
  }

  const userId = options?.userId ?? process.env.PUBLIC_SIGNALS_USER_ID ?? "";

  const result = await signalsPool.query<
    QueryResultRow & { decisions: unknown; assets: unknown; latest: unknown }
  >(
    `
      SELECT
        count(*) FILTER (WHERE ts > now() - interval '24 hours')::int AS decisions,
        count(DISTINCT symbol) FILTER (WHERE ts > now() - interval '24 hours')::int AS assets,
        max(ts) AS latest
      FROM krypnova_decision_events
      WHERE ($1 = '' OR user_id = $1)
    `,
    [userId],
  );

  const row = result.rows[0];
  const latest = row?.latest ? new Date(String(row.latest)) : null;

  return {
    decisionsLast24h: Number(row?.decisions ?? 0),
    assetsMonitored: Number(row?.assets ?? 0),
    lastDecisionAt:
      latest && !Number.isNaN(latest.getTime()) ? latest.toISOString() : null,
  };
}
