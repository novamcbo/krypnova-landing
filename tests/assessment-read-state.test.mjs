import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
function compile(path, dependencies = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", outputText)(name => name in dependencies ? dependencies[name] : require(name), module, module.exports);
  return module.exports;
}
const presentation = compile("../lib/public-signal-presentation.ts");
const marketRoute = compile("../lib/market-route.ts");
const dailyAction = compile("../lib/daily-action.ts");
const snapshot = { exchange: "Kraken", symbol: "TEST/USD", price: 12.34, pctChange: 1.2, volume: 1234, updatedAt: "2026-01-02T12:00:00.000Z" };
async function render(lookup, locale = "en", pinned = true, options = {}) {
  const component = compile("../app/markets/[symbol]/SymbolAnalysisContent.tsx", {
    "next/image": { __esModule: true, default: () => null },
    "next/link": { __esModule: true, default: ({ children, href }) => React.createElement("a", { href }, children) },
    "next/cache": { unstable_noStore() {} },
    "lucide-react": Object.fromEntries(["ArrowLeft", "ArrowRight", "BrainCircuit", "ShieldCheck", "Sparkles"].map(name => [name, () => null])),
    "@/lib/analyze": { buildSummary: presentation.buildDecisionSummary, buildSnapshotSummary: () => "Available market context." },
    "@/lib/public-signal-presentation": presentation,
    "@/lib/live-signals": { findSymbolAssessment: lookup, findMarketSnapshot: async () => snapshot },
    "@/lib/public-candles": { findPublicCandleFeed: async () => ({ exchange: "Kraken", symbol: "TEST/USD", candles: [{}] }), snapshotFromCandleFeed: () => snapshot },
    "@/lib/public-market-fallback": { findPublicCryptoSnapshot: async () => null },
    "@/lib/i18n": { pathForLocale: path => path },
    "@/lib/market-route": marketRoute,
    "@/lib/public-market-price": { DECISION_MAX_AGE_MS: 300000, loadPublicMarketPrice: async () => null, timestampIsRecent: () => options.assessmentRecent ?? true },
    "@/lib/daily-action": { ...dailyAction, loadBtcMinuteCandles: async () => options.minuteCandles ?? [] },
    "./PublicSmartChart": { __esModule: true, default: ({ candles }) => React.createElement("div", { "data-market-candles": candles.length }, "Market candles") },
    "./AutoRefresh": { __esModule: true, default: () => null },
    "./symbol.module.css": { __esModule: true, default: {} },
  }).default;
  return renderToStaticMarkup(await component({ symbolSlug: options.symbolSlug ?? "test", locale, identity: { exchange: "kraken", instrument: options.instrument ?? "TEST/USD", ...(pinned ? { assessmentAt: "2026-01-02T12:00:00.000Z" } : {}) } }));
}

test("read failures retain market data and do not claim a historical record disappeared", async () => {
  for (const [locale, failure, empty] of [
    ["en", "Exion assessment could not be loaded.", "selected Exion assessment could not be found"],
    ["es", "No se pudo cargar la evaluación de Exion.", "No se encontró la evaluación seleccionada"],
    ["pt", "Não foi possível carregar a avaliação da Exion.", "selecionada não foi encontrada"],
    ["fr", "L’évaluation Exion n’a pas pu être chargée.", "sélectionnée n’a pas été trouvée"],
  ]) {
    const html = await render(async () => { throw new Error("private database error detail"); }, locale);
    assert.match(html, /data-assessment-load="failed"/);
    assert.ok(html.includes(failure), locale);
    assert.ok(!html.includes(empty), locale);
    assert.match(html, /data-market-candles="1"/);
    assert.doesNotMatch(html, /private database error detail|no longer available|ya no está disponible|não está mais disponível|n’est plus disponible/);
    assert.doesNotMatch(html, /Market data is temporarily unavailable/);
  }
});

