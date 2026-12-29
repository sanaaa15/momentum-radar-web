const { Paper, fresh, freshTrade, validBook } = globalThis.RadarEngine;
const CAPITAL = 5000000;
const cents = amount => Math.round(amount * 100);
const active = row => ['PENDING', 'OPEN', 'EXIT'].includes(row.state);
const quantity = row => row.quantity ?? row.lot;

function size(signal, available, price, depth = Infinity) {
  const defaultAllocation = signal.strong ? .40 : .25;
  const allocation = Number.isFinite(signal.budgetPct) ? Math.max(0, Math.min(.40, signal.budgetPct)) : defaultAllocation;
  const budget = Math.min(available, CAPITAL / 100 * allocation);
  const lots = Math.floor(Math.min(cents(budget) / cents(price * signal.lot), depth / signal.lot));
  return lots * signal.lot;
}

function totals(trades) {
  let booked = 0, invested = 0, floating = 0, reserved = 0;
  for (const row of trades) {
    if (row.state === 'CLOSED') booked += cents(row.net);
    else if (row.state === 'PENDING') reserved += cents(row.ask * quantity(row));
    else if (row.filled) {
      invested += cents(row.entry * quantity(row));
      if (row.mark) floating += cents((row.mark - row.entry) * quantity(row));
    }
  }
  return { capital: CAPITAL / 100, available: (CAPITAL + booked - invested - reserved) / 100,
    invested: invested / 100, booked: booked / 100, floating: floating / 100, total: (booked + floating) / 100 };
}

class Position extends Paper {
  constructor(row, book) {
    super(row);
    this.book = book;
    this.row = row;
    this.request = row.exit_decision || row.requested;
    this.last = this.request;
    this.lastExitBar = row.exit_bar ?? -1;
  }

  step(now, event) {
    const r = this.row;
    const { quote, trade } = event;
    if (!active(r) || now < this.last) return null;
    const current = fresh(quote, r.option, now) && validBook(quote);
    if (r.state === 'PENDING' && now < r.entry_until) {
      if (!current || quote.at < this.request + 250) return null;
      if (!freshTrade(trade, r.future, now) || !(quote.askQty >= r.lot) ||
        2 * (quote.ask - quote.bid) / (quote.ask + quote.bid) > .02) return null;
      const available = totals(this.book.rows.filter(row => row !== r)).available;
      const units = size(r, available, quote.ask, Math.min(quote.askQty, quote.bidQty));
      if (!units) {
        Object.assign(r, { state: 'REJECTED', reason: 'Insufficient capital' });
        return { ...r };
      }
      r.quantity = Math.min(quantity(r), units);
    }
    if (r.filled && current && now <= r.end) {
      r.mark = quote.bid;
      r.markAt = now;
      if (!r.warned && quote.bid <= r.entry * .95) {
        r.warned = true;
        this.book.send({ type: 'warning', row: r });
      }
    }
    if (r.state === 'EXIT' && (!current || !(quote.bidQty >= quantity(r))) && now <= r.end) return null;
    if (r.state === 'OPEN' && now >= r.end - 15 * 60000 && now <= r.end) {
      return this.exit(now, 'EOD');
    }
    const change = super.step(now, event);
    if (change && r.state === 'OPEN') {
      r.mark = quote.bid;
      r.markAt = now;
    }
    return change || (r.filled && current && now - (this.lastMark || 0) >= 500 ? this.mark(now) : null);
  }

  mark(now) {
    this.lastMark = now;
    return { ...this.row };
  }

  exit(now, reason) {
    this.request = now;
    Object.assign(this.row, { state: 'EXIT', reason, exit_decision: now });
    return { ...this.row };
  }
}

class Portfolio {
  constructor(rows, send) {
    this.rows = rows;
    this.send = send;
    this.signals = new Map();
  }

  attach(engine, now) {
    this.engine = engine;
    for (const row of this.rows.filter(active)) {
      const line = engine.lines.get(row.future);
      if (!line || !engine.contracts.has(row.option) || now > row.end || row.state === 'PENDING') {
        row.state = row.filled ? 'UNRESOLVED' : 'REJECTED';
        row.reason = 'Interrupted';
        this.send({ type: 'trade', row });
      } else line.positions.push(new Position(row, this));
    }
  }

  take(id, now) {
    const signal = this.signals.get(id);
    if (!signal || now >= signal.entry_until || now - signal.decision > 60000) return 'This alert has expired.';
    if (this.rows.some(row => row.id === id)) return 'Already added to your trades.';
    if (this.engine.snapshot(now).status !== 'Scanning') return 'Waiting for a live feed.';
    if (this.rows.some(row => row.symbol === signal.symbol && active(row))) return 'A trade is already active for this stock.';
    const units = size(signal, totals(this.rows).available, signal.ask, Math.min(signal.ask_qty, signal.bid_qty));
    if (!units) return 'One lot exceeds the available trade budget.';
    const row = { ...new Paper(signal).row, id, strike: signal.strike, expiry: signal.expiry,
      quantity: units, strong: signal.strong, protect: true,
      requested: now, ask: signal.ask, entry_until: Math.min(signal.entry_until, now + 10000) };
    this.rows.unshift(row);
    this.engine.lines.get(row.future).positions.push(new Position(row, this));
    this.send({ type: 'trade', row });
  }

  close(id, now) {
    const row = this.rows.find(item => item.id === id);
    if (row?.state !== 'OPEN') return;
    const position = this.engine?.lines.get(row.future)?.positions.find(item => item.row === row);
    if (!position) return 'Reconnect to close this trade.';
    this.send({ type: 'trade', row: position.exit(now, 'MANUAL') });
  }
}

globalThis.RadarPortfolio = { Portfolio, totals, active, size, quantity };
if (typeof module !== 'undefined') module.exports = globalThis.RadarPortfolio;
