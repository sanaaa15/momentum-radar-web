type LiveSignal = {
  id: string; contract: string; direction: "CALL" | "PUT"; time: string;
  expiresAt: string; checks: string[]; status: string; entry: number;
  low: number; high: number; stop: number; target: number; lot: number;
  rvol: number; ema: string; ltp: number; bid: number; ask: number;
  buy: number; sell: number; volume: number; ltq: number;
  bidQty: number; askQty: number;
};
type ScanState = { status: string; rows: any[]; now: number; exits?: any[]; errorCode?: number };
type StorageApi = {
  rememberToken(token: string): Promise<void>; readToken(): Promise<string | null>;
  forgetToken(): Promise<void>; journalDay(day: string): Promise<any[]>;
  journalRows(rows: any[]): Promise<void>; get(key: string): Promise<any>;
  put(key: string, value: any): Promise<void>;
};
type RuntimeWindow = Window & {
  RadarStorage?: StorageApi;
  RadarBrowserScanner?: { BrowserScanner: new (token: string, options: any) => any };
  RadarMarket?: { dayOf(ms: number): string };
};

let scanner: any;
let latest: ScanState = { status: "Token required", rows: [], now: Date.now() };
let pendingStart: Promise<void> | undefined;
const listeners = new Set<(state: ScanState) => void>();
const decisions = new Map<string, string>();
const alerts = new Map<string, LiveSignal>();
let desktop = false;
let lastNotice = "";
let localStateLoaded = false;
const w = () => window as RuntimeWindow;
const today = () => w().RadarMarket?.dayOf(Date.now()) ?? new Date().toISOString().slice(0, 10);
function optionFee(side: "BUY" | "SELL", price: number, quantity: number) {
  const turnover = price * quantity;
  const brokerage = 20;
  const exchange = turnover * 0.0003553;
  const sebi = turnover * 0.000001;
  const gst = (brokerage + exchange) * 0.18;
  const tax = turnover * (side === "BUY" ? 0.00003 : 0.0015);
  return Math.round((brokerage + exchange + sebi + gst + tax) * 100) / 100;
}

async function loadScripts() {
  for (const file of ["browser-storage.js", "market-api.js", "feed-codec.js", "signal-engine.js", "browser-scanner.js"]) {
    if (file === "browser-storage.js" && w().RadarStorage) continue;
    if (file === "browser-scanner.js" && w().RadarBrowserScanner) continue;
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/radar/" + file;
      script.onload = () => resolve();
      script.onerror = () => reject(Error("Could not load browser scanner"));
      document.head.append(script);
    });
  }
  if (!w().RadarStorage || !w().RadarBrowserScanner) throw Error("Browser scanner unavailable");
  if (!localStateLoaded) {
    const saved = await w().RadarStorage!.get("alert-actions").catch(() => ({}));
    for (const [id, value] of Object.entries(saved ?? {})) if (typeof value === "string") decisions.set(id, value);
    desktop = (await w().RadarStorage!.get("desktop-notifications").catch(() => false)) === true;
    localStateLoaded = true;
  }
}

function mapSignal(row: any): LiveSignal | null {
  const a = row?.analysis;
  if (!a || !Number.isFinite(row.at) || !Number.isFinite(a.ask) || !Number.isFinite(a.lot)) return null;
  const id = [row.symbol, row.side, row.at].join("-");
  const tick = Number(a.tick) || 0.05;
  const distance = Math.max(tick, Math.ceil(((a.optionHigh ?? 0) - (a.optionLow ?? 0)) * 1.5 / tick) * tick);
  const action = decisions.get(id);
  return {
    id, contract: `${row.symbol} ${a.strike} ${row.side === "CALL" ? "CE" : "PE"}`,
    direction: row.side, time: new Date(row.at).toISOString(),
    expiresAt: new Date(row.until).toISOString(), checks: ["EMA", "VWAP", "RVOL", "Breakout"],
    status: action ?? (row.until > Date.now() ? "Snapshot" : "Expired"),
    entry: a.ask, low: a.ask - tick, high: a.ask + tick,
    stop: Number(a.stop) || Math.max(tick, a.ask - distance),
    target: Number(a.target) || a.ask + 2 * distance, lot: a.lot, rvol: row.volume,
    ema: `${a.ema5 ? "5" : "5"}/${a.ema13 ? "13" : "13"}`,
    ltp: Number(a.price), bid: Number(a.bid), ask: Number(a.ask),
    buy: Number(a.buy), sell: Number(a.sell), volume: Number(a.volume),
    ltq: Number(a.ltq), bidQty: Number(a.bidSize), askQty: Number(a.askSize),
  };
}

