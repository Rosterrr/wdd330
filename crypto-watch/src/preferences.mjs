import {isCoinId} from './market.mjs';

export function readWatchlist(value) {
  return new Set(Array.isArray(value) ? value.filter(isCoinId) : []);
}
