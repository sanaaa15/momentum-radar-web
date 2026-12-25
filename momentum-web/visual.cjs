const { chromium } = require("@playwright/test");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const p = await browser.newPage({
      viewport: { width: 1440, height: 1010 },
    });
    await p.route("http://localhost/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        path: "out" + (path === "/" ? "/index.html" : path),
      });
    });
    await p.goto("http://localhost/");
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
      await p.screenshot({ path: "screens/" + name + ".png" });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (await p.locator("dialog").count()) await p.keyboard.press("Escape");
    }
  } finally {
    await browser.close();
  }
})();
