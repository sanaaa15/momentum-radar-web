'use strict';

const get = id => document.getElementById(id);
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', timeStyle: 'medium' });
const day = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const money = value => Number.isFinite(value) ? '₹' + value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
const idOf = row => [row.symbol, row.side, row.at].join('-');
const rows = new Map();
const trades = new Map();
const buttons = new Map();
const requests = new Map();
const message = value => { get('message').textContent = value; };
const signed = value => (value > 0 ? '+' : value < 0 ? '−' : '') + money(Math.abs(value));
const clock = value => value ? time.format(value) : '—';
const accountKey = 'paper-' + day();
let scanner, savedToken, requestId = 0, connected = false, lastSave = 0, timer;
const notificationRegistration = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('./notifications.js', { updateViaCache: 'none' }).catch(() => null)
  : Promise.resolve(null);

function element(tag, label, parent, className) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  if (className) node.className = className;
  parent?.append(node);
  return node;
}

function notify(title, body, id) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const path = id ? './#' + encodeURIComponent(id) : './';
  notificationRegistration.then(registration => {
    if (registration?.active) return registration.showNotification(title, {
      body, tag: id || 'radar-test', icon: './radar128.png', data: { path }
    });
    const banner = new Notification(title, { body, tag: id || 'radar-test', icon: './radar128.png' });
    banner.onclick = () => { window.focus(); showSignal(new URL(path, location.href).hash); banner.close(); };
  }).catch(() => { get('message').textContent = 'Desktop alert could not be displayed.'; });
}

function showSignal(hash) {
  location.hash = hash;
  try { document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView(); } catch {}
}

function drawChart(parent, prices) {
  if (!prices?.length) {
    element('p', 'No candles available today.', parent);
    return;
  }
  element('p', 'Upstox one-minute closes · latest ' + money(prices.at(-1)), parent);
  const canvas = element('canvas', null, parent);
  canvas.width = 720;
  canvas.height = 180;
  canvas.setAttribute('aria-label', 'Intraday option closing prices');
  const ctx = canvas.getContext('2d');
  const low = Math.min(...prices), range = Math.max(...prices) - low || 1;
  ctx.strokeStyle = '#5343ce';
  ctx.lineWidth = 2;
  ctx.beginPath();
  prices.forEach((price, index) => {
    const x = 10 + index * 700 / Math.max(1, prices.length - 1);
    const y = 170 - (price - low) * 160 / range;
    if (index) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  });
  ctx.stroke();
}


function save(urgent = false) {
  clearTimeout(timer);
  const delay = urgent ? 0 : Math.max(0, 2000 - (Date.now() - lastSave));
  timer = setTimeout(() => {
    lastSave = Date.now();
    RadarStorage.put(accountKey, { alerts: [...rows.values()], trades: [...trades.values()] })
      .catch(() => message('This browser could not save today’s activity.'));
  }, delay);
}

function paint(id, value) {
  get(id).textContent = signed(value);
  get(id).className = value > 0 ? 'positive' : value < 0 ? 'negative' : '';
}

function renderTotals() {
  const all = [...trades.values()];
  const summary = RadarPortfolio.totals(all);
  for (const name of ['total', 'booked', 'floating']) paint(name, summary[name]);
  get('return').textContent = (100 * summary.total / summary.capital).toFixed(2) + '% today';
  get('available').textContent = money(summary.available);
  get('invested').textContent = money(summary.invested) + ' invested';
  get('closed').textContent = all.filter(r => r.state === 'CLOSED').length + ' closed';
  get('open').textContent = all.filter(r => r.filled && r.state !== 'CLOSED').length + ' open';
  get('tradeCount').textContent = all.length + ' trades';
  get('tradeEmpty').hidden = !!all.length;
}

