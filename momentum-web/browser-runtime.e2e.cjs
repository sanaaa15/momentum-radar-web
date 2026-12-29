const { chromium } = require("@playwright/test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve("out");
const cataloguePath = path.join(root, "nse-contracts.json.gz");
assert.ok(fs.existsSync(cataloguePath), "build must ship the local NSE instrument fallback");
assert.equal(fs.readFileSync(cataloguePath)[0], 0x1f, "instrument fallback must be gzip data");
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  const file = path.join(root, pathname === "/" ? "index.html" : pathname);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  if (pathname.startsWith("/radar/")) { res.writeHead(200, {"Content-Type":"text/javascript"}).end(""); return; }
  fs.readFile(file, (error, data) => {
    if (error) { res.writeHead(404).end(); return; }
    res.writeHead(200, {"Content-Type":file.endsWith(".js")?"text/javascript":"text/html"}).end(data);
  });
});

(async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ permissions: ["notifications"] });
    await context.addInitScript(() => {
      const values = new Map();
      class MockNotification {
        static permission = "granted";
        static requestPermission = async () => "granted";
        onclick = null;
        constructor() {}
      }
      Object.defineProperty(window, "Notification", { value: MockNotification, configurable: true });
      window.RadarMarket = { dayOf: ms => new Date(ms).toISOString().slice(0,10) };
      window.RadarStorage = {
        rememberToken: async token => values.set("token", token),
        readToken: async () => values.get("token") ?? null,
        forgetToken: async () => values.delete("token"),
        journalDay: async () => [], journalRows: async () => {},
        get: async key => values.get(key), put: async (key, value) => values.set(key, value),
      };
      window.RadarBrowserScanner = { BrowserScanner: class {
        constructor(token, options) { this.options = options; this.token = token; }
        async start() {
          if (this.token.startsWith("bad")) {
            this.errorCode = 401;
            this.options.onAuthError();
            return;
          }
          const at = Date.now();
          this.options.emit({ status:"Scanning", now:at, rows:[{
            symbol:"NIFTY", side:"CALL", at, until:at+60000, volume:2.4,
            analysis:{ strike:24000, lot:25, ask:100, bid:99.5, tick:.05, stop:95, target:110,
              ema5:100, ema13:99, vwap:99, price:100, volume:12500, ltq:25, bidSize:100, askSize:100, buy:5000, sell:4000 }
          }] });
        }
        stop() {}
      }};
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByPlaceholder("Paste Access Token").fill("test-token-12345678901234567890");
    await page.getByRole("button", {name:"Connect Upstox"}).click();
    await page.getByText("Upstox Connected · Browser Scan", {exact:true}).waitFor();
    await page.getByRole("dialog").getByRole("heading", {name:/NIFTY 24000 CE/}).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("switch", {name:"Desktop Notifications"}).click();
    assert.equal(await page.getByRole("switch", {name:"Desktop Notifications"}).getAttribute("aria-checked"), "true");

    const rejected = await context.newPage();
    await rejected.goto(`http://127.0.0.1:${server.address().port}/`);
    await rejected.getByPlaceholder("Paste Access Token").fill("bad-test-token-12345678901234567890");
    await rejected.getByRole("button", {name:"Connect Upstox"}).click();
    await rejected.getByRole("alert").filter({hasText:"Upstox rejected the token (HTTP 401)"}).first().waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
