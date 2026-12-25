# Momentum Radar web app

Each person opens the same HTTPS site and connects their own read-only Upstox Analytics Token. The browser connects directly to Upstox for that person's analysis. Keep tokens, market data and activity private. The site starts disconnected on a new browser profile. A remembered token is encrypted and kept in that site's browser storage. It reconnects on the next visit.

Click **Enable Desktop Alerts** on Windows or macOS. During the trading day, leave the browser tab open and the computer awake. A suspended tab or stopped browser can interrupt scanning. Chrome and operating system notification settings control banner visibility.

## Option Depth Research

Connect Upstox and enable **Observe Live Option Depth** in the research panel. This optional experiment uses the existing full-feed subscriptions for ATM calls and puts on RELIANCE, HDFCBANK, ICICIBANK, SBIN, AXISBANK, INFY, TCS and ITC. It does not change alerts, place orders or subscribe to additional instruments.

The top bid and ask quantities are resting orders. They can be cancelled and do not count individual buyers or sellers. Bid-heavy means at least 65% of the combined top-level quantity is on the bid; ask-heavy means at most 35%. Other samples are balanced. A sample needs at least one lot on each side, a spread of at most 2% and a feed timestamp within three seconds of receipt. Feed timestamps do not establish the age of each individual resting order.

Each option is sampled at most once per minute. The experiment compares the initial ask with the first eligible bid 60–70 seconds later. Missing follow-up quotes are marked missed. The dashboard shows positive outcomes and average percentage returns by group. Results exclude fees and slippage and are correlated across options and time. They cannot establish an independent win probability.

Samples are held in worker memory and can be exported as a CSV for private analysis. Disconnecting or reloading clears them. At most 8,000 samples are retained, with removed samples counted in the panel. No observations are uploaded. Keep exports private in accordance with Upstox’s market-data policy.

The scanner waits for a 14-bar ATR. Both EMAs must slope in the trade direction and be separated by at least 0.5 ATR. At least two of the last three moves must align, with a net move of at least 1 ATR. The one-minute close must clear the preceding ten-minute extreme by 0.1 ATR, finish in the directional 15% of the candle and be on the matching side of VWAP. The body must cover 65% of the range and volume must reach twice the preceding three-minute mean. A move more than 1.5 ATR from EMA 5 requires a pullback of at least 0.5 ATR and a new qualifying close. Alerts require five lots traded in the option during that minute and a fresh book with a spread of at most 2% and at least one lot on each side. A continuous setup generates one alert.

The entry needs a retest, a completed pullback or a breakout from a tight three-minute base. For a tight base the three closes must stay within 0.5 ATR on the correct side of EMA 13 and VWAP, followed by a 1.25 ATR move, 2.5Ã— volume and a close in the directional 10% of the range. The option must finish higher in the top 20% of its range with a body of at least half the range.

Three of four confirmations are required for a live alert, and automatic replay entries require all four. These are 2.5Ã— relative volume, a 1.25 ATR three-minute move, an 80% body and a close in the directional 10% of the range. Three confirmations allocate up to â‚¹12,500 and four allocate up to â‚¹20,000. Whole lots are limited by available cash and liquidity. Only one position can be active per stock.

**Historical Replay** uses a separate â‚¹50,000 account. From 09:16 through 09:25 IST, it uses an opening breakout rule. The completed futures candle must break the prior session high or low, close in the directional 30% of its range, and trade at least 1.5 times the average volume for that same minute across the prior ten sessions. Opening trades allocate at most â‚¹10,000, use a half prior-session 14-period five-minute ATR stop, a one-ATR target and an eight-minute time stop. Missing opening baselines suppress opening entries. From 09:25 onward, replay uses the existing futures strategy and its four-confirmation automatic-entry requirement. The opening rule is a separate simulation and has not been validated as profitable.

Connect Upstox and choose a recent trading date. Replay loads the current instrument list, checks NFO hours and fetches one-minute candles plus up to 28 calendar days of futures history for opening baselines. Loading the full universe can take longer than before. Play, step one minute at a time, or run to the close. It automatically sizes trades using the completed option candle's volume as a liquidity ceiling. Fills use the next option candle's open and marks use completed closes. Historical candles lack depth, spreads and tick timing, so the results are estimates. Incomplete histories stop new signals at the first gap. Contracts absent from the current list cannot be reconstructed. Replay does not send desktop notifications or modify live trades.

The daily paper account starts with â‚¹50,000. Choose **Take Paper Trade** within one minute of an alert. The simulator reserves the suggested quantity, then waits up to ten seconds for a fresh eligible ask and a current futures trade. The 1.5 ATR stop and 3 ATR target use completed futures candles. After a favourable close of at least 1.5 ATR, the stop trails the best close by 1 ATR. A 5% premium drop generates a warning. Manual and automatic exits wait for a fresh bid with sufficient size. Gross P&L uses the last bid for open positions and the exit bid for closed positions. The ledger stays in this browser profile. Keep a single dashboard tab open during the session.

After a replay reaches the close, choose **Download Replay P&L** for a CSV of filled trades, entry and exit times, realised and unrealised P&L, and the account summary. Unresolved trades are shown separately. The export excludes fees, taxes and slippage.

## Build and preview

Run `node momentum-web/build.mjs` from the repository root. To preview locally, run `python -m http.server 8785 --bind 127.0.0.1 --directory momentum-web/dist` and open http://localhost:8785.

## Cloudflare Pages

Connect a private GitHub repository containing the two source directories `momentum-web` and `chrome-extension` to a Cloudflare Pages project. Set the production branch to `main`, framework preset to None, build command to `node momentum-web/build.mjs`, and output directory to `momentum-web/dist`. No deployment secrets or environment variables are needed. Use the same production link on both computers. Each push to the production branch rebuilds the site. The new version loads on the next visit or refresh. An open page shows **Load update** when it detects a new version, so the scanner can stay connected until you choose to reload. Restrict the production URL to the intended users where supported by your hosting setup.

The build downloads Upstox's public instrument list and packages only NSE equity derivative identifiers and contract specifications. The browser uses this snapshot if the public download fails. Rebuild to refresh it after contract expiry. The bundle contains no credentials, prices or trading records. Each user supplies their own token and accesses their own direct broker feed.
