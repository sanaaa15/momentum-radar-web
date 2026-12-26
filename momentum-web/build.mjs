import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cp, rm } from "node:fs/promises";
const cwd = fileURLToPath(new URL("./", import.meta.url));
const npm = (...args) =>
  execFileSync("npm", args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
if (process.env.CF_PAGES === "1") npm("ci", "--no-audit", "--no-fund");
npm("run", "build");
const dist = new URL("./dist/", import.meta.url);
await rm(dist, { recursive: true, force: true });
await cp(new URL("./out/", import.meta.url), dist, { recursive: true });
