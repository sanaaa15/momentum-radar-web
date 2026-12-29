import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
const api = process.env.NEXT_PUBLIC_API_ORIGIN;
if (api && ((!api.startsWith("https://") && api !== "http://127.0.0.1:8912") || new URL(api).origin !== api))
  throw Error("Expected HTTPS API origin without trailing slash");
await mkdir("public", { recursive: true });
await copyFile("notifications.js", "public/notifications.js");
await copyFile("logo.png", "public/radar128.png");
// The public instrument download may omit CORS headers. Ship only public
// contract identifiers so the scanner has the same local fallback as main.
const instrumentUrl = "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz";
const instrumentResponse = await fetch(instrumentUrl, {
  redirect: "error",
  signal: AbortSignal.timeout(30000),
});
if (!instrumentResponse.ok) throw Error(`NSE instrument download failed (${instrumentResponse.status})`);
const instrumentBytes = Buffer.from(await instrumentResponse.arrayBuffer());
if (instrumentBytes.length > 40 * 1024 * 1024) throw Error("NSE instrument download is too large");
const instruments = JSON.parse(instrumentBytes[0] === 0x1f
  ? gunzipSync(instrumentBytes)
  : instrumentBytes.toString("utf8"));
const contracts = instruments.filter((row) =>
  row.segment === "NSE_FO" && row.underlying_type === "EQUITY" &&
  ["FUT", "CE", "PE"].includes(row.instrument_type)
).map(({ segment, underlying_type, underlying_symbol, instrument_key, instrument_type, expiry,
  tick_size, lot_size, strike_price }) => ({
  segment, underlying_type, underlying_symbol, instrument_key, instrument_type,
  expiry, tick_size, lot_size, strike_price,
}));
if (!contracts.some((row) => row.instrument_type === "FUT") ||
    !contracts.some((row) => row.instrument_type === "CE") ||
    !contracts.some((row) => row.instrument_type === "PE")) {
  throw Error("Incomplete NSE instrument list");
}
await writeFile("public/nse-contracts.json.gz", gzipSync(JSON.stringify(contracts)));
await mkdir("public/radar", { recursive: true });
for (const file of [
  "browser-storage.js",
  "market-api.js",
  "feed-codec.js",
  "signal-engine.js",
  "browser-scanner.js",
]) {
  await copyFile(`../chrome-extension/${file}`, `public/radar/${file}`);
}
await writeFile(
  "public/_headers",
  (await readFile("_headers", "utf8"))
    .replace(
      /connect-src [^;]+/,
      "connect-src 'self' https://api.upstox.com https://assets.upstox.com wss://*.upstox.com " + (api || ""),
    )
    .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'"),
);
