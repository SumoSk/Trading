# BTC10 Gen 3.6

This is an experimental BTCUSDT USD-M direction engine. Chart timeframe never changes the prediction clock. No orders are submitted. The ARIS markdown and accuracy-review notes describe retired versions. Git history retains their implementations.

## Decision path

1. Combine 240 closed one-minute candles with the active USD-M perpetual Futures candle. Evaluate every 250 ms while the tab is visible. Confirm a candidate on the next continuous trade in the same UTC minute. Commit at most one entry per minute across tabs. Alert in-page for 12 seconds after the journal accepts it. The 10-minute clock starts at that trade. Live results use a new g34rt database and older closed-candle results remain exportable. The frozen model was fitted on complete candles, so archived accuracy cannot be transferred to intrabar inference.
2. Run `python research/futures_fit.py` to rebuild the five L2 logistic models using 11 standardized Futures columns from the chronological bank. Use the first 3,276 rows for fitting (ties excluded per horizon), leaving 820 for a chronological check. The 10-minute scorer alone got 407/819 non-ties right, 66/131 at >=56% side score. This does not validate the combined intrabar engine. Scores are not calibrated live probabilities. Neighbour distance ignores all cross-market columns. The model path additionally requires the sign of the 38 pre-existing 10-minute trees containing exclusively Futures splits, and confirmation from 15s flow and 30s price. Do not use legacy momentum/pullback profiles selected with Spot filters. Replay retains the older paired scoring function. No Spot price is fetched or read for live decisions, entry or settlement.
3. The base path requires 56% at ten minutes. A separate behavior path requires a historical setup direction or confirmed auction plus similar outcomes, asymmetric room, live pressure and Futures price agreement. Contradiction with a strong base returns WAIT. The directional test uses a Wilson lower bound over 54% for similar cases. This is an experimental heuristic, not a calibrated combined probability. For each pattern and initial side, eight profiles overall, measure non-overlapping outcomes at five horizons in 2023–25. Discard a directional edge if it fades by more than half before ten minutes or adjacent horizons disagree. These archives may support reversal even for an initially trending setup. The equilibrium layer below checks whether price is moving toward the pre-event range or forming a new base. The live auction separately tracks crossings of a frozen 30-minute level, absorption, acceptance, retest, rejection, expiry and invalidation on exchange ticks. Its timing thresholds are engineering hypotheses.
4. Require continuous trade pressure and fresh top-20 snapshots. Measure disjoint flow segments, net changes at overlapping price levels, wall persistence, actual traded quantity at wall prices and pressure acceleration. Displayed reductions can include trades and cancellations. Replenishment is inferred. Liquidations are observed samples. OI and longer windows are optional. The volume nodes approximate volume at typical bar prices.
5. Compare compact live vectors with local fully labelled rows from the preceding seven days. Choose up to 100 nearby examples at least 15 minutes apart. Strong opposite skew with at least 60 observations can veto a candidate. This heuristic does not recalibrate probability. Local history can differ across devices.
6. On the next continuous aggregate trade within five seconds, recompute pressure including the entry tick, liquidity, history matches, auction and all live filters. Reject if direction or decision path changes. Each version keeps a separate journal. Settle each accepted signal at the first contiguous aggregate trade crossing entry time plus 600 seconds. Missing data is never recorded as a loss. Entries can overlap. The observation ring stores proposed decisions, including WAIT, and future candle labels separately from actual trade outcomes. Closing the page stops sampling.

## Intrabar inputs
Keep exact per-execution boundaries for all six windows. The trailing 60 seconds of aggregate trades supply direction, effort, volume, range wicks and raw fill activity (neutral activity if constituent trade IDs are absent). Time features follow the current observation. Longer features and equilibrium still use UTC bars including the active bar. The original CatBoost weights remain frozen. These inputs need prospective validation. The confirmation path recomputes the full preview on the next tick using only Futures and records that preview only.

