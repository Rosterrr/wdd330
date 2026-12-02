# Crypto Watch

WDD 330 individual project: a cryptocurrency dashboard and currency converter. Search or sort the 30 market assets, open shareable coin details, and star coins for a personal watchlist. The display and converter support USD, EUR, GBP and CAD. The watchlist, display currency, converter coin and price targets persist in this browser.

## Try the dashboard

1. Open a coin from the Market, or open a direct link such as [Bitcoin details](https://rosterrr.github.io/wdd330/crypto-watch/?coin=bitcoin#detail). The detail panel shows the price, quote time, rank, volume, daily range and seven-day history in USD.
2. Star a coin, check the Watchlist, and reload. If a saved asset is outside the top 30, the dashboard requests its quote separately alongside any other missing saved assets.
3. Select **Use in converter**, enter a quantity, choose an output currency, and select **Convert**. Zero is accepted. The display updates when the output currency changes.
4. Add a price target with a positive USD threshold and an **At or above** or **At or below** condition. Select **Refresh data** when available to check it against live quotes. Matches show in the page with a **Dismiss** control; edit a target to check it again. There are no background notifications.

## Run locally

Use Node.js 22.12 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for the data and behavior tests and `npm run build` for the deployable static site in `dist/`. The relative build base supports deployment in a GitHub Pages subdirectory.

## Data and freshness

- [CoinGecko](https://www.coingecko.com/en/api) supplies USD prices, ranks, 24-hour changes, caps, volume, daily ranges, quote timestamps and seven-day price observations from `/api/v3/coins/markets`.
- [Frankfurter](https://frankfurter.dev/) supplies currency names and USD reference rates. Conversion uses quantity × USD coin price × USD-to-display-currency rate; rounding is only for presentation. The market quote time and FX observation date are labeled separately.
- Successful responses are cached on the device for 60 seconds (coins), 30 minutes (rates) and one day (currency names). Refresh attempts have a 60-second cooldown and manual refresh requests fresh coin quotes. Only successful live quotes can trigger price targets, including an exact match.
- If a service is unavailable, the last valid cache is labeled stale. For a first visit during an outage, dated published snapshots in `public/data/` let the dashboard work. These snapshots contain actual historical API responses and are explicitly labeled. No API keys are stored in the client.

## Source map

- `index.html` and `src/styles.css`: responsive dashboard, mobile cards, keyboard navigation, focus and reduced-motion support.
- `src/market.mjs`: validation, search and numeric sorting. `src/exchange.mjs`: FX data and conversions.
- `src/data.mjs`: storage, request timeout, cache and fallback policy. `src/preferences.mjs`: watchlist storage validation. `src/main.mjs`: rendering, controls and interaction.
- `src/chart.mjs`: seven-day USD chart path and summary. `src/targets.mjs`: rule validation, duplicate checks, and matching live prices.
- `tests/`: deterministic checks for search, sorting, conversion, storage recovery, chart data, fallback behavior and target matching.

## Course links

- [Live dashboard](https://rosterrr.github.io/wdd330/crypto-watch/)
- [Phone and desktop layout check](https://rosterrr.github.io/wdd330/crypto-watch/layout-check.html)
- [Project board](https://trello.com/b/NMDvbMPE/crypto-watchlist-and-currency-converter)

This individual application lives in the `crypto-watch/` directory on the dedicated `final-project` branch of the course repository. Its build, dependencies and deployment path are independent of Sleep Outside. Publish the contents of `dist/` only to the `crypto-watch/` directory of `gh-pages`; preserve the other published directories.
