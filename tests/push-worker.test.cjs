const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function worker() {
  const handlers = {};
  const shown = [];
  const self = {
    addEventListener: (name, callback) => { handlers[name] = callback; },
    registration: { showNotification: async (title, options) => shown.push({ title, options }) },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../momentum-web/notifications.js'), 'utf8'), { self });
  return { handlers, shown };
}

async function push(handlers, payload) {
  let pending;
  handlers.push({ data: { json: () => payload }, waitUntil: value => { pending = value; } });
  await pending;
}

test('push requests a native notification with a stable tag and alert route', async () => {
  const { handlers, shown } = worker();
  await push(handlers, { alertId: 'alert-1', eventId: 'event-1', title: 'CALL', body: 'Entry 191',
                         expiresAt: new Date(Date.now() + 60000).toISOString() });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].options.tag, 'event-1');
  assert.equal(shown[0].options.silent, false);
  assert.equal(shown[0].options.data.path, './#alert-1');
});

test('expired and malformed notifications do not display', async () => {
  const { handlers, shown } = worker();
  const payload = { alertId: 'alert-1', eventId: 'event-1', title: 'CALL', body: 'Entry',
                    expiresAt: new Date(Date.now() - 1000).toISOString() };
  await push(handlers, payload);
  await push(handlers, { ...payload, expiresAt: new Date(Date.now() + 60000).toISOString(), alertId: '../outside' });
  await push(handlers, null);
  assert.equal(shown.length, 0);
});
