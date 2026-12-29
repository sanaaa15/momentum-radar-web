# Momentum Radar for Chrome

Momentum Radar runs inside desktop Chrome on Windows and macOS. Each person connects their own Upstox Analytics Token. The scanner is read-only and its trades are simulations.

## Installation

1. Extract the shared ZIP to a permanent folder. Use Chrome 120 or newer.
2. Open `chrome://extensions`, enable Developer mode, select **Load unpacked**, and choose the **chrome-extension** folder containing `manifest.json`.
3. Pin and open Momentum Radar. Enter your own Analytics Token from [Upstox Developer Apps](https://account.upstox.com/developer/apps), select **Remember token securely**, and click **Connect scanner**.
4. Select **Test notification** to check the alert card and Chrome notification.

An existing user of the older scanner must enter the token once after upgrading. The old operating-system credential vault is separate from Chrome's browser profile. The extension encrypts the token with a non-exportable browser key and stores it in the local browser profile. Access to that profile or the extension can permit use of the token. The token is reused until Upstox rejects it. **Forget saved token** removes the saved token.

Chrome must be running and the computer awake and online for scanning and alerts. If Chrome is closed or the computer sleeps, alerts are missed while it is offline. On restart the extension reconnects using a valid saved token. Chrome and operating-system notification settings can affect notification visibility.

## Morning brief and alerts

Connect before 08:10 IST for the 08:30 brief. It shows previous-session breadth, top three gainers, unusual volume and coverage, and stays visible throughout the day. News is disabled.

The scanner tracks pinned stock futures and evaluates completed one-minute bars. The opening regime runs from the 09:15 candle close through 09:25. It checks a previous-session high/low break, candle close location, the 10-session same-minute average volume, and half of the prior-session 14-period five-minute ATR. The intraday regime runs 09:25–14:45 and checks EMA(5/13), VWAP, a five-candle breakout, historical or previous-20-bar volume, and a two one-minute ATR VWAP distance limit. Signals require an ATM option with an absolute delta from 0.45 to 0.60, a quote no older than two seconds, two lots of displayed depth on both sides, and the regime's spread limit. Missing baselines, Greeks, depth, or fresh quotes suppress a signal. An alert includes its regime, volume basis, option quote, delta, risk distance and links to the Upstox and Zerodha option charts. Zerodha may require its own login.

The extension displays today's signals and opens a compact Chrome alert window for a fresh signal. The window remains for 60 seconds. Mark a signal **Taken** to monitor its option for a fresh bid at or below 95% of its signal-time ask. This is a warning and does not place an order or stop loss. **Mute** silences automatic alerts.

Each signal runs a one-lot paper simulation. Entries use ask plus one option tick of assumed slippage. Exits use bid minus one tick. The simulation uses a 2R target, a 1R premium stop, futures invalidation, a cost-adjusted breakeven stop at +1R, the 8/15-minute time stops, and a 15:10 IST square-off attempt. New entries stop at two concurrent positions, after a 15-minute stop-out cooldown for that symbol, or at -2.5R realized daily net P&L. The default risk budget assumes ₹500,000 of paper cash. Estimated costs assume ₹20 brokerage per side and a combined 0.15% statutory/venue-cost estimate per premium-side turnover. These are planning assumptions, not a verified broker charge schedule. The extension keeps a local diagnostic journal, accessible through **Export signal and paper-trade log**. It stores no token in the journal. Paper results do not establish actual fills or profitability. In-memory simulation positions may be lost if Chrome restarts.

Fresh completed futures candles are checked for futures-level paper invalidation, even if indicator history has a gap. Fresh option bids drive premium stops, targets and time exits. Recovered candles rebuild indicators and never generate late exits. When a simulated exit is triggered, Chrome shows a **PAPER EXIT** alert. Open paper positions can be restored from the local journal when the scanner restarts. Alerts depend on fresh market data arriving while Chrome and the computer are running, so timing is not guaranteed.

The feed uses Upstox market timings, instrument master, historical candles and V3 market data. Alerts depend on fresh provider data, the browser staying active, network and exchange conditions. The browser implementation needs further observation during an open market session.
