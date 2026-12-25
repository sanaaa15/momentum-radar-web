importScripts('market-api.js', 'feed-codec.js', 'signal-engine.js', 'browser-scanner.js', 'strategy.js', 'portfolio.js', 'depth-observer.js');

let scanner, credentials, book;
let depth = new RadarDepthObserver();
let reconnectAt = 0;
const send = data => postMessage(data);

function connect(token) {
  scanner?.stop();
  credentials = token;
  scanner = new RadarBrowserScanner.BrowserScanner(token, {
    emit: ({ status, rows }) => send({ type: 'state', status, rows, code: scanner.errorCode }),
    record: row => {
      if (row.outcome === 'ALERT') book.signals.set(RadarEngine.publicId(RadarEngine.publicSignal(row)), row);
      if (row.state) send({ type: 'trade', row });
    },
    taken: () => ({}),
    strategy: () => new WebStrategy(),
    observeQuote: (q, contract, now) => depth.quote(q, contract, now),
    onReady: engine => book.attach(engine, Date.now()),
    paper: false,
    morningBrief: false,
    onAuthError: () => {
      credentials = null;
      send({ type: 'state', status: 'Token rejected', code: scanner.errorCode, rows: [] });
    }
  });
  reconnectAt = Date.now() + 30000;
  scanner.start();
}

setInterval(() => {
  if (depth.enabled) send({ type: 'depthSummary', summary: depth.summary(Date.now()) });
  if (!credentials) return;
  if (scanner.day !== RadarMarket.dayOf(Date.now())) {
    scanner.stop();
    credentials = null;
    send({ type: 'rollover' });
  } else if (scanner.status === 'Scanner startup failed' && Date.now() >= reconnectAt) connect(credentials);
}, 10000);

onmessage = async ({ data }) => {
  if (data.type === 'connect') {
    book = new RadarPortfolio.Portfolio(data.trades, send);
    depth = new RadarDepthObserver();
    if (data.depthEnabled) depth.start();
    connect(data.token);
  }
  if (data.type === 'depth') {
    if (data.enabled) depth.start(); else depth.stop();
    send({ type: 'depthSummary', summary: depth.summary(Date.now()) });
  }
  if (data.type === 'depthExport') {
    send({ type: 'depthExport', rows: depth.export() });
  }
  if (data.type === 'take' || data.type === 'close') {
    const error = book[data.type](data.id, Date.now());
    if (error) send({ type: 'error', message: error });
    scanner?.updateSubscriptions(true);
  }
  if (data.type === 'chart') {
    const contract = scanner?.contract(data.contract);
    if (!contract) return send({ type: 'chart', id: data.id, error: 'Connect to load the option chart.' });
    try {
      const rows = await scanner.api.intraday(contract.key);
      const prices = (rows || []).filter(row => Number.isFinite(row[4]))
        .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0])).map(row => row[4]);
      send({ type: 'chart', id: data.id, prices });
    } catch {
      send({ type: 'chart', id: data.id, error: 'Upstox candles are unavailable.' });
    }
  }
};
