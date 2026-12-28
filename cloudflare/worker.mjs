import { DurableObject } from "cloudflare:workers";
import session from "../backend/session.cjs";
import { Supervisor, inWindow } from "./lifecycle.mjs";
import { authorized } from "./auth.mjs";
import { snapshot } from "./alerts.mjs";

export class MarketScanner extends DurableObject {
  supervisor = new Supervisor();
  async status() {
    const health = await this.ctx.storage.get("health");
    return {connected: !!this.env.UPSTOX_ACCESS_TOKEN, feed: health?.status ?? "unknown", checkedAt: health?.at ?? null};
  }
  async alerts() {
    const rows=await this.ctx.storage.list({prefix:"alert:",reverse:true,limit:500});
    return [...rows].map(([key,value])=>snapshot(key,value)).filter(Boolean)
      .sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
  }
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
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const headers = {"Cache-Control":"no-store", "Vary":"Origin", "X-Content-Type-Options":"nosniff"};
    if (origin && origin === env.APP_ORIGIN) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Credentials"] = "true";
      headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type";
      headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
    }
    if (request.method === "OPTIONS") return new Response(null,{status:origin === env.APP_ORIGIN ? 204 : 403, headers});
    if (origin && origin !== env.APP_ORIGIN) return new Response(null,{status:403,headers});
    if (!await authorized(request.headers.get("Authorization"), env.API_PASSWORD)) {
      headers["WWW-Authenticate"] = 'Basic realm="Momentum Radar", charset="UTF-8"';
      return new Response("Authentication required",{status:401,headers});
    }
    if (request.method !== "GET") return new Response(null,{status:405,headers});
    const path = new URL(request.url).pathname;
    if (!["/api/v1/broker/status","/api/v1/alerts"].includes(path)) return new Response(null,{status:404,headers});
    const stub = env.SCANNER.get(env.SCANNER.idFromName("owner"));
    return Response.json(path.endsWith("/alerts") ? await stub.alerts() : await stub.status(),{headers});
  },
};
