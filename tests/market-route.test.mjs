import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
const source = readFileSync(new URL("../lib/market-route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const m = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
test("every public market card retains venue and raw instrument", () => {
  for (const [symbol, exchange, slug] of [["FETUSD","Kraken","fet"],["WIF/USD","Kraken","wif"],["BTC-USD","Coinbase","btc"],["SPY","Alpaca","spy"],["XXBTZUSD","Kraken","btc"],["HOODXUSD","Kraken","hoodx"],["BRK.B","Alpaca","brk.b"]]) {
    const u = new URL(m.marketAnalysisPath(symbol, exchange), "https://example.test");
    assert.equal(u.pathname, "/markets/"+slug);
    const identity = m.parseMarketIdentity(slug,Object.fromEntries(u.searchParams));
    assert.ok(identity);
    assert.equal(identity.instrument,symbol);
    assert.ok(m.matchesMarketIdentity(symbol,exchange,identity));
  }
});
test("route validation rejects malformed or inconsistent identities", () => {
  assert.equal(m.isMarketSlug("fet"),true);
  assert.equal(m.isMarketSlug(".."),false);
  assert.equal(m.isMarketSlug("a/b"),false);
  assert.equal(m.parseMarketIdentity("fet",{exchange:"kraken",instrument:"BTCUSD"}),null);
  assert.equal(m.parseMarketIdentity("fet",{exchange:["kraken","coinbase"],instrument:"FETUSD"}),null);
  assert.equal(m.parseMarketIdentity("fet",{exchange:"kraken",instrument:"FETUSD;DROP"}),null);
});
test("same ticker does not mix venues, quote currencies or tokenized stock", () => {
  const i={exchange:"kraken",instrument:"FETUSD"};
  assert.equal(m.matchesMarketIdentity("FET/USD","Kraken",i),true);
  assert.equal(m.matchesMarketIdentity("FET/USD","Coinbase",i),false);
  assert.equal(m.matchesMarketIdentity("FET/USDT","Kraken",i),false);
  assert.equal(m.matchesMarketIdentity("FET","Kraken",i),false);
  assert.equal(m.matchesMarketIdentity("HOOD","Alpaca",{exchange:"kraken",instrument:"HOODXUSD"}),false);
  assert.equal(m.matchesMarketIdentity("BTC/USD","Kraken",{exchange:"kraken",instrument:"XXBTZUSD"}),true);
  assert.ok(m.instrumentVariants(i).includes("FET/USD"));
  assert.ok(!m.instrumentVariants(i).includes("FET/USDT"));
  assert.equal(m.isUsdPair(i),true);
});

test("card link pins the precise assessment, including timestamp and raw symbol", () => {
  const at = "2026-12-04T17:35:16.123Z";
  const u = new URL(m.marketAnalysisPath("FETUSD", "Kraken", at), "https://example.test");
  assert.deepEqual(m.parseMarketIdentity("fet", Object.fromEntries(u.searchParams)), {exchange:"kraken",instrument:"FETUSD",assessmentAt:at});
  assert.equal(m.parseMarketIdentity("fet",{exchange:"kraken",instrument:"FETUSD",at:"not-a-date"}),null);
  assert.equal(m.parseMarketIdentity("fet",{exchange:"kraken",instrument:"FETUSD",at:"2026-02-31T00:00:00.000Z"}),null);
  assert.equal(m.parseMarketIdentity("fet",{exchange:"kraken",instrument:"FETUSD",at:[at,at]}),null);
});
test("canonical dedup preserves exchange and quote identity", () => {
  assert.equal(m.marketKey("FETUSD","Kraken"),m.marketKey("FET/USD","Kraken"));
  assert.notEqual(m.marketKey("FETUSD","Kraken"),m.marketKey("FETUSD","Coinbase"));
  assert.notEqual(m.marketKey("FETUSD","Kraken"),m.marketKey("FETUSDT","Kraken"));
  assert.equal(m.marketKey("XXBTZUSD","Kraken"),m.marketKey("BTC/USD","Kraken"));
});