test("a successful empty lookup is different from a failed read", async () => {
  const pinned = await render(async () => null);
  assert.match(pinned, /data-assessment-load="empty"/);
  assert.match(pinned, /selected Exion assessment could not be found in this view/);
  assert.match(pinned, /data-market-candles="1"/);
  assert.doesNotMatch(pinned, /could not be loaded|will try again automatically|no longer available/);
  const latest = await render(async () => null, "en", false);
  assert.match(latest, /No Exion assessment to display/);
  assert.doesNotMatch(latest, /selected Exion assessment|Market data is temporarily unavailable/);
});

test("a loaded WAIT with zero scores remains a loaded assessment", async () => {
  const signal = { ...snapshot, action: "WAIT", direction: "FLAT", intent: "HOLD", mode: "Paper", approved: false, executed: false, blocked: true, status: "risk_blocked", confidence: 0, alpha: 0, expectedRoi: null, riskReward: null, riskScore: 0, plan: null, timeframe: "1h", execution: { internalPaperFill: false, submitted: false } };
  const html = await render(async () => ({ signal, plan: null, publishedAction: "WAIT" }));
  assert.match(html, /data-assessment-load="loaded"/);
  assert.match(html, /data-assessment-action="WAIT"/);
  assert.match(html, /0\.00 \/ 100/);
  assert.doesNotMatch(html, /No Exion assessment to display|could not be loaded|could not be found/);
});

test("the current asset view reads the latest action again instead of pinning the first assessment", async () => {
  const requests = [];
  const signal = { ...snapshot, direction: "LONG", intent: "OPEN", mode: "Paper", approved: false, executed: false, blocked: false, status: "waiting", confidence: 0, alpha: 0, expectedRoi: null, riskReward: null, riskScore: 0, plan: null, timeframe: "1h", execution: { internalPaperFill: false, submitted: false } };
  for (const action of ["WAIT", "BUY", "WAIT"]) {
    const html = await render(async (_symbol, identity) => {
      requests.push(identity);
      return { signal: { ...signal, action }, plan: null, publishedAction: action };
    }, "en", false);
    assert.ok(html.includes(`data-assessment-action="${action}"`));
  }
  assert.equal(requests.length, 3);
  for (const identity of requests) {
    assert.deepEqual(identity, { exchange: "kraken", instrument: "TEST/USD" });
  }
});

