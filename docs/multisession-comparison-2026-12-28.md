# Four-session historical strategy comparison

This is an isolated candle replay, not evidence of live profitability. It did not change the active strategy or paper account.

## Scope and assumptions

The study used the four NFO sessions on 21, 22, 23 and 24 December 2026. The current instrument list supplied 217 or 218 eligible equity futures universes per day. Four scanner variants shared the same starting cash of INR 100,000, maximum one lot, a nominal 1% per-trade risk budget, INR 20 per entry or exit fill, and one tick of slippage per side. Entry uses the next option candle's opening price. Completed prior-bar volume is a liquidity proxy. A candle touching both stop and target is resolved at the stop. Session-close exits start 15 minutes before the exchange close.

The extension variant uses the earlier extension's default signal checks and its underlying ATR stop and target. The earlier web variant uses the previous web strategy's checks, option-candle confirmation and underlying trailing exit. Both use the same normalized capital and cost assumptions as the other variants, so their results are not an exact reproduction of the earlier application. Current uses EMA 5/13, RVOL 1.8, VWAP and breakout with a two-risk target. Smaller target uses the same entries as current and a target five option ticks above the estimated entry. Faster uses EMA 3/8, RVOL 1.3, VWAP and breakout, and a five-tick target.

## Estimated results

| Variant | Closed trades | Wins / losses | Net after modeled costs | Modeled fees | Maximum realized drawdown |
| --- | ---: | ---: | ---: | ---: | ---: |
| Earlier extension | 878 | 262 / 615 | -INR 85,407.30 | INR 35,120 | INR 98,942.30 |
| Earlier web strategy | 47 | 22 / 25 | -INR 413.50 | INR 1,880 | INR 7,491 |
| Current | 659 | 151 / 508 | -INR 97,255.30 | INR 26,360 | INR 97,255.30 |
| Current entries, smaller target | 760 | 288 / 470 | -INR 99,057.05 | INR 30,400 | INR 99,117.05 |
| Faster entries, smaller target | 771 | 281 / 488 | -INR 99,065.15 | INR 30,840 | INR 99,125.15 |

Breakeven outcomes are included in closed trades but omitted from wins and losses. All variants finished without modeled open positions. The smaller-target variant can have a different number of trades because earlier exits change cash and position availability.

## Validation and limits

The saved dataset contains histories for 1,460 option contracts and 435 futures. Some selected option-session histories contained no usable candles: 12 for the extension variant, one for earlier web, and 17 each for current, smaller target and faster. Futures histories were incomplete for 8, 37, 18 and 6 instruments respectively across the four sessions; scanning stops at the first missing candle for an instrument.

No historical order book was available. The model cannot verify quote freshness, actual bid/ask spreads, depth, partial fills or live notification delivery. Its flat fee excludes statutory charges, and candle-based stop fills can understate losses. Completed option-candle marks are not executable bids, and intra-minute drawdown is not captured. The analysis used the current instrument master, which cannot prove every strike was listed on each past date and omits contracts that have since expired. These limitations can change both the number and outcome of trades.

The earlier web variant had the lowest estimated loss and realized drawdown in this four-session sample. All five variants were negative, and missing market depth and instrument-history uncertainty prevent a reliable live ranking. No active settings were changed. A longer, point-in-time comparison using recorded depth, complete contract metadata, full costs and out-of-sample paper results is needed before selecting a different live configuration.

## Reproduction

The research data is kept locally under `.research-data/multisession` and is excluded from Git. It contains no broker token. With the saved dataset present, rerun analysis using the exported `analyze` function from `backend/research_multisession.cjs`. The acquisition wrapper `python -m backend.research_local` reads the encrypted local broker connection and uses resumable, rate-limited batches. Do not commit the local database, token, or raw market dataset.
