// Private, in-memory research. Observations never create alerts or positions.
(() => {
  const WATCH = new Set(['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'AXISBANK', 'INFY', 'TCS', 'ITC']);
  const HORIZON = 60000, GRACE = 10000, MAX_ROWS = 8000;
  class DepthObserver {
    constructor() {
      this.enabled = false;
      this.rows = [];
      this.pending = new Map();
      this.last = new Map();
      this.dropped = 0;
    }
    start() { this.enabled = true; }
    stop() {
      this.enabled = false;
      for (const row of this.pending.values()) row.status = 'Missed';
      this.pending.clear();
    }
    valid(q, contract, now) {
      return contract && WATCH.has(contract.symbol) && Number.isSafeInteger(contract.lot) && contract.lot > 0 &&
        q?.key === contract.key && Number.isSafeInteger(q.at) && Number.isSafeInteger(q.available) &&
        now - q.at >= 0 && now - q.at <= 3000 && q.at <= q.available && q.available <= now &&
        Number.isFinite(q.bid) && Number.isFinite(q.ask) && q.bid > 0 && q.ask >= q.bid &&
        2 * (q.ask - q.bid) / (q.ask + q.bid) <= .02 &&
        Number.isSafeInteger(q.bidQty) && Number.isSafeInteger(q.askQty) &&
        q.bidQty >= contract.lot && q.askQty >= contract.lot;
    }
    quote(q, contract, now) {
      if (!this.enabled || !this.valid(q, contract, now)) return;
      const pending = this.pending.get(q.key);
      if (pending && now >= pending.at + HORIZON) {
        if (now <= pending.at + HORIZON + GRACE) {
          pending.status = 'Complete';
          pending.exitAt = now;
          pending.exitBid = q.bid;
          pending.returnPct = 100 * (q.bid - pending.ask) / pending.ask;
        } else pending.status = 'Missed';
        this.pending.delete(q.key);
      }
      if (this.pending.has(q.key) || now - (this.last.get(q.key) ?? -Infinity) < HORIZON) return;
      const imbalance = q.bidQty / (q.bidQty + q.askQty);
      const row = { symbol: contract.symbol, side: contract.side, strike: contract.strike, expiry: contract.expiry,
        key: q.key, at: now, bid: q.bid, ask: q.ask, bidQty: q.bidQty, askQty: q.askQty,
        imbalance, group: imbalance >= .65 ? 'Bid-heavy' : imbalance <= .35 ? 'Ask-heavy' : 'Balanced',
        status: 'Pending' };
      this.rows.push(row);
      if (this.rows.length > MAX_ROWS) { this.rows.shift(); this.dropped++; }
      this.pending.set(q.key, row);
      this.last.set(q.key, now);
    }
    advance(now) {
      for (const [key, row] of this.pending) {
        if (now > row.at + HORIZON + GRACE) { row.status = 'Missed'; this.pending.delete(key); }
      }
      for (const [key, at] of this.last) if (now - at > 2 * HORIZON) this.last.delete(key);
    }
    summary(now) {
      this.advance(now);
      const groups = ['Bid-heavy', 'Balanced', 'Ask-heavy'].map(group => {
        const rows = this.rows.filter(r => r.group === group), done = rows.filter(r => r.status === 'Complete');
        return { group, samples: rows.length, complete: done.length,
          missed: rows.filter(r => r.status === 'Missed').length,
          wins: done.filter(r => r.returnPct > 0).length,
          average: done.length ? done.reduce((s, r) => s + r.returnPct, 0) / done.length : null };
      });
      return { enabled: this.enabled, groups, dropped: this.dropped };
    }
    export() {
      return this.rows.map(({ key, ...row }) => row);
    }
  }
  globalThis.RadarDepthObserver = DepthObserver;
  if (typeof module !== 'undefined') module.exports = DepthObserver;
})();