test("BTC minute view retains a stale recorded action and its timestamp without activating the stale trigger", async () => {
  const previousEnvironment = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = "preview";
  try {
    const now = Date.now();
    const updatedAt = new Date(now - 6 * 60_000).toISOString();
    const end = Math.floor(now / 60_000) * 60_000;
    const minuteCandles = [{ start: end - 60_000, end, high: 120, low: 100, close: 115, trades: 1 }];
    const plan = { action: "WAIT", at: updatedAt, buy: 110, sell: 90 };
    const signal = { ...snapshot, symbol: "BTC/USD", action: "WAIT", direction: "FLAT", intent: "HOLD", mode: "Paper", approved: false, executed: false, blocked: false, status: "waiting", confidence: 0, alpha: 0, expectedRoi: null, riskReward: null, riskScore: 0, plan: null, timeframe: "1h", updatedAt, execution: { internalPaperFill: false, submitted: false } };
    // The candle would touch this trigger if the stale-assessment guard were removed.
    assert.equal(dailyAction.observeWaitingPlan(plan, minuteCandles, now), "buy-touched");
    for (const [locale, label] of [["en", "Latest recorded Exion action"], ["es", "Última acción registrada de Exion"], ["pt", "Última ação registrada da Exion"], ["fr", "Dernière action Exion enregistrée"]]) {
      const html = await render(async () => ({ signal, plan, publishedAction: "WAIT" }), locale, false, { symbolSlug: "btc", instrument: "BTC/USD", assessmentRecent: false, minuteCandles });
      const card = html.slice(html.indexOf("data-daily-action="), html.indexOf("data-market-candles="));
      assert.ok(card.includes(label), locale);
      assert.match(card, /<strong>WAIT<\/strong>/);
      assert.match(card, /data-daily-action="no-plan"/);
      assert.ok(card.includes(`dateTime="${updatedAt}"`));
      assert.ok(card.includes(`dateTime="${new Date(end).toISOString()}"`));
      assert.doesNotMatch(card, /UNAVAILABLE|NO DISPONIBLE|INDISPONÍVEL|INDISPONIBLE/);
      assert.match(html, /data-assessment-stale="true"/);
    }
    const freshAt = new Date(now - 30_000).toISOString();
    const fresh = await render(async () => ({ signal: { ...signal, action: "BUY", direction: "LONG", intent: "OPEN", updatedAt: freshAt }, plan: null, publishedAction: "BUY" }), "en", false, { symbolSlug: "btc", instrument: "BTC/USD", minuteCandles });
    const freshCard = fresh.slice(fresh.indexOf("data-daily-action="), fresh.indexOf("data-market-candles="));
    assert.match(freshCard, /<strong>BUY · LONG<\/strong>/);
    assert.ok(freshCard.includes(`dateTime="${freshAt}"`));
    assert.match(fresh, /data-assessment-stale="false"/);
    const empty = await render(async () => null, "en", false, { symbolSlug: "btc", instrument: "BTC/USD", minuteCandles });
    const emptyCard = empty.slice(empty.indexOf("data-daily-action="), empty.indexOf("data-market-candles="));
    assert.match(emptyCard, /<strong>UNAVAILABLE<\/strong>/);
    assert.doesNotMatch(emptyCard, /<strong>WAIT<\/strong>/);
  } finally {
    if (previousEnvironment === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previousEnvironment;
  }
});

test("public signal and analysis-result links follow the asset while preserving its venue", () => {
  const i18n = compile("../lib/i18n.ts");
  const analyzeSymbol = compile("../lib/analyze-symbol.ts");
  const fixtures = [["Kraken", "BTC/USD"], ["Coinbase", "BTC-USD"], ["Alpaca", "AAPL"]];
  for (const locale of ["en", "es", "pt", "fr"]) {
    for (const [exchange, symbol] of fixtures) {
      const signal = { exchange, symbol, signal: "WATCH", action: "WAIT", direction: "FLAT", intent: "HOLD", mode: "Paper", price: 12.34, confidence: 0, alpha: 0, expectedRoi: null, riskReward: null, riskScore: 0, updatedAt: "2026-01-02T12:00:00.000Z" };
      for (const [path, states, expectedLinks] of [
        ["../app/components/LiveSignals.tsx", [{ signals: [signal], generatedAt: signal.updatedAt, stale: false }, false, false], 2],
        ["../app/components/AnalyzeBox.tsx", ["", [], false, { ...signal, allowed: true, found: true }, null, true, null], 1],
      ]) {
        let nextState = 0;
        const component = compile(path, {
          react: { ...React, useState: () => [states[nextState++], () => {}], useCallback: callback => callback, useEffect() {} },
          "next/link": { __esModule: true, default: ({ children, href }) => React.createElement("a", { href }, children) },
          "lucide-react": Object.fromEntries(["ArrowRight", "BrainCircuit", "RefreshCw", "ShieldCheck", "Check", "Gift", "Lock", "Sparkles"].map(name => [name, () => null])),
          "@/app/components/DailyAnalysisGrid": { __esModule: true, default: () => null },
          "@/lib/i18n": i18n,
          "@/lib/market-route": marketRoute,
          "@/lib/public-signal-presentation": presentation,
          "@/lib/analyze-symbol": analyzeSymbol,
          "@/app/markets/markets.module.css": { __esModule: true, default: {} },
        }).default;
        const html = renderToStaticMarkup(component({ locale }));
        const links = [...html.matchAll(/href="([^"]*\/markets\/[^\"]*)"/g)].map(match => new URL(match[1].replaceAll("&amp;", "&"), "https://example.test"));
        assert.equal(links.length, expectedLinks, path);
        for (const url of links) {
          assert.equal(url.searchParams.get("exchange"), exchange.toLowerCase());
          assert.equal(url.searchParams.get("instrument"), symbol);
          assert.equal(url.searchParams.has("at"), false);
          assert.equal(url.pathname, i18n.pathForLocale(`/markets/${marketRoute.marketSlug(symbol, exchange)}`, locale));
        }
      }
    }
  }
});
