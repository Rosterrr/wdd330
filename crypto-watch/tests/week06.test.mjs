import test from 'node:test';
import assert from 'node:assert/strict';
import {readWatchlist} from '../src/preferences.mjs';
import {additionalQuoteBatches, normalizeMarket} from '../src/market.mjs';
import {priceHistory} from '../src/chart.mjs';
import {conversion, defaultCurrency, quantity} from '../src/exchange.mjs';
import {evaluateTargets, hasDuplicate, readTargets, targetThreshold} from '../src/targets.mjs';
import {loadFeed} from '../src/data.mjs';

const capture = '2026-12-02T15:00:00Z';
const quote = (id, current_price) => ({id,name:id,symbol:id.slice(0,3),current_price});
const rule = {id:'first',coinId:'bitcoin',direction:'above',threshold:101};

test('corrupt stored watchlists cannot introduce duplicate or non-coin entries', () => {
  assert.deepEqual([...readWatchlist(['bitcoin',null,'bitcoin','ethereum','',{},'BTC%'])],['bitcoin','ethereum']);
  assert.equal(readWatchlist({bitcoin:true}).size,0);
});

test('one request collects off-list watchlist, converter, target and detail IDs', () => {
  const [spec,...rest] = additionalQuoteBatches(normalizeMarket([quote('bitcoin',100)]),
    ['bitcoin','cardano','ethereum'],[{coinId:'cardano'},{coinId:'dogecoin'}],'ethereum');
  assert.equal(rest.length,0);
  assert.equal(new URL(spec.url).searchParams.get('ids'),'cardano,dogecoin,ethereum');
  assert.deepEqual(spec.normalize([quote('ethereum',45),quote('unexpected',8)]).map(c => c.id),['ethereum']);
  assert.deepEqual(spec.normalize([]),[]);
  assert.throws(() => spec.normalize([{}]));
});

test('price history has an informative range for flat and varying series and no chart with one sample', () => {
  const flat = priceHistory([100,100]);
  assert.equal(flat.path,'M1.0 45.0 L399.0 45.0');
  const varied = priceHistory([100,98,112,105]);
  assert.deepEqual([varied.first,varied.last,varied.low,varied.high],[100,105,98,112]);
  assert.ok(!/NaN|Infinity/.test(varied.path));
  assert.equal(priceHistory([null,100]),null);
});

test('a finite zero converts, amounts are not rounded early, and invalid data stay unavailable', () => {
  assert.equal(quantity('0'),0);
  assert.ok(Math.abs(conversion(2500,'0.01004',0.75) - 18.825) < 1e-10);
  assert.equal(conversion(2500,'0',1),0);
  assert.equal(defaultCurrency('EUR'),'EUR');
  assert.equal(defaultCurrency('unexpected'),'USD');
  for (const input of [null, NaN, Infinity, -1, '', ' ', '1e309', '0x10', 'not-a-number']) {
    assert.equal(quantity(input),null);
  }
  assert.equal(conversion(1,0,null),null);
  assert.equal(conversion(Number.MAX_VALUE,2,1),null);
});

test('only positive USD thresholds with unique coin, direction and price survive storage', () => {
  assert.equal(targetThreshold('0'),null);
  assert.equal(targetThreshold('0.0004'),.0004);
  const inputs = [rule,{...rule,id:'duplicate'},null,{...rule,id:'bad-direction',direction:'up'},
    {...rule,id:'zero',threshold:0},{...rule,id:'other',direction:'below',matchedAt:'broken',dismissed:true}];
  const data = readTargets(inputs);
  assert.deepEqual(data.map(r => r.id),['first','other']);
  assert.equal(data[1].matchedAt,null);
  assert.equal(data[1].dismissed,false);
  assert.equal(hasDuplicate(data,rule),false);
  assert.equal(hasDuplicate(data,{...rule,id:'new'}),true);
});

test('targets trigger on equality in either direction, only on live valid prices', () => {
  const rules = readTargets([rule,{...rule,id:'second',direction:'below'},
    {...rule,id:'higher',threshold:150},{...rule,id:'missing',coinId:'ethereum'}]);
  const value = normalizeMarket([quote('bitcoin',101),quote('ethereum',null)]);
  for (const source of ['cache','stale','snapshot']) {
    assert.strictEqual(evaluateTargets(rules,[{source,value,capturedAt:capture}]),rules);
  }
  const matched = evaluateTargets(rules,[{source:'live',value,capturedAt:capture}]);
  assert.deepEqual(matched.map(r => r.matchedAt),[capture,capture,null,null]);
  assert.deepEqual(matched.map(r => r.matchedPrice),[101,101,null,null]);
  assert.equal(rules[0].matchedAt,null);
  const dismissed = [{...matched[0],dismissed:true}];
  assert.strictEqual(evaluateTargets(dismissed,[{source:'live',value,capturedAt:capture}]),dismissed);
});

test('manual refresh bypasses recent cache for quote-sensitive actions', async () => {
  const us = {key:'market',url:'live',ttl:60_000,normalize:normalizeMarket};
  const initial = {capturedAt:capture,data:[quote('bitcoin',100)]};
  const changed = [quote('bitcoin',101)];
  let calls = 0;
  const deps = {now:()=>Date.parse(capture) + 10_000,get:()=>initial,put:()=>{},fetchJson:async()=>{calls++;return changed;}};
  assert.equal((await loadFeed(us,deps)).source,'cache');
  const refreshed = await loadFeed(us,{...deps,force:true});
  assert.equal(refreshed.source,'live');
  assert.equal(refreshed.value[0].price,101);
  assert.equal(calls,1);
});
