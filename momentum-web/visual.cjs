const { chromium } = require("@playwright/test");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const preview = process.env.PAGES_PREVIEW;
  if (preview)
    assert.match(
      preview,
      /^https:\/\/[a-f0-9]+\.momentum-radar-web\.pages\.dev$/,
    );
  try {
    const p = await browser.newPage({
      viewport: { width: 1440, height: 1010 },
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    if (!preview)
      await p.route("http://localhost/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        return route.fulfill({
          path: "out" + (path === "/" ? "/index.html" : path),
        });
      });
    await p.goto(preview || "http://localhost/");
    if (preview) {
      await p.waitForFunction(
        async () => !!(await navigator.serviceWorker.getRegistration())?.active,
        null,
        { timeout: 15000 },
      );
    }
    await p
      .getByText("Market service is not configured.")
      .waitFor({ timeout: 5000 });
    for (const name of [
      "Alerts",
      "View All",
      "Upstox Token",
      "Paper Trades",
      "Replay",
      "Algo",
    ]) {
      await p.getByRole("button", { name, exact: true }).click();
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({
        path: (preview ? "out/preview/" : "screens/") + name + ".png",
      });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (await p.locator("dialog").count()) await p.keyboard.press("Escape");
    }
    await p.setViewportSize({ width: 390, height: 844 });
    for (const name of ["Alerts", "Paper Trades", "Replay", "Algo"]) {
      await p.getByRole("button", { name, exact: true }).click();
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name + " overflows on mobile",
      );
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
