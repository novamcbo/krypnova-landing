import { createHash } from "node:crypto";
import { pool } from "@/lib/db";
import type { MarketSnapshot, PublicMarketSignal } from "@/lib/signal-types";
import { buildDecisionSummary } from "@/lib/public-signal-presentation";

const QUOTA_WINDOW_HOURS = 24;

const hashSalt =
  process.env.VISITOR_HASH_SALT ?? "krypnova-public-analyze-v1";

export interface QuotaStatus {
  allowed: boolean;
  resetAt: string | null;
}

// Salted hash so raw IPs are never stored and hashes cannot be precomputed.
export function visitorHash(ip: string, userAgent: string): string {
  return createHash("sha256")
    .update(`${ip}|${userAgent}|${hashSalt}`)
    .digest("hex");
}

let tableReady: Promise<void> | null = null;

function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      if (!pool) throw new Error("The visitor database is not configured.");
      await pool.query(`
        CREATE TABLE IF NOT EXISTS public_analyses (
          id BIGSERIAL PRIMARY KEY,
          visitor_hash TEXT NOT NULL,
          symbol TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_public_analyses_visitor
        ON public_analyses (visitor_hash, created_at DESC)
      `);
    })().catch((error) => {
      tableReady = null;
      throw error;
    });
  }
  return tableReady;
}

export async function checkQuota(hash: string): Promise<QuotaStatus> {
  if (!pool) throw new Error("The visitor database is not configured.");
  await ensureTable();

  const result = await pool.query<{ created_at: Date }>(
    `
      SELECT created_at
      FROM public_analyses
      WHERE visitor_hash = $1
        AND created_at > now() - interval '${QUOTA_WINDOW_HOURS} hours'
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [hash],
  );

  const last = result.rows[0]?.created_at;
  if (!last) return { allowed: true, resetAt: null };

  const resetAt = new Date(
    new Date(last).getTime() + QUOTA_WINDOW_HOURS * 3_600_000,
  );
  return { allowed: false, resetAt: resetAt.toISOString() };
}

// Only called after a successful analysis so failed lookups never burn the
// visitor's free query.
export async function recordAnalysis(
  hash: string,
  symbol: string,
): Promise<string> {
  if (!pool) throw new Error("The visitor database is not configured.");
  await ensureTable();

  await pool.query(
    `INSERT INTO public_analyses (visitor_hash, symbol) VALUES ($1, $2)`,
    [hash, symbol],
  );
  return new Date(Date.now() + QUOTA_WINDOW_HOURS * 3_600_000).toISOString();
}

// Existing commercial quota rule. This does not determine whether a decision
// exists: WAIT, REJECT and zero scores are still displayed as recorded.
export function isAssessed(signal: PublicMarketSignal): boolean {
  return Boolean(signal.confidence || signal.alpha);
}

function formatPrice(value: number): string {
  const fractionDigits = value >= 1000 ? 2 : value >= 1 ? 4 : 8;
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: fractionDigits,
  })}`;
}

export function buildSnapshotSummary(snapshot: MarketSnapshot): string {
  const priceClause = snapshot.price === null ? "" : ` at ${formatPrice(snapshot.price)}`;
  const moveClause = snapshot.pctChange === null ? "" : `, with a reported change of ${snapshot.pctChange >= 0 ? "+" : ""}${snapshot.pctChange.toFixed(2)}%`;
  return `${snapshot.symbol} (${snapshot.exchange}) has a market reference${priceClause}${moveClause}. Only market context is available in this view; an approved Exion entry plan is unavailable.`;
}

export function buildSummary(signal: PublicMarketSignal): string {
  return buildDecisionSummary(signal);
}
