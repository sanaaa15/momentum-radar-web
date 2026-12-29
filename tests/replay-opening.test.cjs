const test = require('node:test');
const assert = require('node:assert/strict');
const RadarMarket = require('../chrome-extension/market-api.js');
const RadarEngine = require('../chrome-extension/signal-engine.js');
globalThis.RadarMarket = RadarMarket;
globalThis.RadarEngine = RadarEngine;
globalThis.RadarPortfolio = require('../momentum-web/portfolio.js');
const WebStrategy = require('../momentum-web/strategy.js');
const { Replay } = require('../momentum-web/replay.js');

const MIN = RadarMarket.MIN;
const DAY = '2026-12-28';
const START = Date.parse(DAY + 'T09:15:00+05:30');

test('opening profile uses prior sessions and the opening rule needs a high-volume prior-day break', () => {
  const raw = [];
  let sessionIndex = 0;
  for (let day = 14; day <= 25; day++) {
    const date = `2026-12-${day}`;
    if ([19, 20].includes(day)) continue;
    const level = 100 + sessionIndex++;
    for (let i = 0; i <= 370; i++) {
      const at = new Date(Date.parse(date + 'T09:15:00+05:30') + i * MIN).toISOString();
      raw.push([at, level - 1, level, level - 2, level - 1, 100 + sessionIndex]);
    }
  }
  const profile = RadarMarket.openingProfile(raw, DAY);
  assert.ok(profile);
  assert.equal(profile.previousHigh, 109);
  const strategy = new WebStrategy(profile, { openingEnabled: true });
  const bar = START;
  const signal = { bar, decision: bar + MIN, high: 111, low: 108, close: 110.8,
    range: 3, volume: profile.volumeByMinute[RadarMarket.minuteOf(bar)] * 1.5 };
  assert.equal(strategy.direction(signal, .05), 'CE');
  assert.equal(signal.setup, 'OPENING_BREAKOUT');
  assert.equal(signal.stopDistance, profile.prevAtr5m * .5);
  assert.equal(signal.targetDistance, profile.prevAtr5m);
  assert.equal(signal.timeStopBars, 8);
  assert.equal(signal.strong, true);
  assert.equal(signal.budgetPct, .2);
  assert.equal(RadarPortfolio.size({ ...signal, lot: 100 }, 50000, 10, Infinity), 1000);
  const finalOpeningBar = { ...signal, bar: START + 9 * MIN, decision: START + 10 * MIN,
    volume: profile.volumeByMinute[RadarMarket.minuteOf(START + 9 * MIN)] * 1.5 };
  assert.equal(strategy.direction(finalOpeningBar, .05), 'CE');
});

test('opening rule rejects low relative volume and ends after the 09:25 close', () => {
  const profile = { previousHigh: 100, previousLow: 90, prevAtr5m: 2,
    volumeByMinute: { [RadarMarket.minuteOf(START)]: 100 } };
  const strategy = new WebStrategy(profile, { openingEnabled: true });
  const weak = { bar: START, decision: START + MIN, high: 102, low: 99, close: 101.8,
    range: 3, volume: 149 };
  assert.equal(strategy.direction(weak, .05), 'OPENING_RULES');
  const afterWindow = { ...weak, bar: START + 10 * MIN, decision: START + 11 * MIN };
  assert.equal(strategy.direction(afterWindow, .05), 'WARMUP');
  assert.equal(new WebStrategy().openingEnabled, false);
});

test('opening replay uses its own ATR risk and exits at the time limit', () => {
  const future = 'NSE_FO|FUT';
  const option = 'NSE_FO|CALL';
  const session = { start: START, end: START + 6 * MIN };
  const futureBars = new Map();
  const optionBars = new Map();
  for (let i = 0; i < 6; i++) {
    const start = START + i * MIN;
    futureBars.set(start, { key: future, start, available: start + MIN, c: 100 });
    optionBars.set(start, { key: option, start, available: start + MIN, o: 10, h: 12, l: 9.9,
      c: i === 0 ? 11.8 : 11, v: 500 });
  }
  const signal = { symbol: 'DEMO', future, option, decision: START + MIN, side: 'CE', lot: 100,
    strong: true, regime: 'OPENING', setup: 'OPENING_BREAKOUT', ratio: 1.5, close: 100,
    atr: 1, stopDistance: 1, targetDistance: 2, timeStopBars: 2, strike: 100, expiry: DAY };
  const replay = new Replay(session, new Map([[future, futureBars]]), new Map([[option, optionBars]]),
    [signal], { complete: 1, instruments: 1, openingBaselines: 1, options: 1, requested: 1 });
  replay.step();
  const row = replay.rows()[0];
  assert.equal(row.stop, 99);
  assert.equal(row.target, 102);
  replay.step();
  replay.step();
  assert.equal(row.state, 'CLOSED');
  assert.equal(row.reason, 'TIME');
});