function renderTrade(r) {
  const id = 'trade-' + r.id;
  const item = get(id) || element('article');
  const opened = r.filled && r.state !== 'CLOSED';
  const pnl = opened ? (r.mark - r.entry) * r.lot : r.net;
  const labels = { PENDING: 'Waiting for ask', OPEN: 'Open', EXIT: 'Waiting for bid',
    CLOSED: 'Closed', REJECTED: 'Skipped', UNRESOLVED: 'Unresolved' };
  if (!item.id) {
    item.id = id;
    get('trades').prepend(item);
    const header = element('header', null, item);
    element('span', r.side === 'CE' ? 'CALL' : 'PUT', header, 'direction ' + (r.side === 'CE' ? 'call' : 'put'));
    element('h3', r.symbol + ' · ' + r.strike + ' ' + r.side, header);
    element('strong', null, header);
    const grid = element('div', null, item, 'trade-grid');
    for (const label of ['Taken · IST', 'Exited · IST', 'Quantity', 'Entry', 'Exit', 'Last bid']) {
      const cell = element('div', null, grid);
      element('small', label, cell);
      element('b', null, cell);
    }
    element('p', null, item, 'muted');
    const button = element('button', 'Close paper trade', item, 'secondary');
    button.onclick = () => scanner?.postMessage({ type: 'close', id: r.id });
  }
  const profit = item.querySelector('strong');
  profit.textContent = Number.isFinite(pnl) ? signed(pnl) : '—';
  profit.className = pnl > 0 ? 'positive' : pnl < 0 ? 'negative' : '';
  const values = [clock(r.filled), clock(r.exited), r.lot, money(r.entry), money(r.exit), opened ? money(r.mark) : '—'];
  item.querySelectorAll('b').forEach((node, i) => { node.textContent = values[i]; });
  const reasons = { STOP: 'ATR stop', TARGET: 'ATR target', EOD: 'Session close', MANUAL: 'Manual close',
    NO_ENTRY_ASK: 'No fresh ask', NO_EXIT_BID: 'No fresh bid', NO_EXIT_BAR: 'Feed interrupted' };
  const info = [labels[r.state], reasons[r.reason] || r.reason, 'Expiry ' + r.expiry];
  if (opened) info.push('Bid at ' + clock(r.markAt), 'Futures stop ' + money(r.stop), 'Target ' + money(r.target));
  if (opened && !connected) info.push('Prices paused');
  if (r.warned && opened) info.push('5% premium drop');
  item.querySelector('p').textContent = info.filter(Boolean).join(' · ');
  item.querySelector('button').hidden = r.state !== 'OPEN' || !connected;
}

function refreshButtons() {
  for (const [id, button] of buttons) {
    const row = rows.get(id);
    const expired = Date.now() >= row.at + 60000;
    button.disabled = !connected || expired || trades.has(id);
    button.textContent = trades.has(id) ? 'In trade log' : expired ? 'Entry expired' : 'Take paper trade';
  }
}

function addSignal(row, test = false) {
  const id = idOf(row);
  const quote = row.analysis;
  const item = element('article');
  item.id = id;
  const header = element('header', null, item);
  element('span', test ? 'TEST CALL' : row.side, header, 'direction ' + row.side.toLowerCase());
  element('h3', row.symbol + ' · ' + quote.strike + ' ' + (row.side === 'CALL' ? 'CE' : 'PE'), header);
  element('time', clock(row.at) + ' IST', header);
  element('p', 'Ask ' + money(quote.ask) + ' · Bid ' + money(quote.bid) + ' · ' + row.volume + '× RVOL', item);
  if (test) {
    element('p', 'Sample notification', item, 'muted');
  } else {
    element('p', 'Expiry ' + quote.expiry + ' · ' + quote.lot + ' units · ' + money(quote.ask * quote.lot) + ' per lot', item, 'muted');
    const action = element('div', null, item, 'actions');
    const take = element('button', 'Take paper trade', action);
    buttons.set(id, take);
    take.onclick = () => {
      take.disabled = true;
      scanner?.postMessage({ type: 'take', id });
    };
    const details = element('details', null, item);
    element('summary', 'Signal details and chart', details);
    element('p', 'Futures ' + money(quote.close) + ' · VWAP ' + money(quote.vwap) +
      ' · EMA 5 ' + money(quote.ema5) + ' · EMA 13 ' + money(quote.ema13) + ' · ATR ' + money(quote.atr), details);
    element('p', 'Bid / ask size ' + (quote.depthRatio?.toFixed(2) ?? '—') + '× · Spread ' +
      (quote.spread * 100).toFixed(2) + '% · 1-minute body ' + Math.round(Math.abs(quote.body) * 100) + '%', details);
    const actions = element('div', null, details, 'actions');
    const chart = element('button', 'Load Upstox chart', actions, 'secondary');
    const output = element('div', null, details);
    const contract = { option: quote.option, strike: quote.strike, expiry: quote.expiry, side: row.side === 'CALL' ? 'CE' : 'PE' };
    chart.onclick = () => {
      if (!scanner) { output.textContent = 'Connect to load the chart.'; return; }
      const request = ++requestId;
      output.textContent = 'Loading…';
      requests.set(request, result => {
        output.replaceChildren();
        if (result.error) element('p', result.error, output);
        else drawChart(output, result.prices);
      });
      scanner.postMessage({ type: 'chart', id: request, contract });
    };
  }
  get('signals').prepend(item);
  get('empty').hidden = true;
  get('count').textContent = rows.size + ' / 10';
  refreshButtons();
}

