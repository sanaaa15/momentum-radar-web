# Preliminary paper strategy comparison

The active strategy was not changed. This study uses data available on 28 December 2026 and is too small and incomplete to select a strategy.

## Entry candidates

At 10:04:52 IST, completed one-minute underlying futures candles were evaluated for nine instruments selected because they had already produced alerts that morning. The earlier extension's default scanner rules produced 11 directional candidates, the active EMA 5/13 and 1.8 RVOL rules produced 64, and a draft using EMA 3/8 and 1.3 RVOL with VWAP and breakout produced 71.

These counts are not actual alerts or trades. The same completed-bar cutoff was used for each variant, but the comparison omits historical spreads, depth, live quote freshness, and actual contract selection. The sample is selected after observing current-strategy alerts, so it cannot represent the entire market or fairly estimate the earlier strategy's frequency.

## Target experiment

At 10:03:02 IST, five actual paper entries were assessed against the completed intraday option candles available at that time. Both scenarios use the same observed entry and stop. One uses the original signal target. The other uses a target five option ticks above the fill. The model excludes the entry candle, applies the recorded entry fee, assumes INR 20 exit fee and one tick exit slippage, resolves a candle touching both stop and target at the stop, and leaves positions unresolved when neither is reached.

| Paper entry | Original target, estimated net | Five-tick target, estimated net |
| --- | ---: | ---: |
| RELIANCE 1230 PE | -INR 765 | -INR 765 |
| HDFCBANK 860 CE | unresolved | unresolved |
| SBIN 1100 CE | -INR 527.50 | -INR 527.50 |
| VOLTAS 1120 CE | -INR 415 | +INR 35 |
| SBIN 1090 PE | -INR 865 | +INR 110 |

These are hypothetical candle outcomes, not additional executions. The model excludes historical order-book conditions, spread and exchange charges. It also assumes a fill at the target or stop less one tick. The actual RELIANCE paper trade lost INR 1,065, INR 300 more than the candle estimate, demonstrating that the execution approximation can materially understate losses.

This does not compare the earlier extension's complete paper execution and exits, assess portfolio drawdown, or establish net profitability. More matched sessions, point-in-time instrument metadata, and recorded quotes and depth are needed before comparing false signals, execution quality and drawdown or activating a different configuration.

## Reproduction

With the local database and broker connection configured, run:

    python -m backend.compare_signal_candidates
    python -m backend.compare_paper_targets

The first command selects instruments already present in the local alert history. Both read broker data for the current session and do not modify live settings or create trades. Results change as new completed candles and paper entries arrive.
