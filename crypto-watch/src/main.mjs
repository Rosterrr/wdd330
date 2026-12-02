import './styles.css';
import {MARKET_URL, additionalQuoteBatches, isCoinId, normalizeMarket, selectCoins} from './market.mjs';
import {CODES, RATE_URL, META_URL, defaultCurrency, normalizeRates, normalizeNames, quantity, conversion} from './exchange.mjs';
import {loadFeed, read, write, MINUTE} from './data.mjs';
import {readWatchlist} from './preferences.mjs';
import {evaluateTargets, hasDuplicate, readTargets, targetThreshold} from './targets.mjs';
import {priceHistory} from './chart.mjs';

const $ = id => document.getElementById(id);
function make(tag, value, cls) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (cls) node.className = cls;
  return node;
}

const sourceRoot = import.meta.env.BASE_URL + 'data/';
const marketSpec = {key:'market', url:MARKET_URL, snapshot:sourceRoot+'market.json', ttl:MINUTE, normalize:normalizeMarket};
const rateSpec = {key:'rates', url:RATE_URL, snapshot:sourceRoot+'rates.json', ttl:30*MINUTE, normalize:normalizeRates};
const nameSpec = {key:'names', url:META_URL, snapshot:sourceRoot+'currencies.json', ttl:1440*MINUTE, normalize:normalizeNames};
const saved = readWatchlist(read('saved'));
let targets = readTargets(read('targets'));
let currency = defaultCurrency(read('currency')), converterCoin = read('converter-coin');
if (!isCoinId(converterCoin)) converterCoin = null;

let market, rates, names, coins = [], topById = new Map(), additional = new Map();
let checkedIds = new Set(), unavailableIds = new Set(), quoteSequence = 0;
let detailId = null, focused = null, returnFocus, editing = null;
let busy = false, nextTry = 0, timer, lastAmount = null;
let marketFailure = false, fxFailure = false;

const tag = source => ({live:'Live response',cache:'Recent cache',stale:'Stale cache',snapshot:'Published snapshot'})[source];
const aged = feed => feed?.source === 'stale' || feed?.source === 'snapshot';
const coinById = id => topById.get(id) ?? additional.get(id)?.coin;
const feedFor = id => topById.has(id) ? market : additional.get(id)?.feed;
const availableCoins = () => [...coins, ...[...additional.values()].map(q => q.coin)];
const currentRate = () => currency === 'USD' ? 1 : rates?.value[currency]?.rate;
const when = value => value ? new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}) : 'unavailable';
const change = v => v === null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%';
const trend = v => v > 0 ? 'up' : v < 0 ? 'down' : '';

function persist(key, value) {
  if (write(key, value)) return;
  $('storage-status').hidden = false;
  $('storage-status').dataset.warning = 'true';
  $('storage-status').textContent = 'This browser could not save your changes. They are available for this visit only.';
}
function formatValue(value, code = currency, compact = false) {
  if (!Number.isFinite(value)) return '—';
  const opts = {style:'currency', currency:code, currencyDisplay:'narrowSymbol'};
  if (compact) Object.assign(opts,{notation:'compact',maximumFractionDigits:2});
  else if (value > 0 && value < 1) Object.assign(opts,{maximumSignificantDigits:4});
  else Object.assign(opts,{maximumFractionDigits:2,minimumFractionDigits:2});
  return new Intl.NumberFormat('en-US',opts).format(value);
}
function money(usd, compact = false) {
  return formatValue(conversion(usd, 1, currentRate()), currency, compact);
}
function action(label, data, cls = 'outline') {
  const button = make('button',label,cls);
  button.type = 'button';
  Object.assign(button.dataset, data);
  return button;
}

