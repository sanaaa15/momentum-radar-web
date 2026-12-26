import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readFileSync } from "node:fs";
test("local workerd boots without secrets, denies HTTP and accepts scheduled events", async () => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      durableObjectsPersist: ".wrangler/test",
      workers: [
        {
          name: "test",
          modules: true,
          script: readFileSync("dist/worker.js", "utf8"),
          compatibilityDate: "2026-06-20",
          durableObjects: {
            SCANNER: { className: "MarketScanner", useSQLite: true },
          },
          outboundService: () => {
            throw Error("Unexpected network request");
          },
        },
      ],
    }),
  );
  try {
    assert.equal((await mf.dispatchFetch("https://example.test/")).status, 404);
    const worker = await mf.getWorker("test");
    const result = await worker.scheduled({ cron: "*/5 3-10 * * *" });
    assert.equal(result.outcome, "ok");
  } finally {
    await mf.dispose();
  }
});
