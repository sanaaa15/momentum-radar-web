import { useEffect, useState, useRef, ReactNode } from "react";
import Head from "next/head";
import logo from "../logo.png";
import { Copy, Check, X, ArrowRight, Search, Download } from "lucide-react";
const origin = process.env.NEXT_PUBLIC_API_ORIGIN;
async function api<T>(path: string, body?: unknown): Promise<T> {
  if (!origin) throw Error("Market service is not configured.");
  const res = await fetch(origin + "/api/v1/" + path, {
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    method: body ? "POST" : "GET",
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw Error(
      res.status === 401
        ? "Sign in to the market service."
        : "Request failed (" + res.status + ")",
    );
  return res.json();
}
type Signal = {
  id: string;
  contract: string;
  direction: string;
  time: string;
  expiresAt: string;
  checks?: string[];
  status: string;
  entry: number;
  low: number;
  high: number;
  stop: number;
  target: number;
  lot: number;
  rvol: number;
  ema: string;
  ltp: number;
  bid: number;
  ask: number;
  buy: number;
  sell: number;
  volume: number;
  ltq: number;
  bidQty: number;
  askQty: number;
};
type Trade = {
  id: string;
  contract: string;
  status: string;
  net: number;
  entry: number;
  exit: number;
  quantity: number;
  fees: number;
  feeModels?: string[];
  reason: string | null;
};
const fmt = (v: number) =>
  v == null ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: 4 });
