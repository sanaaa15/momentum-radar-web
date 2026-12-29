// Historical playback runs in a separate worker with its own cash and clock.
const { MIN, dayOf, addDays, parseBar, openingProfile, Calendar, universe } = globalThis.RadarMarket;
const { Scanner } = globalThis.RadarEngine;

function candles(raw, key, day, session) {
  const bars = new Map();
  for (const row of raw || []) {
    const bar = parseBar(row, key, day, 0);
    if (bar && bar.start >= session.start && bar.start < session.end) {
      bar.available = bar.start + MIN;
      bars.set(bar.start, bar);
    }
  }
  return bars;
}

function scan(info, session, bars, profile = null) {
  const scanner = new Scanner(info, session, new WebStrategy(profile, { openingEnabled: true }));
  const signals = [];
  for (let at = session.start; at < session.end; at += MIN) {
    const bar = bars.get(at);
    if (!bar) break;
    const now = bar.available;
    const trade = bar.v ? { key: bar.key, at: now, available: now, price: bar.c } : null;
    const signal = scanner.candidate(bar, now, trade);
    if (signal.outcome !== 'CANDIDATE' || scanner.run === signal.side) continue;
    scanner.run = signal.side;
    signals.push(signal);
  }
  return signals;
}

async function loadDay(api, day, progress) {
  const calendar = new Calendar(api);
  progress('Market Hours');
  const session = await calendar.session(day);
  if (!session) throw Error('No NFO session on this date.');
  progress('NSE Contract List');
  const master = await api.webMaster();
  progress('Contract Expiries');
  const lines = await universe(master, day, calendar);
  if (!lines.length) throw Error('No matching contracts for this date. Choose a recent trading day.');
  const futures = new Map(), profiles = new Map(), options = new Map(), signals = [];
  let complete = 0;
  async function load(keys, dest, label, fromDate = day, onRaw = null) {
    let count = 0;
    const queue = [...keys];
    progress(label, 0, keys.length);
    async function next() {
      while (queue.length) {
        const key = queue.shift();
        try {
          const raw = await api.history(key, 'minutes', day, fromDate).catch(error => {
            if (error.status && error.status < 500) throw error;
            return api.history(key, 'minutes', day, fromDate);
          });
          dest.set(key, candles(raw, key, day, session));
          if (onRaw) onRaw(key, raw);
        } catch (error) {
          if ([401, 403, 429].includes(error.status)) throw error;
        }
        progress(label, ++count, keys.length);
      }
    }
    await Promise.all([next(), next(), next()]);
  }
  const historyStart = addDays(day, -28);
  await load(lines.map(line => line.future.key), futures, 'Futures', historyStart,
    (key, raw) => profiles.set(key, openingProfile(raw, day)));
  for (const line of lines) {
    const bars = futures.get(line.future.key);
    if (!bars) continue;
    if (bars.size === (session.end - session.start) / MIN) complete++;
    signals.push(...scan(line, session, bars, profiles.get(line.future.key)));
  }
  if (!futures.size) throw Error('No futures history returned by Upstox. Try Load Day again.');
  if (![...futures.values()].some(bars => bars.has(session.start))) {
    throw Error('No opening candles available. Try a recent trading day.');
  }
  const keys = [...new Set(signals.filter(signal => signal.strong).map(signal => signal.option))];
  await load(keys, options, 'Options');
  if (keys.length && !options.size) throw Error('No option history returned by Upstox. Try Load Day again.');
  const coverage = { complete, instruments: lines.length, openingBaselines: [...profiles.values()].filter(Boolean).length,
    options: keys.filter(key => options.get(key)?.size).length, requested: keys.length };
  return new Replay(session, futures, options, signals, coverage);
}

class Replay {
  constructor(session, futures, options, signals, coverage) {
    Object.assign(this, { session, futures, options, coverage });
    this.now = session.start;
    this.positions = [];
    this.signals = new Map();
    for (const signal of signals.sort((a, b) => a.symbol.localeCompare(b.symbol))) {
      if (!this.signals.has(signal.decision)) this.signals.set(signal.decision, []);
      this.signals.get(signal.decision).push(signal);
    }
  }

  step() {
    if (this.now >= this.session.end) return;
    this.now += MIN;
    const now = this.now;
    for (const position of this.positions) {
      const row = position.row;
      if (!['OPEN', 'EXIT'].includes(row.state)) continue;
      const bars = this.options.get(row.option);
      const last = bars.get(now - MIN);
      if (last?.v) {
        row.mark = last.c;
        row.markAt = now;
      }
      const completed = this.futures.get(row.future).get(now - MIN);
      if (!completed && row.state === 'OPEN') {
        Object.assign(row, { state: 'UNRESOLVED', reason: 'Missing Futures Candle' });
        continue;
      }
      position.step(now, { completed });
      if (row.state === 'OPEN' && row.timeStopBars && now >= row.filled + row.timeStopBars * MIN) {
        Object.assign(row, { state: 'EXIT', reason: 'TIME', exit_decision: now, exit_bar: now - MIN });
      }
      if (row.state === 'EXIT') {
        const next = bars.get(now);
        if (next?.v) position.settle(now, next.o);
        else if (now === this.session.end) Object.assign(row, { state: 'UNRESOLVED', reason: 'Missing Exit Price' });
      }
    }
    for (const signal of this.signals.get(now) || []) {
      const position = new RadarEngine.Paper(signal);
      const row = position.row;
      Object.assign(row, { strike: signal.strike, expiry: signal.expiry, volume: signal.ratio,
        protect: true, strong: signal.strong, regime: signal.regime,
        close: signal.close, ema5: signal.ema5, ema13: signal.ema13, vwap: signal.vwap, body: signal.body,
        setup: signal.setup, stopDistance: signal.stopDistance, targetDistance: signal.targetDistance,
        timeStopBars: signal.timeStopBars, id: [signal.symbol, signal.side, now].join('-') });
      const bars = this.options.get(signal.option);
      const previous = bars?.get(now - MIN);
      row.optionLots = previous?.v / signal.lot;
      const next = bars?.get(now);
      if (!signal.strong) Object.assign(row, { state: 'REJECTED', reason: 'Only 3 of 4 Confirmations' });
      else if (!previous || !next?.v) Object.assign(row, { state: 'REJECTED', reason: 'Missing Option Candle' });
      else if (!WebStrategy.liquid(previous, row.lot)) Object.assign(row, { state: 'REJECTED', reason: 'Weak Option Candle' });
      else if (this.rows().some(r => r.symbol === row.symbol && RadarPortfolio.active(r))) {
        Object.assign(row, { state: 'REJECTED', reason: 'Already Open' });
      } else {
        row.quantity = RadarPortfolio.size(signal, RadarPortfolio.totals(this.rows()).available, next.o, previous.v);
        if (!row.quantity) {
          Object.assign(row, { state: 'REJECTED', reason: 'Over Trade Budget' });
          this.positions.push(position);
          continue;
        }
        position.fill(now, next.o, signal.close);
        if (signal.stopDistance > 0 && signal.targetDistance > 0) {
          const sign = signal.side === 'CE' ? 1 : -1;
          row.stop = signal.close - sign * signal.stopDistance;
          row.target = signal.close + sign * signal.targetDistance;
        }
        row.mark = row.entry;
        row.markAt = now;
      }
      this.positions.push(position);
    }
  }

  rows() {
    return this.positions.map(position => position.row);
  }

  snapshot() {
    return { now: this.now, end: this.session.end, trades: this.rows(), coverage: this.coverage };
  }
}

if (typeof module !== 'undefined') module.exports = { Replay, scan, candles, loadDay };