function coinButton(c, surface = 'market') {
  const b = action(undefined,{open:c.id,surface},'asset');
  b.setAttribute('aria-label','View ' + c.name + ' details');
  const icon = make('span',c.symbol.slice(0,2),'coin-icon');
  icon.setAttribute('aria-hidden','true');
  if (c.image) {
    const img = make('img');
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => icon.replaceChildren(c.symbol.slice(0,2)), {once:true});
    img.src = c.image;
    icon.replaceChildren(img);
  }
  const caption = make('span',undefined,'asset-text');
  caption.append(make('span',c.name,'asset-name'), make('span',(c.rank === null ? '' : '#' + c.rank + ' · ') + c.symbol,'symbol'));
  b.append(icon,caption);
  return b;
}
function star(id, label, surface) {
  const on = saved.has(id);
  const b = action(on ? '★' : '☆',{star:id,surface},'star');
  b.setAttribute('aria-pressed',String(on));
  b.setAttribute('aria-label',(on ? 'Remove ' : 'Save ') + label + (on ? ' from' : ' to') + ' watchlist');
  return b;
}
function renderList() {
  const list = selectCoins(coins, $('search').value, $('sort').value, $('order').value);
  const f = document.createDocumentFragment();
  for (const c of list) {
    const tr = make('tr'), first = make('td'), last = make('td');
    first.append(coinButton(c));
    last.append(star(c.id,c.name,'market'));
    tr.append(first,make('td',money(c.price)),make('td',change(c.change),trend(c.change)),make('td',money(c.cap,true)),last);
    f.append(tr);
  }
  $('rows').replaceChildren(f);
  $('count').textContent = list.length + (list.length === 1 ? ' coin' : ' coins');
  $('empty').hidden = list.length > 0 || (busy && !coins.length);
  $('empty-text').textContent = coins.length ? 'No coins match your search.' : 'No market prices are available.';
  $('clear').hidden = !$('search').value;
}
function renderSaved() {
  const f = document.createDocumentFragment();
  for (const id of saved) {
    const c = coinById(id), li = make('li',undefined,'saved-line');
    const quote = make('div',undefined,'quote');
    quote.append(make('span',c ? money(c.price) : busy ? 'Loading…' : 'Unavailable'));
    if (c && aged(feedFor(id))) quote.append(make('small','Saved quote','subtle'));
    li.append(c ? coinButton(c,'saved') : make('span',id,'saved-name'),quote,star(id,c?.name ?? id,'saved'));
    f.append(li);
  }
  $('saved').replaceChildren(f);
  $('watch-empty').hidden = saved.size > 0;
}

function renderChart(svgId, noteId, c) {
  const svg = $(svgId), note = $(noteId);
  const series = c && priceHistory(c.spark);
  svg.toggleAttribute('hidden',!series);
  svg.querySelector('path').setAttribute('d',series?.path ?? '');
  if (!series) {
    note.textContent = 'Seven-day price history is unavailable for this asset.';
    return;
  }
  const usd = v => formatValue(v,'USD');
  svg.setAttribute('aria-label',c.name + ' seven-day USD price history');
  note.textContent = 'From ' + usd(series.first) + ' to ' + usd(series.last) + ' USD. Low: ' +
    usd(series.low) + '; high: ' + usd(series.high) + '.';
}
function renderFocus() {
  const c = coinById(focused) ?? coins[0];
  $('focus-title').textContent = c ? c.name + ' · ' + c.symbol : busy ? 'Loading market…' : 'Market unavailable';
  $('focus-price').textContent = c ? money(c.price) + ' ' + currency : '—';
  $('focus-change').textContent = !c ? '' : c.change === null ? '24h change unavailable' : change(c.change) + ' over 24h';
  $('focus-change').className = trend(c?.change);
  renderChart('spark','focus-note',c);
}