function receive({ data }) {
  if (data.type === 'rollover') return location.reload();
  if (data.type === 'error') return message(data.message);
  if (data.type === 'chart') {
    requests.get(data.id)?.(data);
    requests.delete(data.id);
    return;
  }
  if (data.type === 'warning') {
    const r = data.row;
    notify(r.symbol + ' · Premium down 5%', 'Bid ' + money(r.mark) + ' · Entry ' + money(r.entry), 'trade-' + r.id);
    return;
  }
  if (data.type === 'trade') {
    const row = data.row;
    const changed = trades.get(row.id)?.state !== row.state;
    trades.set(row.id, row);
    renderTrade(row);
    renderTotals();
    refreshButtons();
    save(changed);
    if (changed && row.state === 'CLOSED') notify(row.symbol + ' · Paper exit ' + signed(row.net),
      'Exit ' + money(row.exit) + ' · ' + clock(row.exited) + ' IST', 'trade-' + row.id);
    if (changed && row.state === 'OPEN') notify(row.symbol + ' · Paper trade taken',
      'Entry ' + money(row.entry) + ' · ' + clock(row.filled) + ' IST', 'trade-' + row.id);
    return;
  }
  if (data.type !== 'state') return;
  const status = data.status;
  const previous = get('status').textContent;
  const live = status === 'Scanning';
  if (connected !== live) {
    connected = live;
    refreshButtons();
    for (const trade of trades.values()) renderTrade(trade);
  }
  get('status').classList.toggle('live', live);
  get('status').textContent = status === 'Market closed' ? 'Connected · Market closed' : status;
  if (status === 'Token rejected') {
    stop();
    if (savedToken) get('resume').hidden = true;
    return message(data.code === 403 ? 'Upstox denied access to the market feed. Check your token permissions.' :
      'Upstox rejected this token. Paste a fresh Analytics Token.');
  }
  if (status === 'Scanner startup failed') {
    message(data.code === 429 ? 'Upstox rate limit reached. Retrying in 30 seconds.' :
      'Could not reach Upstox or load market data. Retrying automatically.');
  } else if (status === 'Loading instruments') message('Token accepted. Checking market hours…');
  else if (status === 'Market closed') message('Upstox verified your token. The derivatives market is closed.');
  else if (live && previous !== status) message('Live feed · Keep this tab open for alerts and paper exits.');
  else if (status === 'Waiting for fresh data') message('Token accepted. Waiting for live market packets.');
  else if (status === 'Pre-market') message('Token accepted. Scanning starts at market open.');
  get('empty').textContent = status === 'Market closed' ? 'No alerts today. The market is closed.' :
    'Waiting for a qualifying one-minute entry.';
  for (const row of [...data.rows].reverse()) {
    const id = idOf(row);
    if (rows.has(id)) continue;
    rows.set(id, row);
    addSignal(row);
    save(true);
    if (live && Date.now() < row.until) {
      const q = row.analysis;
      notify(row.side + ' · ' + row.symbol + ' ' + q.strike + ' · ' + money(q.ask),
        row.volume + '× RVOL · ' + q.lot + ' units · ' + clock(row.at) + ' IST', id);
    }
  }
}

function stop() {
  scanner?.terminate();
  scanner = null;
  connected = false;
  get('status').classList.remove('live');
  for (const callback of requests.values()) callback({ error: 'Scanner disconnected.' });
  requests.clear();
  get('connect').hidden = false;
  get('resume').hidden = !savedToken;
  get('disconnect').hidden = true;
  refreshButtons();
  for (const trade of trades.values()) renderTrade(trade);
}

