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
const snapshot = { exchange: "Kraken", symbol: "TEST/USD", price: 12.34, pctChange: 1.2, volume: 1234, updatedAt: "2026-01-02T12:00:00.000Z" };
async function render(lookup, locale = "en", pinned = true) {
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
    "@/lib/public-market-price": { DECISION_MAX_AGE_MS: 300000, loadPublicMarketPrice: async () => null, timestampIsRecent: () => true },
    "@/lib/daily-action": { lastFreshClose: () => null, loadBtcMinuteCandles: async () => [], observeWaitingPlan: () => "no-plan" },
    "./PublicSmartChart": { __esModule: true, default: ({ candles }) => React.createElement("div", { "data-market-candles": candles.length }, "Market candles") },
    "./AutoRefresh": { __esModule: true, default: () => null },
    "./symbol.module.css": { __esModule: true, default: {} },
  }).default;
  return renderToStaticMarkup(await component({ symbolSlug: "test", locale, identity: { exchange: "kraken", instrument: "TEST/USD", ...(pinned ? { assessmentAt: "2026-01-02T12:00:00.000Z" } : {}) } }));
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
