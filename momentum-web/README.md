# Momentum Radar web app

Each person opens the same HTTPS site and connects their own read-only Upstox Analytics Token. The browser connects directly to Upstox for that person's analysis. Keep tokens, market data and activity private. The site starts in demo mode on a new browser profile. A remembered token is encrypted and kept in that site's browser storage. It reconnects on the next visit.

Click **Enable desktop alerts** and **Test alert** on Windows or macOS. During the trading day, leave the browser tab open and the computer awake. A suspended tab or stopped browser can interrupt scanning. Chrome and operating system notification settings control banner visibility.

Signals show the selected option's contract, signal quote, relative volume and best bid to ask size ratio. A ratio of 1.5 means the best bid has 1.5 times the displayed quantity at the best ask. Quotes can change or disappear quickly. This measures displayed quantity and does not establish how many people are buying, whether a trade will fill or how risky it is. The ratio is context for both calls and puts and does not affect eligibility. The web app includes the 5% premium warning on signals manually marked Taken.

## Build and preview

Run `node momentum-web/build.mjs` from the repository root. To preview locally, run `python -m http.server 8785 --bind 127.0.0.1 --directory momentum-web/dist` and open http://localhost:8785. Test notices remain separate from the live scanner.

## Cloudflare Pages

Connect a private GitHub repository containing the two source directories `momentum-web` and `chrome-extension` to a Cloudflare Pages project. Set the production branch to `main`, framework preset to None, build command to `node momentum-web/build.mjs`, and output directory to `momentum-web/dist`. No deployment secrets or environment variables are needed. Use the same production link on both computers. Each push to the production branch rebuilds the site. The new version loads on the next visit or refresh. An open page shows **Load update** when it detects a new version, so the scanner can stay connected until you choose to reload. Restrict the production URL to the intended users where supported by your hosting setup.

The production bundle includes application code only. It does not include any account keys or market records. Review Upstox's API Usage Policy before making the site available to others. Each user supplies their own token and accesses their own direct broker feed. Shared displays, account pooling and server-side market-data relays are outside this design.
