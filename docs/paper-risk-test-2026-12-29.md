# Short paper-risk test

The active strategy remains version 1. It uses one-minute underlying futures bars, EMA 5/13, comparable time-of-day RVOL of 1.8 or more, VWAP alignment and breakout confirmation. An eligible CE or PE needs a fresh book, a spread at or below 2%, and at least one lot on each side. The paper account starts with INR 100,000, targets 1% of starting cash as a per-trade risk budget, caps each trade at one lot, and models one tick of slippage.

The breakout compares the underlying close to the preceding bar's high or low, and the candle body must move in the selected direction by at least 30% of its range. The paper entry waits for a later fresh quote and expires after one minute. The active stop is 1.5 times the preceding option candle's range below the signal ask, rounded to the tick. Its target is twice that distance above the signal ask. The worker attempts to close at the stop, target, or 15 minutes before session end using the available bid and liquidity. No actual broker orders are sent. Gaps, stale data and liquidity can prevent a fill at the intended price.

The 2% stop and 5% or 10% targets below are research only and are not active.

The short research replay used the four saved sessions from 21-24 December 2026 with the current entries. A research guard limited simultaneous positions to one, sized risk from available cash and stopped new entries after a 2% realized daily loss. That stop is not guaranteed when prices gap.

| Stop / target | Closed paper simulations | Estimated net | Estimated fees | Max realized drawdown |
| --- | ---: | ---: | ---: | ---: |
| 2% / 5% | 66 | -INR 8,883.97 | INR 4,972.92 | INR 9,015.03 |
| 2% / 10% | 113 | -INR 8,970.50 | INR 8,317.05 | INR 11,794.18 |

The estimates use Upstox's published NSE equity-option 2026 schedule: flat INR 20 brokerage per executed order, exchange transaction charges, SEBI charges, GST, buy-side stamp duty and sell-side STT. Rounding, broker plans, and future rate changes can differ. See [Upstox brokerage charges](https://upstox.com/brokerage-charges/). No historical bid/ask depth was available. The replay uses candle prices and estimated slippage, and cannot reproduce actual fills. Four sessions are insufficient to establish safety or a preferred strategy.

Local paper fills created after enabling the NSE 2026 estimate store their fee model. Earlier fills retain their original flat-fee amounts and are not rewritten. The Replay screen still uses its older flat-fee model.
