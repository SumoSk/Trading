# BTC10 Gen 3.2

This is an experimental BTCUSDT USD-M direction engine. Chart timeframe never changes the prediction clock. No orders are submitted. The ARIS markdown and accuracy-review notes describe retired versions. Git history retains their implementations.

## Decision path

1. Pair 241 uninterrupted closed one-minute bars across Binance Futures and Spot. Capture live context at the Futures boundary. Wait up to four seconds for Spot. Never include an in-progress bar.
2. Derive 33 causal features covering returns through four hours, normalized impact, volume, signed taker flow, basis, activity, extremes and time. Five frozen CatBoost ensembles estimate direction at 1, 3, 5, 10 and 15 minutes. The calibrator combines raw tree margin with the distance-weighted signed outcome among 64 neighbours in a fixed 4,096-example archive. The ten-minute neighbour coefficient fitted to zero. The new decision layer uses neighbour outcomes independently without rewriting the calibrated CatBoost margin. Scores condition on non-ties.
3. The base path requires 56% at ten minutes. A separate behavior path requires a historical setup direction or confirmed auction plus similar outcomes, asymmetric room, live pressure and Spot agreement. Contradiction with a strong base returns WAIT. The directional test uses a Wilson lower bound over 54% for similar cases. This is an experimental heuristic, not a calibrated combined probability. For each pattern and initial side, eight profiles overall, measure non-overlapping outcomes at five horizons in 2023–25. Discard a directional edge if it fades by more than half before ten minutes or adjacent horizons disagree. These archives may support reversal even for an initially trending setup. The two disjoint VWAP windows (previous 30 minutes versus latest five) track potential shifts or returns separately in Spot and Futures for observation only. The live auction separately tracks crossings of a frozen 30-minute level, absorption, acceptance, retest, rejection, expiry and invalidation on exchange ticks. Its timing thresholds are engineering hypotheses.
4. Require continuous trade pressure and fresh top-20 snapshots. Measure disjoint flow segments, net changes at overlapping price levels, wall persistence, actual traded quantity at wall prices and pressure acceleration. Displayed reductions can include trades and cancellations. Replenishment is inferred. Liquidations are observed samples. OI and longer windows are optional. The volume nodes approximate volume at typical bar prices.
5. Compare compact live vectors with local fully labelled rows from the preceding seven days. Choose up to 100 nearby examples at least 15 minutes apart. Strong opposite skew with at least 60 observations can veto a candidate. This heuristic does not recalibrate probability. Local history can differ across devices.
6. On the next continuous aggregate trade within five seconds, recompute pressure including the entry tick, liquidity, history matches, auction and all live filters. Reject if direction or decision path changes. The g32 journal is separate from g31. Settle each accepted signal at the first contiguous aggregate trade crossing entry time plus 600 seconds. Missing data is never recorded as a loss. Entries can overlap. The observation ring stores proposed decisions, including WAIT, and future candle labels separately from actual trade outcomes. Closing the page stops sampling.

## Reproduction

Use Node 22+, Python with catboost 1.2.10, pandas 2.2.3, numpy and scipy. From the repository root, obtain BTCUSDT 1m archives from https://data.binance.vision/data/ under spot or futures/um followed by monthly or daily and klines/BTCUSDT/1m/. Download BTCUSDT-1m-DATE.zip and its .CHECKSUM. Rename with prefix s or f followed by DATE.zip and DATE.zip.CHECKSUM respectively. SHA256SUMS pins all 154 archives. Use monthly dates January 2023 through November 2026 and daily dates December 1–30, 2026. Rebuilding overwrites the generated model and parity fixture, so use a separate checkout when comparing versions.

```sh
python research/prepare.py /tmp/btc /tmp/rows.bin
OPENBLAS_NUM_THREADS=1 python research/train.py /tmp/rows.bin
python research/bodies.py /tmp/btc /tmp/allbody 2023-01 2025-12
node research/profiles.cjs /tmp/rows.bin /tmp/allbody > /tmp/profiles.js
cmp /tmp/profiles.js engine/profiles.js
python research/bodies.py /tmp/btc /tmp/body
node research/replay.cjs /tmp/rows.bin /tmp/body > research/replay.json
python research/december.py /tmp/dec /tmp/dec.bin
node research/forward.cjs /tmp/dec.bin > research/forward.json
node tests/behavior.cjs
```

Training covers 2023–25. Calibration uses January–March 2026. A 15-minute purge separates partitions. The April–November evaluation informed removal of the mandatory candle-pattern gate. December is a separate historical check on the previous 3.1 candle candidates only. Entry and exit proxies are minute opens. Overlapping observations are dependent. The final live auction, pressure, book, OI, memory, slippage and tick gates cannot be reconstructed from these candles. No reported archive metric represents the complete live system.