function renderDetails() {
  $('detail').hidden = detailId === null;
  if (detailId === null) return;
  const c = coinById(detailId);
  $('detail-content').hidden = !c;
  $('detail-state').hidden = c && !aged(feedFor(detailId));
  if (!c) {
    $('detail-title').textContent = 'Coin details';
    $('detail-state').textContent = !isCoinId(detailId) ? 'This link does not contain a valid coin ID.' :
      busy || !checkedIds.has(detailId) ? 'Looking up the coin…' :
      unavailableIds.has(detailId) ? 'This coin could not be checked. Try refreshing.' : 'No coin was found for this link.';
    return;
  }
  $('detail-title').textContent = c.name + ' · ' + c.symbol;
  const feed = feedFor(detailId);
  $('detail-state').textContent = aged(feed) ? 'Showing a saved quote. The timestamp below is from the original quote.' : '';
  const f = document.createDocumentFragment();
  const stats = [['Price (' + currency + ')',money(c.price)],['Market rank',c.rank === null ? '—' : '#' + c.rank],
    ['Market cap',money(c.cap,true)],['24h volume',money(c.volume,true)],['24h high',money(c.high)],
    ['24h low',money(c.low)],['Price timestamp',when(c.updated)]];
  for (const [key,val] of stats) {
    const item = make('div');
    item.append(make('dt',key),make('dd',val));
    f.append(item);
  }
  $('detail-stats').replaceChildren(f);
  renderChart('detail-spark','detail-chart-note',c);
}
function setDetailUrl(id, push = false) {
  const url = new URL(location.href);
  if (id) {
    url.searchParams.set('coin', id);
    url.hash = 'detail';
  } else {
    url.searchParams.delete('coin');
    if (url.hash === '#detail') url.hash = 'market';
  }
  if (url.href !== location.href) history[push ? 'pushState' : 'replaceState'](null,'',url);
}
function readDetailUrl() {
  const raw = new URLSearchParams(location.search).get('coin');
  detailId = raw;
  if (isCoinId(raw)) focused = raw;
}
async function showLocation() {
  const before = detailId;
  readDetailUrl();
  if (detailId === before) return;
  returnFocus = null;
  if (!busy && isCoinId(detailId) && !coinById(detailId) && !checkedIds.has(detailId)) {
    renderDetails();
    await loadAdditional();
  }
  draw();
}

function renderStatus() {
  const m = $('market-status'), fx = $('fx-status');
  if (market) {
    const dates = coins.map(c => c.updated).filter(Boolean).sort();
    m.textContent = 'CoinGecko · ' + tag(market.source) + ' · Latest quote: ' + when(dates.at(-1)) +
      (aged(market) ? '. ' + market.reason + '. Retry with Refresh data.' : '.');
  } else if (marketFailure) m.textContent = 'Market prices unavailable. Retry with Refresh data.';
  m.dataset.warning = String(marketFailure || aged(market));
  if (rates) {
    const ref = currency === 'USD' ? 'EUR' : currency;
    fx.textContent = 'Frankfurter · ' + tag(rates.source) + ' · ' + ref + ' reference rate: ' + rates.value[ref].date +
      (aged(rates) ? '. ' + rates.reason + '.' : '.') +
      (names && aged(names) ? ' Currency labels: ' + tag(names.source) + '.' : '');
  } else if (fxFailure) fx.textContent = 'Currency rates unavailable. USD still works.';
  fx.dataset.warning = String(fxFailure || aged(rates));
}