async function start(token: string) {
  if (pendingStart) return pendingStart;
  pendingStart = (async () => {
    await loadScripts();
    await w().RadarStorage!.rememberToken(token);
    scanner?.stop();
    const BrowserScannerClass = w().RadarBrowserScanner!.BrowserScanner;
    scanner = new BrowserScannerClass(token, {
      storage: w().RadarStorage,
      paper: true,
      morningBrief: false,
      taken: () => ({}),
      emit: (state: ScanState) => {
        latest = { ...state, errorCode: scanner?.errorCode };
        for (const row of state.rows ?? []) {
          const signal = mapSignal(row);
          if (signal) alerts.set(signal.id, signal);
        }
        void w().RadarStorage!.put("alerts-" + today(), [...alerts.values()]).catch(() => {});
        for (const fn of listeners) fn(state);
        if (desktop && state.status === "Scanning" && state.rows?.[0]) {
          const row = state.rows[0];
          const id = [row.symbol, row.side, row.at].join("-");
          if (row.until > Date.now() && id !== lastNotice && "Notification" in window && Notification.permission === "granted") {
            lastNotice = id;
            const signal = mapSignal(row);
            const notice = new Notification(`${row.side} · ${row.symbol}`, {
              body: `${signal?.contract ?? row.symbol} · Entry ${signal?.entry ?? "—"} · Stop ${signal?.stop ?? "—"} · Target ${signal?.target ?? "—"} · RVOL ${row.volume}× · Simulated only`,
              icon: "/radar128.png", silent: false,
            });
            notice.onclick = () => { window.focus(); location.hash = id; };
          }
        }
      },
      record: (row: any) => {
        const day = w().RadarMarket?.dayOf(row?.decision ?? row?.at ?? Date.now()) ?? today();
        void w().RadarStorage!.journalRows([{ day, row }]).catch(() => {});
      },
      onAuthError: () => { latest = { status: "Token rejected", rows: [], now: Date.now(), errorCode: scanner?.errorCode }; },
    });
    await scanner.start();
  })().finally(() => { pendingStart = undefined; });
  return pendingStart;
}

export function subscribeBrowserScanner(fn: (state: ScanState) => void) {
  listeners.add(fn); fn(latest); return () => listeners.delete(fn);
}

