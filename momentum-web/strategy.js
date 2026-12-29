// Only completed candles enter the rolling window. Each instrument has its own setup.
class WebStrategy {
  constructor(openingProfile = null, { openingEnabled = false } = {}) {
    this.openingProfile = openingProfile;
    this.openingEnabled = openingEnabled;
    this.minutes = [];
    this.extremes = [];
    this.wait = null;
  }

  observe(d) {
    const prior = this.minutes;
    const base = prior.length === 3 ? prior.reduce((sum, bar) => sum + bar.volume, 0) / 3 : null;
    Object.assign(d, { baseline: base, baseline_bars: prior.length, ratio: base ? d.volume / base : null });
    const sign = Math.sign(d.ema5 - d.ema13);
    const levels = this.extremes;
    const edge = sign > 0 ? Math.max(...levels.map(bar => bar.high)) : Math.min(...levels.map(bar => bar.low));
    d.breakout = levels.length === 10 && sign * (d.close - edge) >= .1 * d.atr;
    levels.push({ high: d.high, low: d.low });
    if (levels.length > 10) levels.shift();
    const breakout = prior.length === 3 && prior.every(bar => sign * (d.close - bar.close) > 0);
    const last = prior.at(-1);
    d.aligned = last && sign * (d.ema5 - last.ema5) > 0 && sign * (d.ema13 - last.ema13) > 0;
    d.momentum = sign * (d.close - prior[0]?.close) / d.atr;
    d.retest = prior.slice(-2).some(bar => sign * bar.change <= -.25 * d.atr &&
      sign * (bar.close - bar.ema13) > 0 && sign * (bar.close - bar.vwap) > 0);
    // A tight base can reset a trend without a deep pullback.
    const closes = prior.map(bar => bar.close);
    d.baseBreak = prior.length === 3 && Math.max(...closes) - Math.min(...closes) <= .5 * d.atr &&
      prior.every(bar => sign * (bar.close - bar.ema13) > 0 && sign * (bar.close - bar.vwap) > 0) &&
      d.ratio >= 2.5 && d.momentum >= 1.25 && d.closeStrength >= .9;
    prior.push({ close: d.close, volume: d.volume, change: d.change, ema5: d.ema5, ema13: d.ema13, vwap: d.vwap });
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
    const decisionMinute = globalThis.RadarMarket.minuteOf(d.decision);
    if (this.openingEnabled && decisionMinute >= 556 && decisionMinute < 565) {
      const profile = this.openingProfile;
      const baseline = profile?.volumeByMinute?.[globalThis.RadarMarket.minuteOf(d.bar)];
      if (!(profile?.prevAtr5m > 0) || !Number.isFinite(profile.previousHigh) ||
          !Number.isFinite(profile.previousLow) || !(baseline > 0)) return 'NO_OPENING_BASELINE';
      const upperClose = d.range > 0 ? (d.close - d.low) / d.range : 0;
      const lowerClose = d.range > 0 ? (d.high - d.close) / d.range : 0;
      const up = d.close > profile.previousHigh && upperClose >= .7 && d.volume >= 1.5 * baseline;
      const down = d.close < profile.previousLow && lowerClose >= .7 && d.volume >= 1.5 * baseline;
      if (!up && !down) return 'OPENING_RULES';
      Object.assign(d, {
        strong: true,
        regime: 'OPENING',
        setup: 'OPENING_BREAKOUT',
        ratio: d.volume / baseline,
        baseline,
        baseline_kind: 'opening',
        budgetPct: .2,
        stopDistance: .5 * profile.prevAtr5m,
        targetDistance: profile.prevAtr5m,
        timeStopBars: 8
      });
      return up ? 'CE' : 'PE';
    }
    if (!(d.atr > 0) || d.baseline_bars < 3) return 'WARMUP';
    if (d.setup === 'WAIT') return 'WAIT_PULLBACK';
    if (!d.trend) return 'TREND';
    if (!d.aligned || d.momentum < 1 || !d.breakout || Math.abs(d.ema5 - d.ema13) < .5 * d.atr) return 'WEAK_TREND';
    if (!d.retest && d.setup !== 'RECONFIRMED' && !d.baseBreak) return 'NO_RETEST';
    if (!(d.ratio >= 2)) return 'LOW_VOLUME';
    if (d.range + 1e-9 < 2 * tick) return 'SMALL_RANGE';
    const sign = Math.sign(d.ema5 - d.ema13);
    if (!(sign * (d.close - d.vwap) > 0)) return 'VWAP';
    if (!(sign * d.change > 0 && sign * d.body >= 0.65 - 1e-10) || d.closeStrength < .85) return 'ENTRY';
    if (d.setup === 'DIRECT' && !d.retest) d.setup = 'BASE';
    const confirmations = [d.ratio >= 2.5, d.momentum >= 1.25, d.closeStrength >= .9, Math.abs(d.body) >= .8];
    const score = confirmations.filter(Boolean).length;
    if (score < 3) return 'WEAK_CONFIRMATION';
    d.strong = score === 4;
    return sign > 0 ? 'CE' : 'PE';
  }

  accept(d) {
    return d.ask * d.lot <= 50000 && d.ask_qty >= d.lot && d.bid_qty >= d.lot &&
      WebStrategy.liquid(d.optionBar, d.lot);
  }

  static liquid(bar, lot) {
    return bar?.v >= 5 * lot && bar.c > bar.o && bar.c - bar.l >= .8 * (bar.h - bar.l) &&
      bar.c - bar.o >= .5 * (bar.h - bar.l);
  }
}

globalThis.WebStrategy = WebStrategy;
if (typeof module !== 'undefined') module.exports = WebStrategy;
