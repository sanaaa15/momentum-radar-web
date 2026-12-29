# Momentum Radar dashboard

The Cloudflare Pages dashboard uses the shared Chrome scanner directly in the browser. It needs no hosted Python API or local server. Connect an Upstox access token in the dashboard to start scanning the eligible NSE F&O universe.

The token is encrypted in the browser profile with Web Crypto and IndexedDB. Market data, alerts, alert actions, and paper records stay in that browser profile. The app does not send broker credentials or market data to a Momentum Radar server, and it never places broker orders.

## Runtime limits

- Keep the dashboard open in Chrome for scanning and automatic paper simulation. Closing Chrome, closing the tab, or sleeping the computer stops the scanner.
- Browser notifications use the Notifications API while the page is running. A browser-only setup cannot deliver new alerts after Chrome has closed.
- Paper records are local to the browser profile. They do not synchronize between devices. The existing shared paper engine uses top-of-book quotes and simulated one-tick slippage. Its P&L report estimates NSE option charges and does not reproduce broker contract notes.
- The Replay and Algo configuration APIs still require browser-side implementations. They are not provided by the existing trial Worker.
- A browser WebSocket connection and API CORS behavior must be verified with the user’s Upstox token before claiming live connectivity.

## Build and tests

From `momentum-web` run:

```sh
npm ci
npm run build
npm test
```

`npm test` runs a Playwright browser-flow test with mocked scanner responses. `npm run test:visual` captures the current layout and should be used with a separate screenshot output directory when comparing designs.

Cloudflare Pages uses the static output in `dist`. Set the framework preset to None, the build command to `node momentum-web/build.mjs`, and the output directory to `momentum-web/dist`. This browser-only build requires no backend URL or deployment secrets.
