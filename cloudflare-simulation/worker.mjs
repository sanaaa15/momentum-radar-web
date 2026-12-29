// Simulation only: no external feeds, credentials, or order execution.
const INTERVAL = 5000;
const initial = () => ({ version: 1, running: false, step: 0, previous: {}, directions: {}, rows: [], events: [], updatedAt: null });
const reply = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

function advance(state, now) {
  const phase = state.step % 24;
  const prices = [100 + Math.min(phase, 12) * .65 - Math.max(0, phase - 12) * .9,
    150 - Math.min(phase, 12) * .8 + Math.max(0, phase - 12) * 1.1];
  const events = [];
  state.rows = ["DEMO-A", "DEMO-B"].map((symbol, i) => {
    const price = Number(prices[i].toFixed(2));
    const previous = state.previous[symbol];
    const change = previous ? (price / previous - 1) * 100 : 0;
    const rvol = phase ? 3 : 1;
    const direction = change > .25 ? "CE" : change < -.25 ? "PE" : null;
    if (direction && rvol >= 2 && direction !== state.directions[symbol]) {
      state.directions[symbol] = direction;
      events.push({ id: `${state.step}-${symbol}`, type: "momentum", symbol, direction, demo: true, timestamp: now });
    }
    state.previous[symbol] = price;
    return { symbol, price, rvol, change: Number(change.toFixed(2)), direction: state.directions[symbol] || null };
  });
  state.events = [...events, ...state.events].slice(0, 100);
  state.step++;
  state.updatedAt = now;
  return state;
}

export class Simulation {
  constructor(ctx) { this.ctx = ctx; }
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/status") {
      return reply({ mode: "simulation", ...((await this.ctx.storage.get("state")) || initial()) });
    }
    if (request.method !== "POST" || !["/start", "/stop"].includes(path)) return reply({ error: "not found" }, 404);
    const state = await this.ctx.storage.transaction(async () => {
      const tx = this.ctx.storage;
      const state = (await tx.get("state")) || initial();
      state.running = path === "/start";
      await tx.put("state", state);
      if (state.running) {
        if ((await tx.getAlarm()) === null) await tx.setAlarm(Date.now() + INTERVAL);
      } else await tx.deleteAlarm();
      return state;
    });
    return reply({ mode: "simulation", ...state });
  }
  async alarm() {
    await this.ctx.storage.transaction(async () => {
      const tx = this.ctx.storage;
      const state = (await tx.get("state")) || initial();
      if (!state.running) return;
      advance(state, Date.now());
      await tx.put("state", state);
      await tx.setAlarm(Date.now() + INTERVAL);
    });
  }
}

async function authenticated(request, secret) {
  if (typeof secret !== "string" || secret.length < 32) return false;
  const auth = request.headers.get("Authorization") || "";
  const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(auth);
  if (!match || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return false;
  const encoder = new TextEncoder();
  const [actual, expected] = await Promise.all([crypto.subtle.digest("SHA-256", encoder.encode(match[1])), crypto.subtle.digest("SHA-256", encoder.encode(secret))]);
  return crypto.subtle.timingSafeEqual(actual, expected);
}
const allowedOrigins = new Set(["https://momentum-radar-web.pages.dev", "http://127.0.0.1:8785"]);
function cors(response, origin) {
  const headers = new Headers(response.headers);
  headers.set("Vary", "Origin");
  if (origin && allowedOrigins.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(response.body, { status: response.status, headers });
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (request.method === "OPTIONS") {
      const method = request.headers.get("Access-Control-Request-Method");
      const headers = (request.headers.get("Access-Control-Request-Headers") || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
      if (!allowedOrigins.has(origin) || !["GET", "POST"].includes(method) || headers.some(h => h !== "authorization")) return reply({ error: "forbidden" }, 403);
      return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Authorization", "Vary": "Origin", "Cache-Control": "no-store" } });
    }
    if (origin && !allowedOrigins.has(origin)) return reply({ error: "forbidden" }, 403);
    if (!(await authenticated(request, env.SIMULATION_API_TOKEN))) return cors(reply({ error: "unauthorized" }, 401), origin);
    const path = new URL(request.url).pathname;
    if (!((request.method === "GET" && path === "/status") || (request.method === "POST" && ["/start", "/stop"].includes(path)))) return cors(reply({ error: "not found" }, 404), origin);
    const id = env.SIMULATION.idFromName("single-simulation");
    return cors(await env.SIMULATION.get(id).fetch(new Request(`https://simulation.internal${path}`, { method: request.method })), origin);
  }
};