function option(value, label) {
  const node = make('option',label);
  node.value = value;
  return node;
}
function populateCoins(id, selected, keepUnavailable = false) {
  const select = $(id), assets = availableCoins();
  const options = assets.map(c => option(c.id,c.name + ' (' + c.symbol + ')'));
  if (keepUnavailable && isCoinId(selected) && !coinById(selected)) options.push(option(selected,selected + ' (quote unavailable)'));
  select.replaceChildren(...options);
  if (options.some(o => o.value === selected)) select.value = selected;
}
function renderForms() {
  populateCoins('coin',converterCoin ?? focused);
  const targetCoin = $('target-coin').value || focused;
  populateCoins('target-coin',targetCoin,editing !== null);
  for (const id of ['currency','convert-currency']) {
    $(id).replaceChildren(...CODES.map(code => option(code, names?.value[code] ? code + ' — ' + names.value[code] : code)));
    $(id).value = currency;
  }
  $('unit').textContent = currency;
}
function fieldError(id, message = '') {
  const input = $(id), line = $(id + '-error');
  line.textContent = message;
  line.hidden = !message;
  if (message) input.setAttribute('aria-invalid','true');
  else input.removeAttribute('aria-invalid');
}
function resetResult(message) {
  lastAmount = null;
  $('converted').textContent = message;
  $('conversion-note').hidden = true;
}
function renderResult() {
  if (lastAmount === null) return;
  const c = coinById($('coin').value);
  const val = conversion(c?.price,lastAmount,currentRate());
  const note = $('conversion-note');
  note.hidden = val === null;
  if (val === null) {
    $('converted').textContent = !Number.isFinite(c?.price) ? 'This coin has no usable price.' :
      !Number.isFinite(currentRate()) ? 'No exchange rate is available for ' + currency + '. Try USD.' :
      'The amount is too large to convert. Enter a smaller amount.';
    return;
  }
  $('converted').textContent = lastAmount + ' ' + c.symbol + ' = ' + formatValue(val) + ' ' + currency;
  const staleMarket = aged(feedFor(c.id)), staleFx = currency !== 'USD' && aged(rates);
  note.textContent = staleMarket && staleFx ? 'Estimate uses a saved market quote and a saved exchange rate.' :
    staleMarket ? 'Estimate uses a saved market quote.' : staleFx ? 'Estimate uses a saved exchange rate.' :
    currency === 'USD' ? 'Uses the USD price from CoinGecko.' : 'Uses the CoinGecko quote and the dated Frankfurter reference rate.';
}
function chooseCurrency(value) {
  currency = defaultCurrency(value);
  persist('currency',currency);
  draw();
}
function chooseConverterCoin(id) {
  converterCoin = id;
  persist('converter-coin', id);
  $('coin').value = id;
  fieldError('coin');
  resetResult('Select Convert to update the result.');
}

function renderTargets() {
  const rows = document.createDocumentFragment(), notices = document.createDocumentFragment();
  for (const rule of targets) {
    const coin = coinById(rule.coinId)?.name ?? rule.coinId;
    const target = coin + ' · ' + (rule.direction === 'above' ? 'At or above ' : 'At or below ') + formatValue(rule.threshold,'USD') + ' USD';
    const row = make('li',undefined,'target-row');
    row.append(make('p',target,'target-rule'));
    const state = rule.matchedAt ? 'Met at ' + formatValue(rule.matchedPrice,'USD') + ' USD · ' + when(rule.matchedAt) :
      coinById(rule.coinId) ? 'Waiting for a matching live quote.' : 'Waiting for a quote for this coin.';
    row.append(make('p',state,'small subtle'));
    const controls = make('div',undefined,'actions');
    const edit = action('Edit',{editTarget:rule.id});
    edit.setAttribute('aria-label','Edit target: ' + target);
    const remove = action('Remove',{removeTarget:rule.id});
    remove.setAttribute('aria-label','Remove target: ' + target);
    controls.append(edit,remove);
    row.append(controls);
    rows.append(row);
    if (rule.matchedAt && !rule.dismissed) {
      const box = make('div',undefined,'target-notice');
      const dismiss = action('Dismiss',{dismissTarget:rule.id});
      dismiss.setAttribute('aria-label','Dismiss match for ' + target);
      box.append(make('p',coin + ' met your target at ' + formatValue(rule.matchedPrice,'USD') + ' USD.'),dismiss);
      notices.append(box);
    }
  }
  $('target-list').replaceChildren(rows);
  $('target-notifications').replaceChildren(notices);
  $('target-empty').hidden = targets.length > 0;
  $('target-check').hidden = targets.length === 0;
}
function clearTargetEdit() {
  editing = null;
  $('target-form').reset();
  if (coinById(focused)) $('target-coin').value = focused;
  $('target-submit').textContent = 'Add target';
  $('target-cancel').hidden = true;
  fieldError('target-coin');
  fieldError('target-price');
}
function editTarget(rule) {
  editing = rule.id;
  populateCoins('target-coin',rule.coinId,true);
  $('target-direction').value = rule.direction;
  $('target-price').value = rule.threshold;
  $('target-submit').textContent = 'Save target';
  $('target-cancel').hidden = false;
  $('target-status').textContent = 'Editing a saved target. Saving it starts a new check.';
  fieldError('target-coin');
  fieldError('target-price');
  $('target-price').focus();
}
function saveTargets() {
  persist('targets',targets);
  renderTargets();
}

