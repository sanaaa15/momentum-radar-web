const test = require('node:test');
const assert = require('node:assert/strict');
const DepthObserver = require('../momentum-web/depth-observer.js');
const { SessionEngine } = require('../chrome-extension/browser-scanner.js');
const contract = { key: 'option', symbol: 'SBIN', side: 'CE', strike: 100, expiry: '2026-12-29', lot: 100 };
const quote = at => ({ key: 'option', at, available: at, bid: 100, ask: 101, bidQty: 700, askQty: 300 });

test('research is opt-in, samples once per minute and measures ask-to-bid returns', () => {
  const observer = new DepthObserver();
  observer.quote(quote(1000), contract, 1000);
  assert.equal(observer.rows.length, 0);
  observer.start();
  observer.quote(quote(1000), contract, 1000);
  observer.quote(quote(2000), contract, 2000);
  assert.equal(observer.rows.length, 1);
  observer.quote({ ...quote(61000), bid: 102, ask: 103 }, contract, 61000);
  assert.equal(observer.rows[0].group, 'Bid-heavy');
  assert.equal(observer.rows[0].status, 'Complete');
  assert.equal(observer.rows[0].returnPct, 100 / 101);
  assert.equal(observer.summary(61000).groups[0].complete, 1);
  assert.equal(observer.export()[0].key, undefined);
});

test('stale, wide and insufficient books are skipped and missing outcomes are explicit', () => {
  const observer = new DepthObserver();
  observer.start();
  for (const q of [{ ...quote(1000), bidQty: 99 }, { ...quote(1000), ask: 110 },
    { ...quote(1000), at: -3000 }]) observer.quote(q, contract, 1000);
  assert.equal(observer.rows.length, 0);
  observer.quote(quote(1000), contract, 1000);
  observer.advance(72000);
  assert.equal(observer.rows[0].status, 'Missed');
  observer.quote(quote(73000), contract, 73000);
  observer.stop();
  assert.equal(observer.rows[1].status, 'Missed');
});

test('optional observer failures do not interrupt the scanner', () => {
  const future = { key: 'future', tick: .05 };
  const engine = new SessionEngine([{ symbol: 'SBIN', future, options: [contract] }],
    { start: 0, end: 100000 }, { observeQuote: () => { throw Error('Research failed'); } });
  const line = engine.lines.get('future');
  line.atm.add('option');
  assert.doesNotThrow(() => engine.quote(line, { ...quote(1000), type: 'quote' }, 1000));
  assert.equal(line.quotes.get('option').bid, 100);
});