export async function browserApi<T>(path: string, body?: any): Promise<T> {
  await loadScripts();
  const storage = w().RadarStorage!;
  if (path === "broker/status") {
    const token = await storage.readToken();
    if (token && !scanner) await start(token);
    const failed = ["Token rejected", "Scanner startup failed"].includes(latest.status);
    const error = latest.status === "Token rejected"
      ? `Upstox rejected the token${latest.errorCode ? ` (HTTP ${latest.errorCode})` : ""}. Check that it is current, then reconnect.`
      : latest.status === "Scanner startup failed"
        ? latest.errorCode
          ? `Scanner setup failed (HTTP ${latest.errorCode}). Check the token's Upstox API access and retry.`
          : "Could not reach Upstox or load its market instruments. Check network access and retry."
        : "";
    return { connected: !!token && !failed, market: latest.status === "Market closed" ? "closed" : latest.status === "Scanning" ? "open" : "unknown", status: latest.status, error } as T;
  }
  if (path === "broker/connect") {
    if (typeof body?.token !== "string" || body.token.length < 20) throw Error("Paste a valid Upstox access token.");
    await start(body.token); return { connected: true } as T;
  }
  if (path === "broker/disconnect") {
    scanner?.stop(); scanner = undefined; await storage.forgetToken();
    latest = { status: "Token required", rows: [], now: Date.now() }; alerts.clear();
    return { connected: false } as T;
  }
  if (path === "alerts") {
    const saved = await storage.get("alerts-" + today()).catch(() => []);
    for (const signal of Array.isArray(saved) ? saved : []) if (signal?.id) alerts.set(signal.id, signal);
    return [...alerts.values()].sort((a, b) => Date.parse(b.time) - Date.parse(a.time)) as T;
  }
  const action = path.match(/^alerts\/(.+)\/actions$/);
  if (action) {
    const value = body?.action === "took_trade" ? "Traded" : "Skipped";
    decisions.set(decodeURIComponent(action[1]), value);
    await storage.put("alert-actions", Object.fromEntries(decisions));
    const item = alerts.get(decodeURIComponent(action[1])); if (item) item.status = value;
    return { saved: true } as T;
  }
  if (path === "push/key") throw Error("Browser notifications use Chrome permission and need the dashboard open.");
  if (path === "push/subscriptions") { desktop = !body?.inactive; return { active: desktop } as T; }
  if (path === "paper/trades") {
    const journal = await storage.journalDay(today());
    const rows = new Map<string, any>();
    for (const item of journal) {
      const row = item?.row;
      if (!row || !["OPEN", "EXIT", "CLOSED", "UNRESOLVED", "REJECTED"].includes(row.state)) continue;
      rows.set([row.future, row.option, row.decision].join("|"), row);
    }
    const trades = [...rows.values()].map(row => {
      const quantity = Number(row.quantity) || Number(row.lot) || 0;
      const tick = Number(row.tick) || 0.05;
      const entry = Number(row.entry) ? Number(row.entry) + tick : 0;
      const exit = Number(row.exit) ? Math.max(tick, Number(row.exit) - tick) : 0;
      const entryFee = entry && quantity ? optionFee("BUY", entry, quantity) : 0;
      const fees = entryFee + (exit && quantity ? optionFee("SELL", exit, quantity) : 0);
      const closed = ["CLOSED", "UNRESOLVED"].includes(row.state);
      const gross = closed && entry && exit ? (exit - entry) * quantity : 0;
      return { id: [row.future,row.option,row.decision].join("-"), contract: `${row.symbol} ${row.side}`, status: ({OPEN:"Open",EXIT:"Open",CLOSED:"Closed",REJECTED:"Skipped",UNRESOLVED:"Closed"} as any)[row.state], net: Math.round((gross-fees)*100)/100, entry, exit, quantity, fees, reason: row.reason || null };
    });
    const closedNet = trades.filter(t => t.status === "Closed").reduce((sum,t)=>sum+t.net,0);
    const reserved = trades.filter(t => t.status === "Open").reduce((sum,t)=>sum+t.entry*t.quantity+t.fees,0);
    return { trades, cash: 100000 + closedNet - reserved, clock: new Date().toLocaleTimeString("en-GB", {timeZone:"Asia/Kolkata"}), state: latest.status, id: "browser-paper" } as T;
  }
  throw Error("This action is not available in browser-only mode yet.");
}

export async function enableBrowserNotifications(enabled: boolean) {
  if (enabled && (!("Notification" in window) || await Notification.requestPermission() !== "granted"))
    throw Error("Notifications are blocked in browser settings.");
  desktop = enabled;
  await w().RadarStorage?.put("desktop-notifications", enabled);
  return enabled;
}

export async function browserNotificationsEnabled() {
  await loadScripts();
  desktop = (await w().RadarStorage!.get("desktop-notifications")) === true;
  return desktop;
}