function draw() {
  renderForms();
  renderList();
  renderSaved();
  renderFocus();
  renderDetails();
  renderStatus();
  renderResult();
  renderTargets();
}
function refreshButton() {
  const wait = Math.max(0,Math.ceil((nextTry - Date.now()) / 1000));
  $('refresh').disabled = busy || wait > 0;
  $('refresh-text').textContent = busy ? 'Refreshing…' : wait ? 'Refresh in ' + wait + 's' : 'Refresh data';
  if (!wait && !busy) clearInterval(timer);
}
async function loadAdditional(force = false) {
  const sequence = ++quoteSequence;
  const specs = additionalQuoteBatches(coins,[...saved,converterCoin],targets,detailId);
  const results = await Promise.allSettled(specs.map(spec => loadFeed({...spec,ttl:MINUTE},{force})));
  if (sequence !== quoteSequence) return [];
  const next = new Map(), failures = new Set(), checked = new Set(), feeds = [];
  specs.forEach((spec,i) => {
    spec.ids.forEach(id => checked.add(id));
    const result = results[i];
    if (result.status === 'fulfilled') {
      feeds.push(result.value);
      for (const coin of result.value.value) next.set(coin.id,{coin,feed:result.value});
      if (aged(result.value)) spec.ids.filter(id => !next.has(id)).forEach(id => failures.add(id));
    } else {
      for (const id of spec.ids) {
        failures.add(id);
        const prior = additional.get(id);
        if (prior) next.set(id,{coin:prior.coin,feed:{...prior.feed,source:'stale'}});
      }
    }
  });
  additional = next;
  checkedIds = checked;
  unavailableIds = failures;
  return feeds;
}
async function load(force = false) {
  if (busy || Date.now() < nextTry) return;
  busy = true;
  nextTry = Date.now() + MINUTE;
  clearInterval(timer);
  timer = setInterval(refreshButton,1000);
  refreshButton();
  $('market').setAttribute('aria-busy','true');
  const [m,r,n] = await Promise.allSettled([loadFeed(marketSpec,{force}),loadFeed(rateSpec),loadFeed(nameSpec)]);
  marketFailure = m.status === 'rejected';
  fxFailure = r.status === 'rejected';
  if (!marketFailure) {
    market = m.value;
    coins = market.value;
    topById = new Map(coins.map(c => [c.id,c]));
  } else if (market) market = {...market,source:'stale',reason:'Market service unavailable'};
  if (!fxFailure) rates = r.value;
  else if (rates) rates = {...rates,source:'stale',reason:'FX service unavailable'};
  if (n.status === 'fulfilled') names = n.value;
  let extras = await loadAdditional(force);
  if (isCoinId(detailId) && !coinById(detailId) && !checkedIds.has(detailId)) extras = await loadAdditional(force);
  const evaluated = evaluateTargets(targets,[market,...extras]);
  if (evaluated !== targets) {
    targets = evaluated;
    persist('targets',targets);
  }
  if (targets.length) {
    $('target-check').textContent = [market,...extras].some(feed => feed?.source === 'live') ?
      'Last check used live prices. Rules without live quotes were skipped.' :
      'No live prices arrived. Saved and cached quotes do not trigger matches.';
  }
  busy = false;
  $('market').setAttribute('aria-busy','false');
  draw();
  refreshButton();
}

$('refresh').addEventListener('click',() => load(true));
window.addEventListener('popstate',showLocation);
for (const id of ['search','sort','order']) $(id).addEventListener(id === 'search' ? 'input' : 'change',renderList);
$('clear').addEventListener('click',() => {
  $('search').value = '';
  renderList();
  $('search').focus();
});
for (const id of ['currency','convert-currency']) $(id).addEventListener('change',e => chooseCurrency(e.target.value));
$('convert-form').addEventListener('submit',e => {
  e.preventDefault();
  const c = coinById($('coin').value), qty = quantity($('amount').value);
  fieldError('coin',c ? '' : 'Choose a coin with a market quote.');
  const invalidAmount = $('amount').validity.badInput || qty === null;
  fieldError('amount',invalidAmount ? 'Enter a finite amount of zero or more.' : '');
  if (!c || invalidAmount) {
    resetResult('Check the highlighted fields.');
    $(c ? 'amount' : 'coin').focus();
    return;
  }
  lastAmount = $('amount').value;
  renderResult();
});
$('coin').addEventListener('change',e => chooseConverterCoin(e.target.value));
$('amount').addEventListener('input',() => {
  fieldError('amount');
  resetResult('Select Convert to update the result.');
});
$('detail-convert').addEventListener('click',() => {
  if (coinById(detailId)) chooseConverterCoin(detailId);
  $('amount').focus({preventScroll:true});
});
$('detail-target').addEventListener('click',() => {
  if (editing !== null) clearTargetEdit();
  if (coinById(detailId)) $('target-coin').value = detailId;
  $('target-price').focus({preventScroll:true});
});