## Dynamic equilibrium

Find the first unresolved 1.25-band excursion within the last 15 closed candles in Futures. Freeze the preceding 30-minute VWAP and a width equal to the larger of volume-weighted closing-price deviation and 0.75 average candle range. Track normalized signed aggressive volume and price response over three earlier and two later minutes. A high cost with little movement does not by itself imply reversal.

The reference archive uses January 2023–November 2026 data. Within each state, side, original alignment and age group, space observations at least 15 minutes apart. Count which event happens first within 15 minutes, either crossing back within 0.45 widths or closing at least one width outside for three consecutive minutes. Live scoring pools counts across original alignment groups without reading a Spot state. These legacy sampling strata may overlap in time. Require a strict majority of resolved outcomes within ten minutes instead of averaging subgroup medians. Report each frequency by minute ten over all observations and conditional median delay among first events by minute fifteen. Separately measure the sign of ten-minute open-to-open returns. Level persistence and price direction are different outcomes.

Confirmed loss of support can veto continuation. A sustained migration with matching live pressure can veto fading the move. A separate directional candidate requires at least 200 cases, historical direction excluding 50% by the Wilson rule, at least 40% reaching the corresponding state first within ten minutes, conditional median at most ten minutes, adequate room, live book, flow, Futures price and neighbour confirmation. Do not assume that a held level implies continuation. The 3.6 pullback path requires Futures still in shift and at least 0.25 widths off their peaks, a fresh absorption reversal, opposite 15s flow and 15s/30s movement. It uses hold timing but requires the opposite ten-minute direction. These are experimental selection rules, not measured conditional performance. If archive direction is inconclusive, require a same-state live Wilson direction from at least 200 matured outcomes spaced 15 minutes apart. Conflicting significant directions block the proposal. At cold start or for rare groups this path may stay inactive. Do not treat archive summaries as performance of the combined system.

## Archived paired-model reproduction

Use Node 22+, Python with catboost 1.2.10, pandas 2.2.3, numpy and scipy. From the repository root, obtain BTCUSDT 1m archives from https://data.binance.vision/data/ under spot or futures/um followed by monthly or daily and klines/BTCUSDT/1m/. Download BTCUSDT-1m-DATE.zip and its .CHECKSUM. Rename with prefix s or f followed by DATE.zip and DATE.zip.CHECKSUM respectively. SHA256SUMS pins all 154 archives. Use monthly dates January 2023 through November 2026 and daily dates December 1–30, 2026. Rebuilding overwrites the generated model and parity fixture, so use a separate checkout when comparing versions.

```sh
python research/equilibrium-data.py /tmp/btc /tmp/eq.bin
node research/equilibrium.cjs /tmp/eq.bin > /tmp/equilibrium-history.js
cmp /tmp/equilibrium-history.js engine/equilibrium-history.js
node tests/equilibrium.cjs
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

## Adaptive filter in 3.6

Rebuild local expert weights from a rolling seven days of observations with a valid live vector. Each prediction uses only already completed ten-minute labels strictly before its boundary. Exclude ties and space samples ten minutes apart per regime, expert and direction. Apply two-day half-life decay, a neutral prior of 24 and a 40-sample minimum with effective mass at least 20. Keep the strongest contribution per correlated group. A net opposing weight of 0.20 pauses an entry.

Independently track accepted trade outcomes by source, regime and direction. Below 45% over at least 20 non-overlapping settled outcomes require net support above 0.05. Missing and tie outcomes have no effect. These experimental thresholds can only turn an entry into WAIT. They never invert direction, override an existing gate or modify CatBoost. Additionally separate entries into 0–19, 20–39 and 40–59 second phases. A phase needs at least 20 non-overlapping outcomes in the same regime, direction, version and decision source and a Wilson upper bound below 50% to veto. Per-version counters coexist with the original journal and cumulative totals. Each browser starts cold and must remain open to collect observations.