function start(token, remember = false) {
  stop();
  get('connect').hidden = get('resume').hidden = true;
  get('disconnect').hidden = false;
  get('status').textContent = 'Checking token';
  message('Connecting directly to Upstox…');
  scanner = new Worker('./scanner.js');
  scanner.onmessage = event => {
    if (remember && ['Loading instruments', 'Scanning', 'Pre-market', 'Market closed', 'Waiting for fresh data'].includes(event.data.status)) {
      remember = false;
      RadarStorage.rememberToken(token).then(() => {
        savedToken = token;
        get('forget').hidden = false;
      }).catch(() => message('This browser could not save the token.'));
    }
    receive(event);
  };
  scanner.onerror = () => {
    stop();
    get('status').textContent = 'Scanner unavailable';
    message('Reload the page to load the latest scanner.');
  };
  scanner.postMessage({ type: 'connect', token, alerts: [...rows.values()], trades: [...trades.values()] });
}

get('connect').onsubmit = event => {
  event.preventDefault();
  const token = get('token').value.trim().replace(/^UPSTOX_ACCESS_TOKEN\s*=\s*/i, '')
    .replace(/^(['"])(.*)\1$/, '$2').replace(/^Bearer\s+/i, '').trim();
  get('token').value = '';
  if (/^[!-~]{1,4096}$/.test(token)) start(token, get('remember').checked);
  else message('Paste only the Upstox Analytics Token.');
};
get('disconnect').onclick = () => { stop(); get('status').textContent = 'Disconnected'; };
get('resume').onclick = () => { if (savedToken) start(savedToken); };
get('forget').onclick = async () => {
  try {
    await RadarStorage.forgetToken();
    savedToken = null;
    get('forget').hidden = get('resume').hidden = true;
    get('message').textContent = 'Saved token removed.';
  } catch {
    get('message').textContent = 'Could not remove the saved token.';
  }
};
get('notifications').onclick = async () => {
  if (!('Notification' in window)) {
    get('message').textContent = 'Desktop alerts require a supported browser and HTTPS.';
    return;
  }
  const permission = await Notification.requestPermission();
  get('message').textContent = permission === 'granted' ? 'Desktop alerts enabled.' : 'Allow notifications in your browser’s site settings.';
};
get('test').onclick = () => {
  const row = { symbol: 'DEMO', side: 'CALL', at: Date.now(), volume: 5.4,
    analysis: { strike: 100, expiry: day(), bid: 9.95, ask: 10, bidSize: 300, askSize: 200, depthRatio: 1.5 } };
  get('signals').querySelector('[id^="DEMO-"]')?.remove();
  addSignal(row, true);
  notify('TEST CALL · DEMO 100', 'Sample notification | No live signal', idOf(row));
  if (!('Notification' in window) || Notification.permission !== 'granted') get('message').textContent = 'Use Enable desktop alerts to test the desktop banner.';
};
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data.type === 'show-signal') showSignal(data.hash);
});


get('date').textContent = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', dateStyle: 'long'
}).format(Date.now()) + ' · IST';
get('count').textContent = '0 / 10';
renderTotals();
const submit = get('connect').querySelector('button');
submit.disabled = true;
async function initialise() {
  const session = await RadarStorage.get(accountKey).catch(() => null);
  for (const row of session?.alerts || []) {
    rows.set(idOf(row), row);
    addSignal(row);
  }
  for (const trade of [...(session?.trades || [])].reverse()) {
    trades.set(trade.id, trade);
    renderTrade(trade);
  }
  renderTotals();
  refreshButtons();
  submit.disabled = false;
  savedToken = await RadarStorage.readToken().catch(() => null);
  if (savedToken) {
    get('forget').hidden = false;
    if (!scanner) start(savedToken);
  }
}
initialise();
setInterval(() => {
  if (accountKey !== 'paper-' + day()) location.reload();
  refreshButtons();
}, 1000);
get('update').onclick = () => location.reload();
const builtVersion = document.documentElement.dataset.build;
setInterval(async () => {
  try {
    const response = await fetch('./version.json', { cache: 'no-store' });
    const { version } = await response.json();
    get('update').hidden = version === builtVersion;
  } catch {}
}, 60000);