$('target-form').addEventListener('submit',e => {
  e.preventDefault();
  const coinId = $('target-coin').value, direction = $('target-direction').value;
  const threshold = targetThreshold($('target-price').value);
  const canUseCoin = Boolean(coinById(coinId)) || targets.some(rule => rule.id === editing && rule.coinId === coinId);
  fieldError('target-coin',canUseCoin ? '' : 'Choose a coin first.');
  const candidate = {id:editing ?? crypto.randomUUID(),coinId,direction,threshold,matchedAt:null,matchedPrice:null,dismissed:false};
  const error = threshold === null ? 'Enter a USD price greater than zero.' :
    hasDuplicate(targets,candidate) ? 'This target is already saved.' : '';
  fieldError('target-price',error);
  if (!canUseCoin || error) {
    $(canUseCoin ? 'target-price' : 'target-coin').focus();
    return;
  }
  targets = editing ? targets.map(rule => rule.id === editing ? candidate : rule) : [...targets,candidate];
  $('target-status').textContent = editing ? 'Target updated.' : 'Target saved.';
  clearTargetEdit();
  saveTargets();
  $('target-submit').focus({preventScroll:true});
});
$('target-cancel').addEventListener('click',() => {
  clearTargetEdit();
  $('target-status').textContent = 'Edit canceled.';
  $('target-submit').focus();
});
for (const id of ['target-coin','target-price']) $(id).addEventListener(id === 'target-price' ? 'input' : 'change',() => fieldError(id));
document.addEventListener('click',e => {
  const b = e.target.closest('button');
  if (!b) return;
  const {star:id, open, surface, editTarget:edit, removeTarget:remove, dismissTarget:dismiss} = b.dataset;
  if (id) {
    const label = coinById(id)?.name ?? id;
    if (saved.has(id)) saved.delete(id);
    else saved.add(id);
    persist('saved',[...saved]);
    renderList();
    renderSaved();
    $('watch-status').textContent = label + (saved.has(id) ? ' saved.' : ' removed.');
    const back = [...document.querySelectorAll('[data-star]')].find(el => el.dataset.star === id && el.dataset.surface === surface);
    (back ?? $('saved').querySelector('button') ?? $('watch-empty').querySelector('a')).focus({preventScroll:true});
  } else if (open) {
    returnFocus = {id:open,surface};
    focused = detailId = open;
    setDetailUrl(open,true);
    renderFocus();
    renderDetails();
    $('detail').focus();
  } else if (edit) {
    const rule = targets.find(rule => rule.id === edit);
    if (rule) editTarget(rule);
  } else if (remove || dismiss) {
    if (remove) {
      targets = targets.filter(rule => rule.id !== remove);
      if (editing === remove) clearTargetEdit();
    } else targets = targets.map(rule => rule.id === dismiss ? {...rule,dismissed:true} : rule);
    $('target-status').textContent = remove ? 'Target removed.' : 'Match message dismissed.';
    saveTargets();
    $('target-submit').focus();
  }
});
$('close-detail').addEventListener('click',() => {
  detailId = null;
  setDetailUrl(null);
  renderDetails();
  const back = [...document.querySelectorAll('[data-open]')].find(el => el.dataset.open === returnFocus?.id && el.dataset.surface === returnFocus?.surface);
  (back ?? $('search')).focus();
});

readDetailUrl();
if (detailId !== null) renderDetails();
load();
