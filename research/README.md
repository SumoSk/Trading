# BTC10 live experiment

The live entry point runs BTC10-2.0, the fixed 30-minute VWAP reversion rule. The new prospective journal is `btc10-prospective-v2`. The Research page can export the separate BTC10-1.0 history from the same device. For a full pre-change checkout use `archive/btc10-v1-aa040c9`. The archived BTC10-1.0 implementation is `engine/btc10-v1.cjs`. The older ARIS workspace is available via `legacy.html`.

## Reproduction

`node research/verify-vwap.cjs` replays the deployed and archived engines on identical BTCUSDT Futures minutes from April and May 2026. It checks every evaluated action against the audited VWAP rule before comparing non-overlapping signals. See `vwap-verification.json`. Live trade prices and candle-open proxies are recorded separately. The live result counters also score constant HIGH and LOW at the exact same entry and expiry.

### Earlier BTC10-1.0 studies

`node research/walk-forward.cjs` downloads Binance USD-M BTCUSDT minute klines for the eight prespecified four-day blocks and prints the report. Compare with `results.json`. No parameter selection is performed per fold. All candidate features precede entry. Each first-day majority label matures before testing. Each candidate trades at most once per 11 minutes. Equal exits are refunded for payout calculations. Gaps between folds do not contribute to consecutive losses.

The separate paired aggregate-trade case used 2026-12-09 23:00 to 2026-12-10 00:00 UTC. Use Binance public USD-M daily BTCUSDT aggTrades for 2026-12-09 and the corresponding 1m kline archive. Pass `node research/tick-replay.cjs input.json` an object with `start` and `end` in milliseconds, 120 Binance-format `bars` starting 60 minutes before `start`, and `ticks` sorted by aggregate ID 3616368451 through 3616456918 inclusive. A tick is [aggregate ID, price, quantity, exchange milliseconds, buyer-is-maker as 0 or 1]. Results are in `tick-results.json`. The archived ARIS 5 Observer is invoked directly with signed traded notional. This one-hour comparison cannot establish relative accuracy.

## Live observations

The page records each closed-minute decision and each accepted prospective signal. It uses the first eligible fresh futures trade after receiving a final kline and checks an actual trade on either side of expiry. Only maintained feed coverage near expiry is scored. Opening the site in two tabs cannot allocate two signals to the same minute. Waiting decisions keep a rolling 24-hour local log; signal outcomes and cumulative counts are retained independently. Closing the page suspends observation. Changing chart timeframe does not change the prediction horizon.

The tested rule did not outperform the matched prior-day majority baseline or reach break-even at the illustrated payouts. Experimental live results are measured separately. No broker order API is connected.

## Source audit

* The initial standalone app and early V5 event engine evolved into regime scoring. V6.2/V6.3 inverted final directions, V6.4 restored them, V6.5 inverted again. A historical hit rate pooling those policies measures different strategies. Reference snapshots include fd00d78, 2179839, 8483ab6 and dc98b61.
* V6.6 and V7.x added type-specific direction and phase routing; ARIS 1.x used directional bias, setup and timing gates. Some legacy HIGH/LOW percentages were transformed scores. They are not carried into this page as empirical probabilities.
* ARIS 2 used observation and confirmation, ARIS 3.x used structure, episodes, an optional Elliott policy and the stage-specific 3.2 modules, and ARIS 4 was range-specific. Regression coverage is retained against the archived entry point. A faithful historical comparison for every older model would require the feeds available to each strategy, including historical book data where used.
* ARIS 5 was an additional observer mounted beneath the old journal. Its hook ran inside the previous analysis path. The new root no longer loads that chart/analysis bootstrap or any training, current-analysis or legacy strategy scripts. The paired replay loads the actual V5 research module offline.
