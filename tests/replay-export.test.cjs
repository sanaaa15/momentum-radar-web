const test = require('node:test');
const assert = require('node:assert/strict');
const { replayCsv } = require('../momentum-web/replay-export.js');
const summary = { capital: 50000, booked: -200, floating: 50, total: -150, available: 48800 };
const time = Date.parse('2026-12-24T09:30:00+05:30');

test('replay CSV includes closed and unresolved trades and separate totals', () => {
  const csv = replayCsv('2026-12-24', [
    { symbol: 'SBIN', side: 'PE', strike: 100, expiry: '2026-12-29', filled: time,
      exited: time + 60000, state: 'CLOSED', reason: 'STOP', lot: 100, quantity: 200,
      entry: 10, exit: 9, net: -200 },
    { symbol: 'ITC', side: 'CE', filled: time, state: 'UNRESOLVED', lot: 100,
      quantity: 100, entry: 10, mark: 10.5 },
    { symbol: 'SKIPPED', state: 'REJECTED' }
  ], summary);
  assert.match(csv, /"SBIN","PE"/);
  assert.match(csv, /"09:30:00","09:31:00",2,200,10,9,,"CLOSED","STOP",-200,/);
  assert.match(csv, /"UNRESOLVED",,"",50,/);
  assert.match(csv, /"Total estimated P&L",-150/);
  assert.doesNotMatch(csv, /SKIPPED/);
});

test('text is quoted safely for spreadsheet programs', () => {
  const csv = replayCsv('2026-12-24', [{ symbol: '=1+1', side: 'CE', filled: time,
    state: 'CLOSED', lot: 1, entry: 1, exit: 2, net: 1, reason: 'A,"B"' }], summary);
  assert.ok(csv.includes('"\'=1+1"'));
  assert.ok(csv.includes('"A,""B"""'));
});

test('an empty replay still exports its summary', () => {
  const csv = replayCsv('2026-12-24', [], summary);
  assert.match(csv, /"Starting capital",50000/);
  assert.doesNotMatch(csv, /"Trade","2026/);
});
