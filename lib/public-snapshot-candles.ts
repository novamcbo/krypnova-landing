import { Pool, type QueryResultRow } from "pg";
import { baseAsset, baseAssetAliases } from "@/lib/live-signals";

export type SnapshotCandle = {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type SnapshotCandleFeed = {
  exchange: string;
  symbol: string;
  candles: SnapshotCandle[];
};

type CandleRow = QueryResultRow & {
  exchange: unknown;
  symbol: unknown;
  asset_class: unknown;
  bucket: unknown;
  open: unknown;
  high: unknown;
  low: unknown;
  close: unknown;
  volume: unknown;
};

const LEGACY_STOCK_TICKERS = new Set(["AAPL", "NVDA", "TSLA"]);

declare global {
  // eslint-disable-next-line no-var
  var krypnovaPublicCandlePool: Pool | undefined;
}

const connectionString =
  process.env.EXION_DATABASE_URL ??
  process.env.KRYPNOVA_CORE_DATABASE_URL ??
  process.env.DATABASE_URL;

const pool = connectionString
  ? global.krypnovaPublicCandlePool ??
    new Pool({
      connectionString: normalizePostgresUrl(connectionString),
      ssl:
        process.env.NODE_ENV === "production"
          ? { rejectUnauthorized: false }
          : undefined,
      max: 2,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
    })
  : null;

if (pool && pool.listenerCount("error") === 0) {
  pool.on("error", (error: Error & { code?: string }) => {
    console.error("[public-candles] idle connection error", {
      name: error.name,
      code: error.code ?? "UNKNOWN",
    });
  });
}

if (process.env.NODE_ENV !== "production" && pool) {
  global.krypnovaPublicCandlePool = pool;
}

function normalizePostgresUrl(value: string): string {
  return value
    .replace(/^postgresql\+asyncpg:\/\//, "postgresql://")
    .replace(/^postgres\+asyncpg:\/\//, "postgres://");
}

function finite(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function displayExchange(value: unknown): string {
  const raw = String(value ?? "Krypnova").trim();
  const names: Record<string, string> = {
    alpaca: "Alpaca",
    coinbase: "Coinbase",
    coinbase_advanced: "Coinbase",
    kraken: "Kraken",
    binance: "Binance",
  };
  return names[raw.toLowerCase()] ?? raw;
}

function snapshotSymbols(base: string): string[] {
  return baseAssetAliases(base).flatMap((alias) => [
    alias,
    `${alias}USD`,
    `${alias}ZUSD`,
    `X${alias}ZUSD`,
  ]);
}

function rawSnapshotSymbols(base: string): string[] {
  const symbols = new Set<string>();
  for (const alias of baseAssetAliases(base)) {
    const variants = [
      alias,
      ...["", "/", "-", "_", ":"].map((separator) => `${alias}${separator}USD`),
      `${alias}ZUSD`,
      `X${alias}ZUSD`,
    ];
    for (const symbol of variants) {
      symbols.add(symbol);
      symbols.add(symbol.toLowerCase());
    }
  }
  return Array.from(symbols);
}

function canonicalSnapshotSymbol(row: CandleRow, base: string): string | null {
  const raw = String(row.symbol ?? "").trim().toUpperCase();
  const compact = raw.replace(/[/\-_:]/g, "");
  const exchange = String(row.exchange ?? "").trim().toLowerCase();
  const assetClass = String(row.asset_class ?? "").trim().toLowerCase();

  // Bare US-equity tickers have no quote suffix. Crypto must explicitly be
  // quoted in USD: EUR, USDT and USDC are separate instruments, not dollar bars.
  if (compact === base) {
    const equity = ["stock", "stocks", "equity", "equities", "us_equity"].includes(assetClass);
    // Older snapshots omit asset_class. Accept the supported stock tickers
    // in that case, without treating an unqualified BTC as a dollar pair.
    const legacyStock = !assetClass && LEGACY_STOCK_TICKERS.has(base);
    return exchange === "alpaca" && (equity || legacyStock) ? base : null;
  }
  if (!compact.endsWith("USD") || baseAsset(raw) !== base) return null;
  if (!snapshotSymbols(base).includes(compact)) return null;
  return `${base}/USD`;
}

async function queryHistory(
  base: string,
  preferredExchange: string,
): Promise<SnapshotCandleFeed | null> {
  if (!pool) return null;

  const result = await pool.query<CandleRow>(
    `
      WITH raw AS (
        SELECT
          exchange::text AS exchange,
          symbol::text AS symbol,
          asset_class::text AS asset_class,
          ts,
          last_price::double precision AS price,
          COALESCE(volume::double precision, 0) AS volume,
          date_trunc('hour', ts) AS bucket
        FROM top_movers_snapshots
        WHERE symbol = ANY($1::varchar[])
          AND ts >= now() - interval '45 days'
          AND last_price IS NOT NULL
          AND ($2 = '' OR lower(exchange::text) = lower($2))
      ),
      ranked AS (
        SELECT
          *,
          row_number() OVER (PARTITION BY exchange, symbol, bucket ORDER BY ts ASC) AS rn_open,
          row_number() OVER (PARTITION BY exchange, symbol, bucket ORDER BY ts DESC) AS rn_close
        FROM raw
      ),
      hourly AS (
        SELECT
          exchange,
          symbol,
          max(asset_class) AS asset_class,
          bucket,
          max(price) FILTER (WHERE rn_open = 1) AS open,
          max(price) AS high,
          min(price) AS low,
          max(price) FILTER (WHERE rn_close = 1) AS close,
          max(volume) AS volume
        FROM ranked
        GROUP BY exchange, symbol, bucket
      )
      SELECT exchange, symbol, asset_class, bucket, open, high, low, close, volume
      FROM hourly
      ORDER BY bucket DESC
      LIMIT 240
    `,
    [rawSnapshotSymbols(base), preferredExchange],
  );

  const byInstrument = new Map<string, {
    exchange: string;
    symbol: string;
    candles: Map<string, SnapshotCandle>;
  }>();
  for (const row of result.rows) {
    const symbol = canonicalSnapshotSymbol(row, base);
    if (!symbol) continue;
    const exchange = displayExchange(row.exchange);
    const key = `${exchange.toLowerCase()}:${symbol}`;
    const open = finite(row.open);
    const high = finite(row.high);
    const low = finite(row.low);
    const close = finite(row.close);
    const volume = finite(row.volume) ?? 0;
    const time = new Date(String(row.bucket));
    if (
      Number.isNaN(time.getTime()) ||
      open === null ||
      high === null ||
      low === null ||
      close === null ||
      open <= 0 ||
      close <= 0
    ) continue;

    const group = byInstrument.get(key) ?? { exchange, symbol, candles: new Map<string, SnapshotCandle>() };
    const bucket = time.toISOString();
    // Multiple spellings (BTC-USD, BTC/USD, XXBTZUSD) identify the same pair.
    // Keep one candle per hour instead of drawing duplicate timestamps.
    if (!group.candles.has(bucket)) {
      group.candles.set(bucket, { time: bucket, open, high, low, close, volume });
    }
    byInstrument.set(key, group);
  }

  const selected = Array.from(byInstrument.values())
    .sort((a, b) => b.candles.size - a.candles.size)[0];
  if (!selected) return null;

  const rawCandles = Array.from(selected.candles.values())
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(-120);

  if (rawCandles.length < 4) return null;

  // top_movers_snapshots usually stores session/cumulative volume. Convert it
  // into a per-interval approximation so the fallback chart does not repeat
  // the same cumulative total on every hourly bar. If the counter resets, the
  // current value becomes the first interval volume for the new session.
  const candles = rawCandles.map((candle, index) => {
    if (index === 0) return { ...candle, volume: 0 };
    const previous = rawCandles[index - 1];
    const delta = candle.volume >= previous.volume
      ? candle.volume - previous.volume
      : candle.volume;
    return { ...candle, volume: Math.max(0, delta) };
  });

  return {
    exchange: selected.exchange,
    symbol: selected.symbol,
    candles,
  };
}

export async function findSnapshotCandleFeed(
  query: string,
  preferredExchange?: string | null,
): Promise<SnapshotCandleFeed | null> {
  const base = baseAsset(query);
  if (!/^[A-Z0-9]{1,12}$/.test(base)) return null;

  const preferred = String(preferredExchange ?? "").trim();
  try {
    if (preferred) {
      const preferredFeed = await queryHistory(base, preferred);
      if (preferredFeed) return preferredFeed;
    }
    return await queryHistory(base, "");
  } catch (error) {
    console.warn(
      `[public-candles] snapshot history unavailable for ${base}:`,
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}
