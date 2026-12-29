import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
const api = process.env.NEXT_PUBLIC_API_ORIGIN;
if (api && ((!api.startsWith("https://") && api !== "http://127.0.0.1:8912") || new URL(api).origin !== api))
  throw Error("Expected HTTPS API origin without trailing slash");
await mkdir("public", { recursive: true });
await copyFile("notifications.js", "public/notifications.js");
await copyFile("logo.png", "public/radar128.png");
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
