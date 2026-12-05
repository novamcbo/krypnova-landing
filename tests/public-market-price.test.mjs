import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const compile = (file) => ts.transpileModule(readFileSync(new URL(file, import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const url = (source) => "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const m = await import(url(compile("../lib/public-market-price.ts").replace('"./market-route"', JSON.stringify(url(compile("../lib/market-route.ts"))))));
const identity = { exchange: "kraken", instrument: "XXBTZUSD" };
const now = Date.parse("2026-12-05T20:10:00Z");
const live = { symbol: "BTC/USD", trade_ts: "2026-12-05T20:09:47.416443298Z", price: "43442.00000" };
const data = (...trades) => ({ error: [], result: { last_ts: "2026-12-05T20:10:00Z", trades } });

test("uses the transaction price and its source time, not the envelope time", () => {
  assert.deepEqual(m.parseKrakenTrade(data(live), identity, now), {
    exchange: "Kraken", symbol: "BTC/USD", price: 43442, tradedAt: "2026-12-05T20:09:47.416Z",
  });
});
test("rejects a different exchange or quote currency", () => {
  assert.equal(m.parseKrakenTrade(data(live), { ...identity, exchange: "coinbase" }, now), null);
  assert.equal(m.parseKrakenTrade(data({ ...live, symbol: "BTC/EUR" }), identity, now), null);
});
test("a fresh envelope cannot refresh an old, future or undated trade", () => {
  for (const trade_ts of ["2026-12-05T20:07:00Z", "2026-12-05T20:10:06Z", undefined]) {
    assert.equal(m.parseKrakenTrade(data({ ...live, trade_ts }), identity, now), null);
  }
});
test("does not fabricate a quote after exchange error or malformed price", () => {
  assert.equal(m.parseKrakenTrade({ ...data(live), error: ["unavailable"] }, identity, now), null);
  assert.equal(m.parseKrakenTrade(data({ ...live, price: "0" }), identity, now), null);
  assert.equal(m.parseKrakenTrade(data(), identity, now), null);
});
test("market and decision age have separate thresholds", () => {
  const time = "2026-12-05T20:07:00Z";
  assert.equal(m.timestampIsRecent(time, now, m.MARKET_MAX_AGE_MS), false);
  assert.equal(m.timestampIsRecent(time, now, m.DECISION_MAX_AGE_MS), true);
  assert.equal(m.timestampIsRecent("2026-12-05T19:54:59Z", now, m.DECISION_MAX_AGE_MS), false);
});
