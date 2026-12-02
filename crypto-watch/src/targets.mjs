import {quantity} from './exchange.mjs';
import {isCoinId} from './market.mjs';

export function targetThreshold(value) {
  const number = quantity(value);
  return number !== null && number > 0 ? number : null;
}

export const isDirection = value => value === 'above' || value === 'below';
export function hasDuplicate(rules, candidate) {
  return rules.some(rule => rule.id !== candidate.id && rule.coinId === candidate.coinId &&
    rule.direction === candidate.direction && rule.threshold === candidate.threshold);
}

export function readTargets(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set(), rules = [];
  for (const r of value) {
    if (!r || typeof r.id !== 'string' || !r.id || seen.has(r.id) || !isCoinId(r.coinId) || !isDirection(r.direction)) continue;
    const threshold = targetThreshold(r.threshold);
    if (threshold === null) continue;
    const matched = Number.isFinite(Date.parse(r.matchedAt)) && Number.isFinite(r.matchedPrice) && r.matchedPrice >= 0;
    const rule = {
      id: r.id, coinId: r.coinId, direction: r.direction, threshold,
      matchedAt: matched ? r.matchedAt : null, matchedPrice: matched ? r.matchedPrice : null,
      dismissed: matched && r.dismissed === true
    };
    if (hasDuplicate(rules, rule)) continue;
    seen.add(rule.id);
    rules.push(rule);
  }
  return rules;
}

export function evaluateTargets(rules, feeds) {
  const quotes = new Map();
  for (const feed of feeds) {
    if (feed?.source !== 'live') continue;
    for (const coin of feed.value) quotes.set(coin.id, {price: coin.price, at: coin.updated ?? feed.capturedAt});
  }
  let changed = false;
  const results = rules.map(rule => {
    if (rule.matchedAt) return rule;
    const quote = quotes.get(rule.coinId);
    if (!quote || !Number.isFinite(quote.price)) return rule;
    const met = rule.direction === 'above' ? quote.price >= rule.threshold : quote.price <= rule.threshold;
    if (!met) return rule;
    changed = true;
    return {...rule, matchedAt: quote.at, matchedPrice: quote.price, dismissed: false};
  });
  return changed ? results : rules;
}
