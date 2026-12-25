const test = require('node:test');
const assert = require('node:assert/strict');

require('../chrome-extension/market-api.js');
require('../chrome-extension/signal-engine.js');
require('../momentum-web/strategy.js');
require('../momentum-web/portfolio.js');
const { Replay } = require('../momentum-web/replay.js');

function runWithFutureVolume(volume) {
  const minute = 60000;
  const session = { start: 0, end: 3 * minute };
  const signal = {
    symbol: 'TEST', side: 'CE', future: 'future', option: 'option',
    decision: minute, end: session.end, entry_until: session.end,
    lot: 1, atr: 1, close: 100, strong: true, ratio: 3,
  };
  const optionBars = new Map([
    [0, { o: 10, h: 12, l: 9, c: 12, v: 10 }],
    [minute, { o: 11, h: 12, l: 10, c: 11, v: volume }],
  ]);
  const replay = new Replay(session, new Map([['future', new Map()]]),
    new Map([['option', optionBars]]), [signal], {});
  replay.step();
  return replay.rows()[0];
}

test('entry at the next open does not depend on its eventual candle volume', () => {
  const empty = runWithFutureVolume(0);
  const large = runWithFutureVolume(10000);
  assert.equal(empty.state, 'OPEN');
  assert.equal(empty.entry, 11);
  assert.equal(empty.quantity, large.quantity);
  assert.equal(empty.entry, large.entry);
});

test('exit at the next open does not depend on its eventual candle volume', () => {
  const minute = 60000;
  const position = {
    row: { state: 'EXIT', option: 'option', future: 'future' },
    step() {},
    settle(now, price) { Object.assign(this.row, { state: 'CLOSED', now, price }); },
  };
  const replay = new Replay({ start: 0, end: 3 * minute },
    new Map([['future', new Map()]]),
    new Map([['option', new Map([[minute, { o: 12, v: 0 }]])]]), [], {});
  replay.positions.push(position);
  replay.step();
  assert.equal(position.row.state, 'CLOSED');
  assert.equal(position.row.price, 12);
});
