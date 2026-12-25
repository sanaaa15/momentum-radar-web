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
let replayToken, replayWorker, completedReplay;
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
      body, tag: id, icon: './radar128.png', data: { path }
    });
    const banner = new Notification(title, { body, tag: id, icon: './radar128.png' });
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
  get('return').textContent = (100 * summary.total / summary.capital).toFixed(2) + '% Today';
  get('available').textContent = money(summary.available);
  get('invested').textContent = money(summary.invested) + ' Invested';
  get('closed').textContent = all.filter(r => r.state === 'CLOSED').length + ' Closed';
  get('open').textContent = all.filter(r => r.filled && r.state !== 'CLOSED').length + ' Open';
  const count = all.filter(r => r.state !== 'REJECTED').length;
  get('tradeCount').textContent = count + ' Trades';
  get('tradeEmpty').hidden = !!count;
}

function renderTrade(r, replay = false) {
  if (r.state === 'REJECTED') return;
  const id = (replay ? 'replay-' : 'trade-') + r.id;
  const item = get(id) || element('article');
  const opened = r.filled && r.state !== 'CLOSED';
  const units = RadarPortfolio.quantity(r);
  const pnl = opened ? (r.mark - r.entry) * units : r.net;
  const labels = { PENDING: 'Waiting for Ask', OPEN: 'Open', EXIT: 'Waiting for Bid',
    CLOSED: 'Closed', REJECTED: 'Skipped', UNRESOLVED: 'Unresolved' };
  if (!item.id) {
    item.id = id;
    get(replay ? 'replayTrades' : 'trades').prepend(item);
    const header = element('header', null, item);
    element('span', r.side === 'CE' ? 'CALL' : 'PUT', header, 'direction ' + (r.side === 'CE' ? 'call' : 'put'));
    element('h3', r.symbol + ' · ' + r.strike + ' ' + r.side, header);
    element('strong', null, header);
    const grid = element('div', null, item, 'trade-grid');
    for (const label of ['Taken · IST', 'Exited · IST', 'Quantity', 'Entry', 'Exit', replay ? 'Last Price' : 'Last Bid']) {
      const cell = element('div', null, grid);
      element('small', label, cell);
      element('b', null, cell);
    }
    element('p', null, item, 'muted');
    if (replay) {
      const details = element('details', null, item);
      element('summary', 'Signal Details', details);
      element('p', 'Futures Close ' + money(r.close) + ' · VWAP ' + money(r.vwap) +
        ' · EMA 5 ' + money(r.ema5) + ' · EMA 13 ' + money(r.ema13) + ' · ATR ' + money(r.atr), details);
      element('p', 'Candle Body ' + Math.round(Math.abs(r.body) * 100) + '% · Option Volume ' +
        (Number.isFinite(r.optionLots) ? r.optionLots.toFixed(1) + ' Lots' : 'Unavailable'), details);
    }
    const button = element('button', 'Close Paper Trade', item, 'secondary');
    button.onclick = () => scanner?.postMessage({ type: 'close', id: r.id });
  }
  const profit = item.querySelector('strong');
  profit.hidden = !r.filled;
  profit.textContent = Number.isFinite(pnl) ? signed(pnl) : '—';
  profit.className = pnl > 0 ? 'positive' : pnl < 0 ? 'negative' : '';
  const count = units / r.lot;
  const values = [clock(r.filled), clock(r.exited), count + (count === 1 ? ' Lot' : ' Lots') + ' · ' + units,
    money(r.entry), money(r.exit), money(r.mark)];
  item.querySelectorAll('b').forEach((node, i) => {
    node.parentElement.hidden = !r.filled || (i === 1 || i === 4 ? !r.exited : i === 5 && !opened);
    node.textContent = values[i];
  });
  const reasons = { STOP: r.regime === 'OPENING' ? 'Opening Stop' : 'ATR Stop',
    TRAIL: 'Trailing Stop', TARGET: r.regime === 'OPENING' ? 'Opening Target' : 'ATR Target',
    TIME: 'Opening Time Stop', EOD: 'Session Close', MANUAL: 'Manual Close',
    NO_ENTRY_ASK: 'No Fresh Ask', NO_EXIT_BID: 'No Fresh Bid', NO_EXIT_BAR: 'Feed Interrupted' };
  const info = [labels[r.state], reasons[r.reason] || r.reason, 'Expiry ' + r.expiry];
  if (replay) info.push('Signal ' + clock(r.decision), r.volume.toFixed(2) + '× RVOL',
    r.regime === 'OPENING' ? 'Opening Breakout' : r.setup === 'RECONFIRMED' ? 'Pullback Confirmed' :
      r.setup === 'BASE' ? 'Tight Base Breakout' : 'Retest Breakout');
  if (r.filled && r.strong !== undefined && r.regime !== 'OPENING') {
    info.push(r.strong ? '4/4 Confirmations' : '3/4 Confirmations');
  }
  if (r.filled) info.push('Futures Entry ' + money(r.underlying), 'Stop ' + money(r.stop), 'Target ' + money(r.target));
  if (opened) info.push((replay ? 'Price at ' : 'Bid at ') + clock(r.markAt));
  if (opened && !connected && !replay) info.push('Prices Paused');
  if (r.warned && opened) info.push('5% Premium Drop');
  item.querySelector('p').textContent = info.filter(Boolean).join(' · ');
  item.querySelector('button').hidden = replay || r.state !== 'OPEN' || !connected;
}

