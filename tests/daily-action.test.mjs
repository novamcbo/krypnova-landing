import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const src=ts.transpileModule(readFileSync(new URL("../lib/daily-action.ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText;
const {observeWaitingPlan,parseBtcMinuteCandles,lastFreshClose}=await import("data:text/javascript;base64,"+Buffer.from(src).toString("base64"));
const now=Date.parse("2026-12-05T20:10:05Z");
const minute=Date.parse("2026-12-05T20:09:00Z");
const fixture=(high,low,time=minute,trades=10)=>[time/1000,"100",String(high),String(low),"100","100","2",trades];
const plan={action:"WAIT",at:new Date(minute).toISOString(),buy:105,sell:95};
const parse=(...rows)=>parseBtcMinuteCandles({error:[],result:{XXBTZUSD:rows,last:0}},now);
test("reports touches on either side without issuing an Exion decision",()=>{
 assert.equal(observeWaitingPlan(plan,parse(fixture(105,99)),now),"buy-touched");
 assert.equal(observeWaitingPlan(plan,parse(fixture(102,95)),now),"sell-touched");
 assert.equal(observeWaitingPlan(plan,parse(fixture(104,96)),now),"waiting");
 assert.equal(observeWaitingPlan(plan,parse(fixture(105,95)),now),"both-touched");
});
test("ignores open candles, empty bars, and minutes partially before the plan",()=>{
 const bars=parse(fixture(110,90,minute-60_000),fixture(110,90,minute,0),fixture(110,90,minute+60_000));
 assert.equal(bars.length,2);
 assert.equal(observeWaitingPlan(plan,bars,now),"waiting");
 assert.equal(observeWaitingPlan({...plan,at:new Date(minute+1).toISOString()},parse(fixture(107,95)),now),"waiting");
});
test("never infers a plan when missing, expired, inverted or already actionable",()=>{
 for(const item of [null,{...plan,action:"BUY"},{...plan,at:new Date(minute-3600000).toISOString()},{...plan,buy:93}]) assert.equal(observeWaitingPlan(item,parse(fixture(111,90)),now),"no-plan");
});
test("rejects a different Kraken pair, bad market data and stale quotes",()=>{
 assert.deepEqual(parseBtcMinuteCandles({error:[],result:{XBTEUR:[fixture(106,94)]}},now),[]);
 assert.deepEqual(parse(fixture(99,90)),[]);
 assert.equal(lastFreshClose(parse(fixture(110,90,minute-2*60_000)),now),null);
 assert.equal(observeWaitingPlan(plan,[],now),"stale-market");
});
