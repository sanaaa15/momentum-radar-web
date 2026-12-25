# Momentum Radar web app

Each person opens the same HTTPS site and connects their own read-only Upstox Analytics Token. The browser connects directly to Upstox for that person's analysis. Keep tokens, market data and activity private. The site starts disconnected on a new browser profile. A remembered token is encrypted and kept in that site's browser storage. It reconnects on the next visit.

Click **Enable Desktop Alerts** on Windows or macOS. During the trading day, leave the browser tab open and the computer awake. A suspended tab or stopped browser can interrupt scanning. Chrome and operating system notification settings control banner visibility.

The scanner waits for a 14-bar ATR. Both EMAs must slope in the trade direction, with at least two of the last three moves aligned and a net move of at least 0.75 ATR. The one-minute close must clear the preceding ten-minute extreme by 0.1 ATR, finish in the directional fifth of the candle and be on the matching side of VWAP. The body must cover half the range and volume must reach twice the preceding three-minute mean. A move more than 1.5 ATR from EMA 5 requires a pullback of at least 0.5 ATR and a new qualifying close. Alerts require five lots traded in the option during that minute and a fresh book with a spread of at most 2% and at least one lot on each side. A continuous setup generates one alert.

The entry also requires a retest. One of the two preceding minutes must have retraced by at least 0.25 ATR and held the correct side of EMA 13 and VWAP, or an extended move must have completed its pullback. The option must finish higher in the top 30% of its range.

**Historical Replay** uses the same futures rules and a separate ₹50,000 account. Connect Upstox and choose a recent trading date. It loads the current instrument list, checks NFO hours and fetches one-minute candles. Loading the full universe can take several minutes. Play, step one minute at a time, or run to the close. It automatically simulates one lot per eligible setup with available cash. Fills use the next option candle's open and marks use completed closes. Historical candles lack depth, spreads and tick timing, so the results are estimates. Incomplete histories stop new signals at the first gap. Contracts absent from the current list cannot be reconstructed. Replay does not send desktop notifications or modify live trades.

The daily paper account starts with ₹50,000. Choose **Take paper trade** within one minute of an alert. The simulator reserves one lot, then waits up to ten seconds for a fresh eligible ask and a current futures trade. The 1.5 ATR stop and 3 ATR target use completed futures candles. A 5% premium drop generates a warning. Manual and automatic exits wait for a fresh bid with sufficient size. Gross P&L uses the last bid for open positions and the exit bid for closed positions. The ledger stays in this browser profile. Keep a single dashboard tab open during the session.

## Build and preview

Run `node momentum-web/build.mjs` from the repository root. To preview locally, run `python -m http.server 8785 --bind 127.0.0.1 --directory momentum-web/dist` and open http://localhost:8785.

## Cloudflare Pages

Connect a private GitHub repository containing the two source directories `momentum-web` and `chrome-extension` to a Cloudflare Pages project. Set the production branch to `main`, framework preset to None, build command to `node momentum-web/build.mjs`, and output directory to `momentum-web/dist`. No deployment secrets or environment variables are needed. Use the same production link on both computers. Each push to the production branch rebuilds the site. The new version loads on the next visit or refresh. An open page shows **Load update** when it detects a new version, so the scanner can stay connected until you choose to reload. Restrict the production URL to the intended users where supported by your hosting setup.

The build downloads Upstox's public instrument list and packages only NSE equity derivative identifiers and contract specifications. The browser uses this snapshot if the public download fails. Rebuild to refresh it after contract expiry. The bundle contains no credentials, prices or trading records. Each user supplies their own token and accesses their own direct broker feed.
