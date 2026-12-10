# BTC10 live experiment

The page at `index.html` runs BTC10-1.0. Legacy decisions and training scripts are loaded only by explicitly opening legacy or training pages. The anchor for source comparison and rollback is `archive/pre-shadow-rebuild-92bf317`. The original entry point is also retained as `legacy.html`. To roll back the site, restore the archived index on a new commit. Existing local history and IndexedDB stores are independent of the new `btc10-prospective-v1` journal.

## Reproduction

`node research/walk-forward.cjs` downloads Binance USD-M BTCUSDT minute klines for the eight prespecified four-day blocks and prints the report. Compare with `results.json`. No parameter selection is performed per fold. All candidate features precede entry. Each first-day majority label matures before testing. Each candidate trades at most once per 11 minutes. Equal exits are refunded for payout calculations. Gaps between folds do not contribute to consecutive losses.

The separate paired aggregate-trade case used 2026-12-09 23:00 to 2026-12-10 00:00 UTC. Use Binance public USD-M daily BTCUSDT aggTrades for 2026-12-09 and the corresponding 1m kline archive. Pass `node research/tick-replay.cjs input.json` an object with `start` and `end` in milliseconds, 120 Binance-format `bars` starting 60 minutes before `start`, and `ticks` sorted by aggregate ID 3616368451 through 3616456918 inclusive. A tick is [aggregate ID, price, quantity, exchange milliseconds, buyer-is-maker as 0 or 1]. Results are in `tick-results.json`. The archived ARIS 5 Observer is invoked directly with signed traded notional. This one-hour comparison cannot establish relative accuracy.

## Live observations

The page records each closed-minute decision and each accepted prospective signal. It uses the first eligible fresh futures trade after receiving a final kline and checks an actual trade on either side of expiry. Only maintained feed coverage near expiry is scored. Opening the site in two tabs cannot allocate two signals to the same minute. Waiting decisions keep a rolling 24-hour local log; signal outcomes and cumulative counts are retained independently. Closing the page suspends observation. Changing chart timeframe does not change the prediction horizon.

The tested rule did not outperform the matched prior-day majority baseline or reach break-even at the illustrated payouts. Experimental live results are measured separately. No broker order API is connected.
