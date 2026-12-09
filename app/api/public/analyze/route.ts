import { NextRequest, NextResponse } from "next/server";
import { parseAnalyzeSymbol } from "@/lib/analyze-symbol";
import {
  buildSnapshotSummary,
  buildSummary,
  checkQuota,
  isAssessed,
  recordAnalysis,
  visitorHash,
} from "@/lib/analyze";
import {
  findMarketSnapshot,
  findSymbolSignal,
  loadPublicSignals,
} from "@/lib/live-signals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: NextRequest) {
  let input: unknown = null;
  try {
    const body: unknown = await request.json();
    input =
      typeof body === "object" && body !== null && "symbol" in body
        ? (body as { symbol: unknown }).symbol
        : null;
  } catch {
    // fall through to validation below
  }

  const symbol = parseAnalyzeSymbol(input);
  if (!symbol) {
    return NextResponse.json(
      { message: 'Enter one symbol, such as LTC or ETH/USD, or a command like "analyze LTC".' },
      { status: 400 },
    );
  }

  const forwardedFor = request.headers.get("x-forwarded-for");
  const ip = forwardedFor?.split(",")[0]?.trim() || "unknown";
  const userAgent = request.headers.get("user-agent") ?? "unknown";
  const hash = visitorHash(ip, userAgent);

  // Creator/staff bypass: unlimited analyses with a private token.
  const bypassToken = process.env.ANALYZE_BYPASS_TOKEN;
  const isCreator = Boolean(
    bypassToken && request.headers.get("x-analyze-key") === bypassToken,
  );

  try {
    const quota = isCreator
      ? { allowed: true, resetAt: null }
      : await checkQuota(hash);
    if (!quota.allowed) {
      return NextResponse.json(
        {
          allowed: false,
          resetAt: quota.resetAt,
          message:
            "That's today's complimentary assessment — a fresh one unlocks within 24 hours, and Beta members enjoy unlimited access.",
        },
        { status: 429, headers: { "Cache-Control": "no-store" } },
      );
    }

    const signal = await findSymbolSignal(symbol);

    if (!signal) {
      // No scored decision yet (common for equities): fall back to the
      // top-movers market scanner so tickers like TSLA still resolve.
      const snapshot = await findMarketSnapshot(symbol);
      if (snapshot) {
        return NextResponse.json(
          {
            allowed: true,
            found: true,
            counted: false,
            kind: "snapshot",
            symbol: snapshot.symbol,
            exchange: snapshot.exchange,
            signal: "WATCH",
            price: snapshot.price,
            todayChange: snapshot.pctChange,
            volume: snapshot.volume,
            updatedAt: snapshot.updatedAt,
            mode: "Paper",
            summary: buildSnapshotSummary(snapshot),
          },
          { status: 200, headers: { "Cache-Control": "no-store" } },
        );
      }

      // Do not burn the visitor's free query on a miss.
      const available = await loadPublicSignals({ limit: 4 });
      return NextResponse.json(
        {
          allowed: true,
          found: false,
          symbol: symbol.toUpperCase(),
          message: `No public assessment is currently available for ${symbol.toUpperCase()}.`,
          suggestions: available.map((item) => item.symbol),
        },
        { status: 200, headers: { "Cache-Control": "no-store" } },
      );
    }

    // Preserve the existing quota rule: assessments with positive scores count.
    // Zero-valued decisions remain visible without consuming the free query.
    const assessed = isAssessed(signal);
    const counted = !isCreator && assessed;
    const resetAt = counted ? await recordAnalysis(hash, signal.symbol) : null;

    return NextResponse.json(
      {
        allowed: true,
        found: true,
        counted,
        // Only the allowlisted public projection, never the database payload.
        ...signal,
        summary: buildSummary(signal),
        resetAt,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[public/analyze]", error);
    return NextResponse.json(
      { message: "Analysis is temporarily unavailable. Please try again soon." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
