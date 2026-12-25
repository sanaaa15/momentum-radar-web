# Momentum Radar web app

Each person opens the same HTTPS site and connects their own read-only Upstox Analytics Token. The browser connects directly to Upstox for that person's analysis. Keep tokens, market data and activity private. The site starts in demo mode on a new browser profile. A remembered token is encrypted and kept in that site's browser storage. It reconnects on the next visit.

Click **Enable desktop alerts** and **Test alert** on Windows or macOS. During the trading day, leave the browser tab open and the computer awake. A suspended tab or stopped browser can interrupt scanning. Chrome and operating system notification settings control banner visibility.

The scanner waits for a 14-bar ATR and a one-minute close beyond the preceding three closes. At least two of the last three moves must agree with the EMA 5/13 direction. The close must be on the matching side of VWAP, the candle body must cover at least half the range, and volume must reach twice the preceding three-minute mean. A move more than 1.5 ATR from EMA 5 requires a pullback of at least 0.5 ATR and a new qualifying close. Alerts require a fresh option book with a spread of at most 2% and at least one lot on each side. The scanner limits alerts to one per symbol, five minutes apart, up to ten daily.

The daily paper account starts with ₹50,000. Choose **Take paper trade** within one minute of an alert. The simulator reserves one lot, then waits up to ten seconds for a fresh eligible ask and a current futures trade. The 1.5 ATR stop and 3 ATR target use completed futures candles. A 5% premium drop generates a warning. Manual and automatic exits wait for a fresh bid with sufficient size. Gross P&L uses the last bid for open positions and the exit bid for closed positions. The ledger stays in this browser profile. Keep a single dashboard tab open during the session.

## Build and preview

Run `node momentum-web/build.mjs` from the repository root. To preview locally, run `python -m http.server 8785 --bind 127.0.0.1 --directory momentum-web/dist` and open http://localhost:8785. Test notices remain separate from the live scanner.

## Cloudflare Pages

Connect a private GitHub repository containing the two source directories `momentum-web` and `chrome-extension` to a Cloudflare Pages project. Set the production branch to `main`, framework preset to None, build command to `node momentum-web/build.mjs`, and output directory to `momentum-web/dist`. No deployment secrets or environment variables are needed. Use the same production link on both computers. Each push to the production branch rebuilds the site. The new version loads on the next visit or refresh. An open page shows **Load update** when it detects a new version, so the scanner can stay connected until you choose to reload. Restrict the production URL to the intended users where supported by your hosting setup.

The production bundle includes application code only. It does not include any account keys or market records. Review Upstox's API Usage Policy before making the site available to others. Each user supplies their own token and accesses their own direct broker feed. Shared displays, account pooling and server-side market-data relays are outside this design.
