'use strict';

const get = id => document.getElementById(id);
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', timeStyle: 'medium' });
const day = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const money = value => Number.isFinite(value) ? '₹' + value.toFixed(2) : '—';
const idOf = row => [row.symbol, row.side, row.at].join('-');
const rows = new Map();
const seen = new Set();
const tracks = new Map();
const requests = new Map();
let scanner;
let savedToken;
let activeDay = day();
let requestId = 0;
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
  ctx.strokeStyle = '#bdb0ff';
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

function addSignal(row, test = false) {
  const id = idOf(row);
  const quote = row.analysis;
  const item = element('article', null);
  item.id = id;
  const header = element('header', null, item);
  element('span', test ? 'TEST CALL' : row.side, header, 'direction ' + row.side.toLowerCase());
  element('h3', row.symbol + ' · ' + quote.strike + ' ' + (row.side === 'CALL' ? 'CE' : 'PE'), header);
  element('time', time.format(row.at) + ' IST', header);
  element('p', 'Expiry ' + quote.expiry + ' · ' + row.volume + '× volume · Bid ' + money(quote.bid) + ' / Ask ' + money(quote.ask), item);
  element('p', Number.isFinite(quote.depthRatio)
    ? 'Best bid / ask size ' + quote.depthRatio.toFixed(2) + '× (' + quote.bidSize + ' / ' + quote.askSize + ')'
    : 'Best bid / ask size unavailable', item, 'muted');
  if (!test) {
    const details = element('details', null, item);
    element('summary', 'Signal details and charts', details);
    element('p', 'Futures close ' + money(quote.close) + ' · VWAP ' + money(quote.vwap) +
      ' · EMA 5 ' + money(quote.ema5) + ' · EMA 13 ' + money(quote.ema13) + ' · ATR ' + money(quote.atr), details);
    const actions = element('div', null, details, 'actions');
    const chart = element('button', 'Load Upstox chart', actions, 'secondary');
    const track = element('button', 'Taken · watch 5% dip', actions, 'secondary');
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
    track.onclick = () => {
      if (!scanner) { output.textContent = 'Connect to monitor the option.'; return; }
      if (tracks.has(id)) {
        tracks.delete(id);
        scanner.postMessage({ type: 'track', id });
        track.textContent = 'Taken · watch 5% dip';
      } else {
        tracks.set(id, row);
        scanner.postMessage({ type: 'track', id, row });
        track.textContent = 'Stop monitoring';
      }
    };
  }
  get('signals').prepend(item);
  get('empty').hidden = true;
}

function receive({ data }) {
  if (requests.has(data.id)) {
    const callback = requests.get(data.id);
    requests.delete(data.id);
    callback(data);
    return;
  }
  if (data.type !== 'state') return;
  get('status').textContent = data.status;
  if (data.status === 'Token rejected') {
    stop();
    get('message').textContent = 'Upstox rejected the token. Enter a valid Analytics Token.';
    return;
  }
  if (day() !== activeDay) {
    activeDay = day();
    rows.clear(); seen.clear(); tracks.clear();
    get('signals').replaceChildren();
    get('empty').hidden = false;
  }
  for (const row of [...data.rows].reverse()) {
    const id = idOf(row);
    if (rows.has(id)) continue;
    rows.set(id, row);
    addSignal(row);
    if (data.status === 'Scanning' && Date.now() < row.until) {
      const quote = row.analysis;
      notify(row.side + ' · ' + row.symbol + ' ' + quote.strike,
        'Expiry ' + quote.expiry + ' | ' + row.volume + '× volume | Ask ' + money(quote.ask), id);
    }
  }
  get('count').textContent = '(' + rows.size + ')';
  for (const risk of data.risks) {
    const key = risk.id + ':' + risk.at;
    if (seen.has(key)) continue;
    seen.add(key);
    const item = document.getElementById(risk.id);
    if (item) element('p', 'Premium down ' + risk.drop.toFixed(1) + '% · Bid ' + money(risk.bid), item, 'direction risk');
    if (Date.now() - risk.at < 3000) notify('PREMIUM DROP · ' + risk.symbol + ' ' + risk.side,
      'Bid ' + money(risk.bid) + ' | Down ' + risk.drop.toFixed(1) + '%', risk.id);
  }
}

function stop() {
  scanner?.terminate();
  scanner = null;
  for (const callback of requests.values()) callback({ error: 'Scanner disconnected.' });
  requests.clear();
  get('connect').hidden = false;
  get('resume').hidden = !savedToken;
  get('disconnect').hidden = true;
}

function start(token, remember = false) {
  stop();
  get('connect').hidden = true;
  get('resume').hidden = true;
  get('disconnect').hidden = false;
  get('status').textContent = 'Connecting';
  get('message').textContent = '';
  scanner = new Worker('./scanner.js');
  scanner.onmessage = event => {
    if (remember && ['Scanning', 'Pre-market', 'Market closed', 'Waiting for fresh data'].includes(event.data.status)) {
      remember = false;
      RadarStorage.rememberToken(token).then(() => {
        savedToken = token;
        get('forget').hidden = false;
      }).catch(() => { get('message').textContent = 'This browser could not save the token.'; });
    }
    receive(event);
  };
  scanner.onerror = () => {
    stop();
    get('status').textContent = 'Scanner unavailable';
    get('message').textContent = 'Reload this page to retry.';
  };
  scanner.postMessage({ type: 'connect', token });
  for (const [id, row] of tracks) scanner.postMessage({ type: 'track', id, row });
}

get('connect').onsubmit = event => {
  event.preventDefault();
  const token = get('token').value.trim();
  get('token').value = '';
  if (/^[!-~]{1,4096}$/.test(token)) start(token, get('remember').checked);
  else get('message').textContent = 'Enter your Upstox Analytics Token.';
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

RadarStorage.readToken().then(token => {
  if (!token) return;
  savedToken = token;
  get('forget').hidden = false;
  if (!scanner) start(token);
}).catch(() => {});

get('update').onclick = () => location.reload();
const builtVersion = document.documentElement.dataset.build;
setInterval(async () => {
  try {
    const response = await fetch('./version.json', { cache: 'no-store' });
    const { version } = await response.json();
    get('update').hidden = version === builtVersion;
  } catch {}
}, 60000);