function refreshButtons() {
  const available = RadarPortfolio.totals(trades.values()).available;
  for (const [id, button] of buttons) {
    const row = rows.get(id);
    const expired = Date.now() >= row.at + 60000;
    const q = row.analysis;
    const units = RadarPortfolio.size({ ...q, strong: row.strong }, available,
      q.ask, Math.min(q.askSize, q.bidSize));
    const count = units / q.lot;
    const active = [...trades.values()].some(t => t.symbol === row.symbol && RadarPortfolio.active(t));
    button.disabled = !connected || expired || trades.has(id) || active || !count;
    button.textContent = trades.has(id) ? 'In Trade Log' : expired ? 'Entry Expired' : active ? 'Already Open' :
      !count ? 'Over Budget' : 'Take Paper Trade · ' + count + (count === 1 ? ' Lot' : ' Lots');
  }
}

function addSignal(row) {
  const id = idOf(row);
  const quote = row.analysis;
  const item = element('article');
  item.id = id;
  const header = element('header', null, item);
  element('span', row.side, header, 'direction ' + row.side.toLowerCase());
  element('h3', row.symbol + ' · ' + quote.strike + ' ' + (row.side === 'CALL' ? 'CE' : 'PE'), header);
  element('time', clock(row.at) + ' IST', header);
  element('p', 'Ask ' + money(quote.ask) + ' · Bid ' + money(quote.bid) + ' · ' + row.volume + '× RVOL' +
    (row.strong === undefined ? '' : row.strong ? ' · 4/4 Confirmations' : ' · 3/4 Confirmations'), item);
  element('p', 'Expiry ' + quote.expiry + ' · ' + quote.lot + ' units per lot · ' + money(quote.ask * quote.lot) + ' per lot', item, 'muted');
  const action = element('div', null, item, 'actions');
  const take = element('button', 'Take Paper Trade', action);
  buttons.set(id, take);
  take.onclick = () => {
    take.disabled = true;
    scanner?.postMessage({ type: 'take', id });
  };
  const details = element('details', null, item);
  element('summary', 'Signal Details and Chart', details);
  element('p', 'Futures ' + money(quote.close) + ' · VWAP ' + money(quote.vwap) +
    ' · EMA 5 ' + money(quote.ema5) + ' · EMA 13 ' + money(quote.ema13) + ' · ATR ' + money(quote.atr), details);
  element('p', 'Bid / Ask Size ' + (quote.depthRatio?.toFixed(2) ?? '—') + '× · Spread ' +
    (quote.spread * 100).toFixed(2) + '% · 1-Minute Body ' + Math.round(Math.abs(quote.body) * 100) + '%', details);
  const actions = element('div', null, details, 'actions');
  const chart = element('button', 'Load Upstox Chart', actions, 'secondary');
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
  get('signals').prepend(item);
  get('empty').hidden = true;
  get('count').textContent = rows.size;
  refreshButtons();
}

