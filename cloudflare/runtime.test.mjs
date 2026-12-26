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
    assert.equal((await mf.dispatchFetch("https://example.test/")).status, 401);
    const worker = await mf.getWorker("test");
    const result = await worker.scheduled({ cron: "*/5 3-10 * * *" });
    assert.equal(result.outcome, "ok");
  } finally {
    await mf.dispose();
  }
});

test("status requires valid credentials and permits only the configured browser origin", async () => {
  const password = "test-only-password-" + "x".repeat(32);
  const mf = new Miniflare(convertV4MiniflareOptions({
    durableObjectsPersist: ".wrangler/test",
    workers: [{name:"api-test", modules:true, script:readFileSync("dist/worker.js","utf8"),
      compatibilityDate:"2026-06-20",
      durableObjects:{SCANNER:{className:"MarketScanner",useSQLite:true}},
      bindings:{API_PASSWORD:password, APP_ORIGIN:"https://dashboard.example"},
      outboundService:()=>{throw Error("Unexpected network request")}
    }]
  }));
  try {
    const auth="Basic "+btoa("radar:"+password);
    const url="https://example.test/api/v1/broker/status";
    assert.equal((await mf.dispatchFetch(url)).status,401);
    assert.equal((await mf.dispatchFetch(url,{headers:{Authorization:auth,Origin:"https://attacker.example"}})).status,403);
    const response=await mf.dispatchFetch(url,{headers:{Authorization:auth,Origin:"https://dashboard.example"}});
    assert.equal(response.status,200);
    assert.equal(response.headers.get("access-control-allow-origin"),"https://dashboard.example");
    assert.deepEqual(await response.json(),{connected:false,feed:"unknown",checkedAt:null});
    assert.equal((await mf.dispatchFetch(url,{method:"POST",headers:{Authorization:auth}})).status,405);
  } finally { await mf.dispose(); }
});
