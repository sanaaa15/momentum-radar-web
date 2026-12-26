import { DurableObject } from "cloudflare:workers";
import session from "../backend/session.cjs";
import { Supervisor, inWindow } from "./lifecycle.mjs";

export class MarketScanner extends DurableObject {
  supervisor = new Supervisor();
  async alarm() {
    await this.pulse();
  }
  async pulse() {
    const now = Date.now();
    const storage = this.ctx.storage;
    if (inWindow(now)) await storage.setAlarm(now + 60000);
    else await storage.deleteAlarm();
    let status;
    try {
      status = await this.supervisor.tick(now, async () => {
        const token = this.env.UPSTOX_ACCESS_TOKEN;
        if (!token) throw Error("Missing secret");
        const config = JSON.parse(this.env.STRATEGY_JSON);
        if (
          ![1, 3, 5].includes(config.timeframe_minutes) ||
          !Number.isInteger(config.ema_fast) ||
          !Number.isInteger(config.ema_slow) ||
          !(
            0 < config.ema_fast &&
            config.ema_fast < config.ema_slow &&
            config.ema_slow <= 500
          ) ||
          !Number.isFinite(Number(config.rvol_threshold)) ||
          !(config.rvol_threshold > 0) ||
          typeof config.vwap_required !== "boolean" ||
          typeof config.breakout_required !== "boolean"
        )
          throw Error("Invalid strategy");
        const symbols = new Set(
          this.env.WATCHLIST.split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
        if (!symbols.size || symbols.size > 10)
          throw Error("Invalid watchlist");
        const date = new Date(now).toISOString().slice(0, 10);
        return session.run(
          { date, token, config, live: true },
          {
            symbols,
            reject: () => this.supervisor.stop(),
            send: (row) => {
              if (row.outcome !== "ALERT") return;
              const key = ["alert", date, row.future, row.option, row.bar].join(
                ":",
              );
              this.ctx.waitUntil(
                storage.transaction(async (tx) => {
                  if (!(await tx.get(key)))
                    await tx.put(key, { row, config, received: Date.now() });
                }),
              );
            },
          },
        );
      });
    } catch (error) {
      status = error.message === "Closed" ? "closed" : "unavailable";
      if (status === "closed") await storage.deleteAlarm();
    }
    await storage.put("health", { status, at: now });
    return status;
  }
}
export default {
  async scheduled(event, env) {
    const stub = env.SCANNER.get(env.SCANNER.idFromName("owner"));
    const status=await stub.pulse();
    console.log("Scheduled scanner status",status);
  },
  fetch() {
    return new Response(null, { status: 404 });
  },
};