function receive({ data }) {
  if (data.type === 'depthSummary') {
    const summary = data.summary;
    get('depthGroups').replaceChildren();
    for (const group of summary.groups) {
      const card = element('div', null, get('depthGroups'));
      element('strong', group.group, card);
      element('small', group.complete + ' / ' + group.samples + ' completed', card);
      element('small', (group.complete ? (100 * group.wins / group.complete).toFixed(1) + '% positive' : 'No outcomes yet') +
        ' · Avg ' + (group.average === null ? '—' : group.average.toFixed(2) + '%'), card);
      element('small', group.missed + ' missed', card);
    }
    const count = summary.groups.reduce((n, g) => n + g.samples, 0);
    get('depthStatus').textContent = (summary.enabled ? 'Observing' : 'Paused') + ' · ' + count + ' samples' +
      (summary.dropped ? ' · ' + summary.dropped + ' older samples removed' : '');
    get('depthExport').disabled = !count;
    return;
  }
  if (data.type === 'depthExport') {
    if (!data.rows.length) return;
    const columns = ['symbol','side','strike','expiry','at','bid','ask','bidQty','askQty','imbalance','group',
      'status','exitAt','exitBid','returnPct'];
    const quote = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';
    const csv = [columns.join(','), ...data.rows.map(row => columns.map(c => quote(row[c])).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'momentum-depth-' + day() + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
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
    if (row.state === 'REJECTED') {
      get('trade-' + row.id)?.remove();
      message('Skipped ' + row.symbol + ' · ' + row.reason);
    } else renderTrade(row);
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
  get('status').textContent = status === 'Market closed' ? 'Connected · Market Closed' : status.replace(/\b\w/g, letter => letter.toUpperCase());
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
  replayToken = null;
  clearReplay();
  scanner?.terminate();
  scanner = null;
  get('depthGroups').replaceChildren();
  get('depthExport').disabled = true;
  get('depthStatus').textContent = 'Disconnected · Research samples cleared.';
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
  get('status').textContent = 'Checking Token';
  message('Connecting directly to Upstox…');
  scanner = new Worker('./scanner.js');
  scanner.onmessage = event => {
    const authorized = ['Loading instruments', 'Scanning', 'Pre-market', 'Market closed', 'Waiting for fresh data'].includes(event.data.status);
    if (authorized && !replayToken) {
      replayToken = token;
      get('replayStatus').textContent = 'Select a recent session using currently listed contracts.';
    }
    if (remember && authorized) {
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
    get('status').textContent = 'Scanner Unavailable';
    message('Reload the page to load the latest scanner.');
  };
  scanner.postMessage({ type: 'connect', token, depthEnabled: get('depthEnabled').checked,
    alerts: [...rows.values()], trades: [...trades.values()] });
}

get('depthEnabled').onchange = () => {
  if (scanner) scanner.postMessage({ type: 'depth', enabled: get('depthEnabled').checked });
  else get('depthStatus').textContent = get('depthEnabled').checked ?
    'Will observe when Upstox connects.' : 'Off · Connect Upstox to collect samples.';
};
get('depthExport').onclick = () => scanner?.postMessage({ type: 'depthExport' });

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
function updateNotifications() {
  const granted = 'Notification' in window && Notification.permission === 'granted';
  get('notifications').textContent = granted ? 'Desktop Alerts On' : 'Enable Desktop Alerts';
  get('notifications').disabled = granted;
}
updateNotifications();
window.addEventListener('focus', updateNotifications);
get('notifications').onclick = async () => {
  if (!('Notification' in window)) {
    get('message').textContent = 'Desktop alerts require a supported browser and HTTPS.';
    return;
  }
  const permission = await Notification.requestPermission();
  updateNotifications();
  get('message').textContent = permission === 'granted' ? 'Desktop alerts enabled. Keep this tab open to receive alerts while using other apps.' : 'Allow notifications in your browser’s site settings.';
};
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data.type === 'show-signal') showSignal(data.hash);
});


get('date').textContent = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', dateStyle: 'long'
}).format(Date.now()) + ' · IST';
get('count').textContent = '0';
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




get('replayDate').max = RadarMarket.addDays(day(), -1);
get('replayDate').value = get('replayDate').max;
function clearReplay() {
  completedReplay = null;
  get('replayDownload').disabled = true;
  replayWorker?.terminate();
  replayWorker = null;
  get('playback').hidden = get('cancelReplay').hidden = true;
  get('replayTrades').replaceChildren();
  get('skippedList').replaceChildren();
  get('skippedSetups').open = false;
  get('replayTotals').replaceChildren();
  get('loadDay').disabled = get('replayDate').disabled = false;
  get('replayStatus').textContent = replayToken ? 'Select a recent session using currently listed contracts.' :
    'Connect Upstox to replay a recent trading day.';
}