const money = (v: number) => (v == null ? "—" : "₹ " + fmt(v));
function Modal({
  children,
  close,
  drawer = false,
  locked = false,
}: {
  children: ReactNode;
  close: () => void;
  drawer?: boolean;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={locked ? e => e.preventDefault() : close} className={drawer ? "drawer" : ""}>
      {!locked && <button className="close" aria-label="Close" onClick={close}>
        <X size={16} />
      </button>}
      {children}
    </dialog>
  );
}
function Metrics({ names, values }: { names: string[]; values: string[] }) {
  return (
    <div className="metrics">
      {names.map((n, i) => (
        <div key={n}>
          {n}
          <strong>{values[i]}</strong>
        </div>
      ))}
    </div>
  );
}
function SignalCard({ s, act }: { s: Signal; act: (a: string) => void }) {
  const [copied, set] = useState(false);
  const [now, clock] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => clock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const age = Math.max(0, Math.floor((now - Date.parse(s.time)) / 1000));
  const pending = s.status === "Snapshot";
  const valid = pending && Date.parse(s.expiresAt) > now;
  return (
    <section className={"hero " + s.direction}>
      <time>
        {new Date(s.time).toLocaleTimeString("en-GB", {
          timeZone: "Asia/Kolkata",
        })}{" "}
        IST
      </time>
      <b>{pending && !valid ? "Expired" : s.status}</b>
      <h1>
        {s.contract}{" "}
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(s.contract);
            set(true);
          }}
        >
          <Copy />
          {copied ? "Copied" : "Copy"}
        </button>
      </h1>
      Momentum Breakout
      <div className="chips">
        <b>{s.direction}</b>
        {s.checks && (
          <b className="accent">
            {s.checks.length}/{s.checks.length} Confirmed
          </b>
        )}
        <b>EMA {s.ema}</b>
        {s.checks?.includes("VWAP") && <b>VWAP</b>}
        <b>RVOL {s.rvol}×</b>
        {s.checks?.includes("Breakout") && <b>Breakout</b>}
      </div>
      <Metrics
        names={["Entry Zone", "Stop", "Target", "Last Price at Signal"]}
        values={[
          money(s.low) + "–" + fmt(s.high),
          money(s.stop),
          money(s.target),
          money(s.ltp),
        ]}
      />
      <Metrics
        names={[
          "Capital / Lot",
          "Est. Loss / Lot",
          "Est. Profit / Lot",
          "Risk–Reward",
        ]}
        values={[
          money(s.entry * s.lot),
          "−" + money((s.entry - s.stop) * s.lot),
          "+" + money((s.target - s.entry) * s.lot),
          "1 : " + ((s.target - s.entry) / (s.entry - s.stop)).toFixed(2),
        ]}
      />
      <div className="row">
        <button
          disabled={!valid}
          className="take"
          onClick={() => act("took_trade")}
        >
          <Check /> Took Trade
        </button>
        <button disabled={!valid} onClick={() => act("skip")}>
          Skip
        </button>
        At {money(s.entry)} · {s.lot} units · Before costs · Signal age{" "}
        {Math.floor(age / 60)}:{String(age % 60).padStart(2, "0")} · Not an
        order
      </div>
    </section>
  );
}
function Depth({ s }: { s?: Signal }) {
  const share =
    s && s.buy != null && s.sell != null && s.buy + s.sell > 0
      ? Math.round((100 * s.buy) / (s.buy + s.sell))
      : null;
  return (
    <section>
      <h2>Market Depth</h2>
      {s ? s.contract + " · Signal Snapshot" : "Waiting for a signal"}
      {s && (
        <>
          <Metrics
            names={["Pending Buy Qty", "Pending Sell Qty"]}
            values={[fmt(s.buy), fmt(s.sell)]}
          />
          {share != null && (
            <>
              <div className="meter">
                <div style={{ width: share + "%" }} />
              </div>
              {share}% Bid / {100 - share}% Ask
            </>
          )}
          <Metrics
            names={["Best Bid", "Best Ask"]}
            values={[money(s.bid), money(s.ask)]}
          />
          Qty {fmt(s.bidQty)} / {fmt(s.askQty)} · Spread{" "}
          {s.ask != null && s.bid != null ? money(s.ask - s.bid) : "—"}
          <Metrics
            names={["Session Volume", "Last Traded Qty"]}
            values={[fmt(s.volume), fmt(s.ltq)]}
          />
        </>
      )}
    </section>
  );
}
function History({
  items,
  open,
  full = false,
}: {
  items: Signal[];
  open: (s: Signal) => void;
  full?: boolean;
}) {
  const [q, set] = useState(""),
    [side, choose] = useState("All"),
    [status, filter] = useState(""),
    [days, range] = useState("7 Days"),
    [from, start] = useState(""),
    [to, end] = useState("");
  const date = (d: number) => new Date(d + 19800000).toISOString().slice(0, 10);
  const today = date(Date.now()),
    yesterday = date(Date.now() - 86400000);
  const rows = items.filter((s) => {
    const day = date(Date.parse(s.time));
    return (
      (!full
        ? day === today
        : days === "Custom"
          ? (!from || day >= from) && (!to || day <= to)
          : days === "7 Days"
            ? day >= date(Date.now() - 6 * 86400000)
            : day === (days === "Today" ? today : yesterday)) &&
      s.contract.toLowerCase().includes(q.toLowerCase()) &&
      (side === "All" || side === s.direction) &&
      (!status || status === s.status)
    );
  });
  return (
    <>
      {full && (
        <>
          <h2>Alert History</h2>All past desktop alerts · Times in IST
          <Options
            items={["Today", "Yesterday", "7 Days", "Custom"]}
            value={days}
            change={range}
          />
          {days === "Custom" && (
            <>
              <input type="date" onChange={(e) => start(e.target.value)} />
              <input type="date" onChange={(e) => end(e.target.value)} />
            </>
          )}
          <Options
            items={["All", "CALL", "PUT"]}
            value={side}
            change={choose}
          />
          <select onChange={(e) => filter(e.target.value)}>
            <option value="">All Statuses</option>
            {Array.from(new Set(items.map((s) => s.status))).map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <input
            placeholder="Search by Contract…"
            onChange={(e) => set(e.target.value)}
          />
        </>
      )}
      {!rows.length && <p>No matching signals.</p>}
      {rows.slice(0, full ? undefined : 2).map((s, i) => (
        <div key={s.id}>
          {full &&
            (!i ||
              date(Date.parse(rows[i - 1].time)) !==
                date(Date.parse(s.time))) && (
              <h3>{date(Date.parse(s.time))}</h3>
            )}
          <button className="history" onClick={() => open(s)}>
            {new Date(s.time).toLocaleTimeString("en-GB", {
              timeZone: "Asia/Kolkata",
              hour: "2-digit",
              minute: "2-digit",
            })}
            <b className={s.direction}>{s.direction}</b>
            <strong>{s.contract}</strong>RVOL {s.rvol}× ·{" "}
            {full ? money(s.entry) : "Vol " + fmt(s.volume)}
            <b>{s.status}</b>
          </button>
        </div>
      ))}
    </>
  );
}
function Options({
  items,
  value,
  change,
}: {
  items: string[];
  value: string;
  change: (s: string) => void;
}) {
  return (
    <div className="row">
      {items.map((x) => (
        <button
          key={x}
          className={x === value ? "accent" : ""}
          onClick={() => change(x)}
        >
          {x}
        </button>
      ))}
    </div>
  );
}
export default function Home() {
  const [desktop, notify] = useState(false);
  const last = useRef<string | undefined>(undefined);
  async function desktopToggle() {
    try {
      if (!origin) throw Error("Desktop notifications need the market service to be configured.");
      if (!("Notification" in window) || !("serviceWorker" in navigator))
        throw Error("Desktop notifications unavailable");
      if (!desktop && (await Notification.requestPermission()) !== "granted")
        throw Error("Notifications blocked in browser settings");
      const registration = await navigator.serviceWorker.ready;
      const current = await registration.pushManager.getSubscription();
      if (desktop && !current) {
        notify(false);
        return;
      }
      const sub =
        current ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: (await api<{ key: string }>("push/key")).key,
        }));
      await api("push/subscriptions", { ...sub.toJSON(), inactive: desktop });
      if (desktop) await sub.unsubscribe();
      notify(!desktop);
      warn("");
    } catch (e) {
      warn((e as Error).message);
    }
  }
  const [tab, go] = useState("Alerts"),
    [items, load] = useState<Signal[]>([]),
    [popup, show] = useState<Signal>(),
    [modal, toggle] = useState(""),
    [error, warn] = useState(""),
    [connected, connect] = useState(false),
    [market, setMarket] = useState("unknown"),
    [brokerKnown, setBrokerKnown] = useState(false);
  async function refresh() {
    try {
      const state = await api<{ connected: boolean; market?: string }>("broker/status");
      connect(state.connected);
      setBrokerKnown(true);
      setMarket(state.market === "closed" ? "closed" : state.market === "open" ? "open" : "unknown");
      if (!state.connected) { go("Alerts"); toggle("Connect"); }
      else toggle(current => current === "Connect" ? "" : current);
      const rows = await api<Signal[]>("alerts");
      load(rows);
      const id = location.hash.slice(1);
      if (id) {
        const match = rows.find((s) => s.id === id);
        if (match) {
          show(match);
          history.replaceState(null, "", location.pathname);
        }
      } else if (
        last.current !== undefined &&
        rows[0] &&
        rows[0].id !== last.current &&
        rows[0].status === "Snapshot"
      )
        show(rows[0]);
      last.current = rows[0]?.id ?? "";
    } catch (e) {
      warn((e as Error).message);
    }
  }
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    const click = (e: MessageEvent) => {
      if (e.data?.type === "show-signal") {
        location.hash = e.data.hash;
        refresh();
      }
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/notifications.js")
        .then(() => navigator.serviceWorker.ready)
        .then((r) => r.pushManager.getSubscription())
        .then((s) => notify(!!s))
        .catch(() => notify(false));
      navigator.serviceWorker.addEventListener("message", click);
    }
    return () => {
      clearInterval(timer);
      navigator.serviceWorker?.removeEventListener("message", click);
    };
  }, []);
  async function act(s: Signal, action: string) {
    try {
      await api("alerts/" + s.id + "/actions", { action });
      show(undefined);
      refresh();
    } catch (e) {
      warn((e as Error).message);
    }
  }
  const signal = (s: Signal) => <SignalCard s={s} act={(a) => act(s, a)} />;
  return (
    <>
      <Head>
        <title>Momentum Radar</title>
      </Head>
      <header>
        <span className="logo">
          <img alt="" src={logo.src} />
        </span>
        <h2>Momentum Radar</h2>
        <b>{connected ? "Feed Unverified" : "Disconnected"}</b>
        <nav>
          {["Alerts", "Paper Trades", "Replay", "Algo"].map((x) => (
            <button
              key={x}
              className={tab === x ? "active" : ""}
              onClick={() => go(x)}
            >
              {x}
            </button>
          ))}
        </nav>
        {connected && <b className="CALL">Upstox Connected</b>}
        <button onClick={() => toggle(connected ? "Disconnect" : "Connect")}>
          {connected ? "Disconnect" : "Upstox Token"}
        </button>
        Desktop{" "}
        <button
          aria-label="Desktop Notifications"
          role="switch"
          aria-checked={desktop}
          onClick={desktopToggle}
        >
          <span />
        </button>
      </header>
      <main>
        {error && <p role="alert">{error}</p>}
        {tab === "Alerts" && market === "closed" ? (
          <section className="standby">
            <div className="standby-icon" aria-hidden="true">Ⅱ</div>
            <b>No New Alerts</b>
            <h1>Radar on Standby</h1>
            <p>The market is closed. Momentum scanning will resume when the next trading session begins.</p>
            <hr />
            <p>Next Trading Session</p>
            <strong>Check exchange calendar</strong>
            {desktop && <p>Desktop Notifications Enabled</p>}
            <button onClick={() => toggle("History")}>View Alert History</button>
          </section>
        ) : tab === "Alerts" ? (
          <>
            <h1>Live Momentum Alerts</h1>Confirmed signals · Times in IST
            <div className="grid">
              {items.length ? (
                signal(items[0])
              ) : (
                <section className="empty">No confirmed signals yet</section>
              )}
              <Depth s={items[0]} />
            </div>
            <section>
              <button
                style={{ float: "right" }}
                onClick={() => toggle("History")}
              >
                View All <ArrowRight />
              </button>
              <h2>Earlier Today</h2>Previous signals at a glance
              <History items={items.slice(1)} open={show} />
            </section>
          </>
        ) : tab === "Algo" ? (
          <Algo replay={() => go("Replay")} warn={warn} />
        ) : (
          <Trades key={tab} replay={tab === "Replay"} warn={warn} />
        )}
      </main>
      {modal && (
        <Modal drawer={modal === "History"} locked={modal === "Connect" && brokerKnown && !connected} close={() => toggle("")}>
          {modal === "History" ? (
            <History items={items} full open={show} />
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const token = new FormData(e.currentTarget).get("token");
                e.currentTarget.reset();
                try {
                  await api(
                    "broker/" + modal.toLowerCase(),
                    token ? { token } : {},
                  );
                  toggle("");
                  refresh();
                } catch (e) {
                  warn((e as Error).message);
                }
              }}
            >
              <b className="accent">
                {connected ? "Connection Settings" : "First-Time Setup"}
              </b>
              <h1>
                {modal} Upstox{connected ? "?" : ""}
              </h1>
              {error && <p role="alert">{error}</p>}
              {connected ? (
                "Market data will stop updating."
              ) : (
                <>
                  <p>Enter your Upstox access token to load market data.</p>
                  <label>
                    Access Token
                    <input
                      type="password"
                      required
                      name="token"
                      autoComplete="off"
                      placeholder="Paste Access Token"
                    />
                  </label>
                  Keep your token private. Reconnect when it expires.
                </>
              )}
              <p>{error}</p>
              <button disabled={!origin} className="primary">
                {modal} Upstox
              </button>
            </form>
          )}
        </Modal>
      )}
      {popup && <Modal close={() => show(undefined)}>{signal(popup)}</Modal>}
    </>
  );
}
type Warn = (s: string) => void;
function Algo({ replay, warn }: { replay: () => void; warn: Warn }) {
  const [frame, f] = useState("1 Minute"),
    [fast, a] = useState(5),
    [slow, b] = useState(13),
    [vol, v] = useState(1.8),
    [risk, r] = useState("1.0%"),
    [exit, x] = useState("Fixed Target + Stop"),
    [activeVersion, setActiveVersion] = useState<number | null>(null);
  async function loadActive() {
    type Config = { version:number; status:string; parameters:{
      timeframe_minutes:number; ema_fast:number; ema_slow:number;
      rvol_threshold:string|number; risk_percent:string|number; exit_style:string;
    }};
    return api<Config[]>("strategy/configs").then(configs=>{
      const active=configs.find(c=>c.status==="active");
      if(!active)return;
      const p=active.parameters;
      setActiveVersion(active.version);
      f(p.timeframe_minutes===1?"1 Minute":p.timeframe_minutes+" Minutes");
      a(p.ema_fast);b(p.ema_slow);v(Number(p.rvol_threshold));
      r(Number(p.risk_percent).toFixed(1)+"%");
      x(p.exit_style==="trailing"?"Trailing Stop":"Fixed Target + Stop");
    }).catch(e=>warn((e as Error).message));
  }
  useEffect(() => { void loadActive(); }, []);
  async function save(active: boolean) {
    try {
      const draft = await api<{ id: string }>("strategy/configs", {
        timeframe_minutes: parseInt(frame),
        ema_fast: fast,
        ema_slow: slow,
        rvol_threshold: vol,
        risk_percent: parseFloat(risk),
        exit_style: exit === "Trailing Stop" ? "trailing" : "fixed",
      });
      if (active) {
        await api("strategy/configs/" + draft.id + "/activate", {});
        await loadActive();
        warn("Strategy activated");
      } else {
        sessionStorage.setItem("draft", draft.id);
        replay();
      }
    } catch (e) {
      warn((e as Error).message);
    }
  }
  return (
    <>
      <h1>Tune the Engine</h1>Transparent rules, adjustable knobs, and quick
      replay testing.
      <p>{activeVersion === null ? "Active configuration unavailable until refreshed." : "Active strategy version " + activeVersion + ". Controls below are a draft until activated."}</p>
      <div className="grid algo">
        <section>
          <b className="accent">4 Core Checks + Volume</b>
          <h2>The Momentum Checklist</h2>Completed bars, clear direction, no
          mystery scores.
          <p>Underlying futures drive direction. EMA and comparable time-of-day volume are warmed from prior sessions. Breakout uses the preceding bar, with at least 30% directional candle strength. The selected CE or PE needs a fresh quote, a spread within 2%, and at least one lot on both sides.</p>
          {[
            [
              "EMA " + fast + " / " + slow,
              "Fast trend agrees with slow trend.",
              "Direction",
            ],
            [
              "VWAP Alignment",
              "CALL above VWAP, PUT below VWAP.",
              "Fair Value",
            ],
            [
              "Volume Surge",
              "Relative volume exceeds baseline.",
              "Participation",
            ],
            [
              "Breakout Confirmation",
              "Candle body and price action agree.",
              "Conviction",
            ],
          ].map(([title, desc, tag], i) => (
            <div className="rule" key={i}>
              <b className="accent">0{i + 1}</b>
              <div>
                <h3>{title}</h3>
                {desc}
              </div>
              <b>{tag}</b>
            </div>
          ))}
        </section>
        <section>
          <h2>Your Signal Recipe</h2>Adjust, then backtest before enabling.
          <h4>Timeframe</h4>
          <Options
            items={["1 Minute", "3 Minutes", "5 Minutes"]}
            value={frame}
            change={f}
          />
          <h4>EMA Lengths</h4>
          <div className="row">
            Fast
            <input
              type="number"
              value={fast}
              onChange={(e) => a(+e.target.value)}
            />
            Slow
            <input
              type="number"
              value={slow}
              onChange={(e) => b(+e.target.value)}
            />
          </div>
          <h4>Relative Volume · {vol}×</h4>
          <input
            type="range"
            min="1"
            max="3"
            step=".1"
            value={vol}
            onChange={(e) => v(+e.target.value)}
          />
          <h4>Risk per Trade</h4>
          <Options items={["0.5%", "1.0%", "2.0%"]} value={risk} change={r} />
          <p>The paper risk budget is a percentage of starting cash. Actual simulated losses can exceed it after gaps or slippage.</p>
          <p>Local paper execution uses at most one lot, one tick of slippage and estimated NSE option charges. Entry expires after one minute; exits are attempted at the stop, target or 15 minutes before session end.</p>
          <h4>Exit Style</h4>
          <Options
            items={["Fixed Target + Stop", "Trailing Stop"]}
            value={exit}
            change={x}
          />
          <p>Active fixed exits use the option's previous completed candle range: stop at 1.5× its range below the signal ask, rounded to the tick, and target at twice that distance above it. A stop may fill worse than its trigger.</p>
          <p>Research only: 2% stop with 5% or 10% target was tested and is not active. Fees and price increments can materially change the result.</p>
          <p>The Replay screen currently estimates a flat ₹20 per fill and does not include all statutory charges.</p>
          {exit === "Trailing Stop" && <p>Trailing stops are available in replay only.</p>}
          {fast > 0 && fast < slow ? (
            <>
              <button className="primary" onClick={() => save(false)}>
                Test in Replay
              </button>
              <button disabled={exit === "Trailing Stop"} onClick={() => save(true)}>Activate Strategy</button>
            </>
          ) : (
            <p>Fast EMA must be positive and shorter than slow EMA.</p>
          )}
        </section>
      </div>
    </>
  );
}
function Trades({ replay, warn }: { replay: boolean; warn: Warn }) {
  const [rows, set] = useState<Trade[]>([]),
    [q, search] = useState(""),
    [status, filter] = useState("All"),
    [date, day] = useState(""),
    [cash, balance] = useState<number>(),
    [clock, tick] = useState("—"),
    [id, select] = useState("");
  const [playing, play] = useState(false);
  useEffect(() => {
    if (!playing || !id) return;
    const timer = setTimeout(() => request("tick"), 500);
    return () => clearTimeout(timer);
  }, [playing, id, clock]);
  async function request(action: string) {
    try {
      const result = await api<{
        trades: Trade[];
        cash: number;
        clock: string;
        state: string;
        id: string;
      }>(
        !replay
          ? "paper/trades"
          : action === "load"
            ? "replays"
            : "replays/" + id + "/control",
        replay
          ? { date, action, config_id: sessionStorage.getItem("draft") }
          : undefined,
      );
      set(result.trades);
      balance(result.cash);
      tick(result.clock);
      play(result.state === "RUNNING");
      select(result.id);
    } catch (e) {
      warn((e as Error).message);
    }
  }
  useEffect(() => {
    if (!replay) {
      request("");
      const timer=setInterval(()=>request(""),5000);
      return ()=>clearInterval(timer);
    }
  }, []);
  const visible = rows.filter(
    (t) =>
      (status === "All" || t.status === status) &&
      t.contract.toLowerCase().includes(q.toLowerCase()),
  );
  const closed = rows.filter((t) => t.status === "Closed");
  function download() {
    const csv = [
      "Contract,Status,Quantity,Entry,Exit,Fees,Net",
      ...visible.map((t) =>
        [t.contract, t.status, t.quantity, t.entry, t.exit, t.fees, t.net]
          .map(
            (v) =>
              '"' +
              String(v ?? "")
                .replace(/"/g, '""')
                .replace(/^[=+@]/, "'") +
              '"',
          )
          .join(","),
      ),
    ].join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    link.download = "trades.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }
  return (
    <>
      <h1>{replay ? "Replay a Trading Day" : "Paper Trading"}</h1>
      {replay
        ? "Point-in-time, minute-by-minute analysis of entries and missed moves."
        : "Simulated executions only."}
      {replay ? (
        <section className="controls">
          <div className="row">
            <label>
              Trading Date
              <input
                type="date"
                value={date}
                onChange={(e) => {
                  day(e.target.value);
                  select("");
                  set([]);
                  balance(undefined);
                  tick("—");
                }}
              />
            </label>
            <button
              disabled={!date}
              className="primary"
              onClick={() => request("load")}
            >
              Load Day
            </button>
            {["Play", "Pause", "Next Minute", "Run to Close"].map((s) => (
              <button key={s} disabled={!id} onClick={() => request(s)}>
                {s}
              </button>
            ))}
            <select aria-label="Data Source">
              <option>Historical Candles</option>
              <option disabled>Recorded Session</option>
            </select>
            Replay Clock <strong>{clock} IST</strong>
          </div>
          Estimated fills; no historical order book. Expired contracts require
          Plus or saved data.
        </section>
      ) : (
        <p>
          <b className="accent">Simulation</b>
        </p>
      )}
      <div className="kpi">
        <Metrics
          names={[
            "Realized P&L",
            "Cash",
            "Closed Trades",
            "Wins / Losses",
            "Skipped",
          ]}
          values={
            cash == null
              ? Array(5).fill("—")
              : [
                  money(closed.reduce((n, t) => n + t.net, 0)),
                  money(cash),
                  String(closed.length),
                  closed.filter((t) => t.net > 0).length +
                    " / " +
                    closed.filter((t) => t.net < 0).length,
                  String(rows.filter((t) => t.status === "Skipped").length),
                ]
          }
        />
      </div>
      <h2>Trade Results</h2>
      <div className="row">
        <Search />
        <input
          placeholder="Search Contract or Signal…"
          onChange={(e) => search(e.target.value)}
        />
        <Options
          items={["All", "Open", "Closed", "Skipped"]}
          value={status}
          change={filter}
        />
        <button onClick={download}>
          <Download /> Export CSV
        </button>
      </div>
      {visible.map((t) => (
        <details key={t.id}>
          <summary>
            <b className={t.net < 0 ? "PUT" : "CALL"}>{t.status === "Closed" ? money(t.net) : t.status === "Open" ? "Open" : "—"}</b>
            <strong>{t.contract}</strong>
            {t.status} · Entry {money(t.entry)} · Exit {money(t.exit)}
            <b className="accent">Signal Details</b>
          </summary>
          Quantity {t.quantity} · Estimated fees {money(t.fees)}{t.feeModels?.length ? " · " + t.feeModels.map(model=>model==="nse_options_2026_estimate"?"NSE 2026 estimate":model==="legacy_flat"||model==="flat_v1"?"earlier flat-fee model":model).join(", ") : ""}{t.reason ? " · " + t.reason : t.status === "Skipped" ? " · Reason was not recorded" : ""}
        </details>
      ))}
      {!visible.length && <p>No matching trades.</p>}
    </>
  );
}
