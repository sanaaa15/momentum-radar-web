importScripts('market-api.js', 'feed-codec.js', 'signal-engine.js', 'browser-storage.js', 'browser-scanner.js');

let scanner;
let credentials;
let reconnectAt = 0;
const tracks = Object.create(null);

function connect(token) {
  scanner?.stop();
  credentials = token;
  scanner = new RadarBrowserScanner.BrowserScanner(token, {
    emit: ({ status, rows, risks }) => postMessage({ type: 'state', status, rows, risks }),
    record: () => {},
    taken: () => tracks,
    storage: RadarStorage,
    paper: false,
    morningBrief: false,
    onAuthError: () => {
      credentials = null;
      postMessage({ type: 'state', status: 'Token rejected', rows: [], risks: [] });
    }
  });
  reconnectAt = Date.now() + 30000;
  scanner.start();
}

setInterval(() => {
  if (!credentials || Date.now() < reconnectAt) return;
  const rollover = scanner.day !== RadarMarket.dayOf(Date.now());
  if (rollover) for (const id of Object.keys(tracks)) delete tracks[id];
  if (rollover || scanner.status === 'Scanner startup failed') connect(credentials);
}, 10000);

onmessage = async ({ data }) => {
  if (data.type === 'connect') connect(data.token);
  if (data.type === 'track') {
    if (data.row) tracks[data.id] = { row: data.row, triggered: false };
    else delete tracks[data.id];
    scanner?.updateSubscriptions(true);
  }
  if (data.type === 'chart') {
    const contract = scanner?.contract(data.contract);
    if (!contract) {
      postMessage({ type: 'chart', id: data.id, error: 'Connect to load the option chart.' });
      return;
    }
    try {
      const rows = await scanner.api.intraday(contract.key);
      const prices = (rows || []).filter(row => Number.isFinite(row[4]))
        .sort((a, b) => Date.parse(a[0]) - Date.parse(b[0])).map(row => row[4]);
      postMessage({ type: 'chart', id: data.id, prices });
    } catch {
      postMessage({ type: 'chart', id: data.id, error: 'Upstox candles are unavailable.' });
    }
  }
};
