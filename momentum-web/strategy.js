// Only completed candles enter the rolling window. Each instrument has its own setup.
class WebStrategy {
  constructor(alerted) {
    this.alerted = alerted;
    this.minutes = [];
    this.wait = null;
  }

  observe(d) {
    const prior = this.minutes;
    const base = prior.length === 3 ? prior.reduce((sum, bar) => sum + bar.volume, 0) / 3 : null;
    Object.assign(d, { baseline: base, baseline_bars: prior.length, ratio: base ? d.volume / base : null });
    const sign = Math.sign(d.ema5 - d.ema13);
    const breakout = prior.length === 3 && prior.every(bar => sign * (d.close - bar.close) > 0);
    prior.push({ close: d.close, volume: d.volume, change: d.change });
    if (prior.length > 3) prior.shift();
    const persistence = prior.filter(bar => sign * bar.change > 0).length;
    d.trend = breakout && persistence >= 2;
    d.setup = 'DIRECT';
    if (!sign || !(d.atr > 0) || !(sign * (d.close - d.vwap) > 0)) {
      this.wait = null;
      return;
    }
    if (this.wait?.sign !== sign) this.wait = null;
    const price = sign * d.close;
    const extended = sign * (d.close - d.ema5) > 1.5 * d.atr;
    if (extended) {
      this.wait = { sign, peak: Math.max(this.wait?.peak ?? price, price), pulled: false };
    } else if (this.wait) {
      const wait = this.wait;
      if (sign * d.change < 0 && wait.peak - price >= 0.5 * d.atr) wait.pulled = true;
      if (wait.pulled && sign * d.change > 0 && sign * (d.close - d.ema5) > 0) {
        d.setup = 'RECONFIRMED';
        this.wait = null;
      } else if (!wait.pulled) {
        wait.peak = Math.max(wait.peak, price);
      }
    }
    if (this.wait) d.setup = 'WAIT';
  }

  direction(d, tick) {
    if (!(tick > 0)) return 'NO_TICK';
    if (!(d.atr > 0) || d.baseline_bars < 3) return 'WARMUP';
    if (d.setup === 'WAIT') return 'WAIT_PULLBACK';
    if (!d.trend) return 'TREND';
    if (!(d.ratio >= 2)) return 'LOW_VOLUME';
    if (d.range + 1e-9 < 2 * tick) return 'SMALL_RANGE';
    const sign = Math.sign(d.ema5 - d.ema13);
    if (!(sign * (d.close - d.vwap) > 0)) return 'VWAP';
    if (!(sign * d.change > 0 && sign * d.body >= 0.50 - 1e-10)) return 'ENTRY';
    return sign > 0 ? 'CE' : 'PE';
  }

  accept(d) {
    if (this.alerted.size >= 10 || this.alerted.has(d.symbol)) return false;
    if (d.decision - Math.max(...this.alerted.values()) < 300000) return false;
    if (d.ask * d.lot > 50000 || !(d.ask_qty >= d.lot && d.bid_qty >= d.lot)) return false;
    this.alerted.set(d.symbol, d.decision);
    return true;
  }
}

globalThis.WebStrategy = WebStrategy;
if (typeof module !== 'undefined') module.exports = WebStrategy;