function renderReplay(data) {
  const { now, end, playing, trades, coverage } = data;
  const done = now === end;
  completedReplay = done ? { day: get('replayDate').value, trades, summary: RadarPortfolio.totals(trades) } : null;
  get('replayDownload').disabled = !completedReplay;
  get('playback').hidden = false;
  get('play').textContent = playing ? 'Pause' : 'Play';
  get('play').disabled = get('finish').disabled = done;
  get('step').disabled = playing || done;
  get('replayStatus').textContent = done ? 'Replay Complete' : playing ? 'Playing' : 'Paused';
  get('replayClock').textContent = clock(now) + ' IST';
  const closed = trades.filter(r => r.state === 'CLOSED');
  const wins = closed.filter(r => r.net > 0).length;
  const losses = closed.filter(r => r.net < 0).length;
  const skipped = trades.filter(r => r.state === 'REJECTED').length;
  const unresolved = trades.filter(r => r.state === 'UNRESOLVED').length;
  if (done && unresolved) get('replayStatus').textContent = 'Replay Complete · Unresolved trades use the last available price.';
  const summary = RadarPortfolio.totals(trades);
  const values = [
    ['Estimated P&L', signed(summary.total)], ['Available Cash', money(summary.available)],
    ['Closed Trades', closed.length], ['Wins / Losses', wins + ' / ' + losses], ['Skipped', skipped]
  ];
  const metrics = get('replayTotals');
  if (!metrics.children.length) {
    for (const [label] of values) {
      const cell = element('div', null, metrics, label === 'Estimated P&L' ? 'total' : '');
      element('span', label, cell);
      element('strong', null, cell);
    }
  }
  values.forEach(([, value], i) => { metrics.children[i].lastChild.textContent = value; });
  get('coverage').textContent = coverage.complete + ' of ' + coverage.instruments + ' futures with full sessions · ' +
    coverage.openingBaselines + ' opening baselines · ' +
    coverage.options + ' of ' + coverage.requested + ' option contracts available · ' +
    unresolved + ' unresolved trades';
  get('skippedSetups').hidden = !skipped;
  get('skippedTitle').textContent = 'Skipped Setups (' + skipped + ')';
  get('noFills').hidden = trades.some(t => t.filled);
  for (const trade of trades) {
    if (trade.filled) renderTrade(trade, true);
    else if (!get('skip-' + trade.id)) {
      const line = element('p', clock(trade.decision) + ' · ' + trade.symbol + ' ' + trade.strike + ' ' +
        trade.side + ' · ' + trade.reason);
      line.id = 'skip-' + trade.id;
      get('skippedList').prepend(line);
    }
  }
}

get('replayForm').onsubmit = event => {
  event.preventDefault();
  if (!replayToken) {
    get('replayStatus').textContent = 'Connect Upstox first.';
    return;
  }
  clearReplay();
  get('cancelReplay').hidden = false;
  get('loadDay').disabled = get('replayDate').disabled = true;
  get('replayStatus').textContent = 'Checking market hours…';
  replayWorker = new Worker('./replay-worker.js');
  replayWorker.onmessage = ({ data }) => {
    if (data.type === 'progress') get('replayStatus').textContent = 'Loading ' + data.label +
      (data.total === undefined ? '…' : ' · ' + data.count + ' / ' + data.total);
    if (data.type === 'frame') renderReplay(data);
    if (data.type === 'error') {
      clearReplay();
      get('replayStatus').textContent = data.message;
    }
  };
  replayWorker.onerror = () => {
    clearReplay();
    get('replayStatus').textContent = 'Could not start replay. Reload this page.';
  };
  replayWorker.postMessage({ type: 'load', token: replayToken, day: get('replayDate').value });
};
get('cancelReplay').onclick = clearReplay;
get('play').onclick = () => replayWorker.postMessage({ type: get('play').textContent === 'Pause' ? 'pause' : 'play' });
get('step').onclick = () => replayWorker.postMessage({ type: 'step' });
get('finish').onclick = () => replayWorker.postMessage({ type: 'finish' });
get('replayDownload').onclick = () => {
  if (!completedReplay) return;
  const { day, trades, summary } = completedReplay;
  const csv = RadarReplayExport.replayCsv(day, trades, summary);
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'momentum-replay-pnl-' + day + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
