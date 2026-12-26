import test from "node:test";
import assert from "node:assert/strict";
import { Supervisor, inWindow } from "./lifecycle.mjs";
const open = Date.parse("2026-01-05T03:30:00Z");
test("IST prewarm and market close boundaries", () => {
  assert.equal(inWindow(open - 1), false);
  assert.equal(inWindow(open), true);
  assert.equal(inWindow(open + 390 * 60000), false);
});
test("prewarmed scanner stays resident until the socket window", async () => {
  const service = new Supervisor();
  let starts = 0;
  const start = () => {
    starts++;
    return {
      active: true,
      engine: { session: { start: open + 900000 } },
      tick() {},
      stop() {},
    };
  };
  await service.tick(open, start);
  await service.tick(open + 480000, start);
  assert.equal(starts, 1);
});
test("alarm and cron share a scanner and recover a disconnected feed", async () => {
  const service = new Supervisor();
  let starts = 0,
    stops = 0;
  const start = () => {
    starts++;
    return {
      active: true,
      tick() {},
      stop() {
        stops++;
      },
    };
  };
  await Promise.all([service.tick(open, start), service.tick(open, start)]);
  assert.equal(starts, 1);
  await service.tick(open + 100000, start);
  assert.equal(starts, 2);
  service.scanner.socket = { readyState: 1 };
  assert.equal(await service.tick(open + 400000, start), "connected");
  assert.equal(await service.tick(open + 390 * 60000, start), "outside");
  assert.equal(stops, 2);
});
test("a failed boot does not lock out the next alarm", async () => {
  const service = new Supervisor();
  await assert.rejects(
    service.tick(open, () => {
      throw Error();
    }),
  );
  assert.equal(
    await service.tick(open + 60000, () => ({ active: true })),
    "warming",
  );
});
