import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';

const web = path.dirname(fileURLToPath(import.meta.url));
const extension = path.join(web, '..', 'chrome-extension');
const output = path.join(web, 'dist');
const webFiles = ['index.html', 'app.js', 'style.css', 'scanner.js', 'strategy.js', 'portfolio.js',
  'cloud-simulation.js', 'replay.js', 'replay-worker.js', 'replay-export.js', 'notifications.js', 'depth-observer.js', '_headers'];
const sharedFiles = ['market-api.js', 'feed-codec.js', 'signal-engine.js', 'browser-storage.js',
  'browser-scanner.js', 'radar32.png', 'radar128.png'];
const build = createHash('sha256');
await mkdir(output, { recursive: true });
// Public identifiers only. Fetch at build time so the browser can still
// resolve contracts when the public download lacks a CORS header.
const url = 'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz';
const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
if (!response.ok) throw Error('NSE instrument download failed (' + response.status + ')');
const raw = Buffer.from(await response.arrayBuffer());
const records = JSON.parse(raw[0] === 31 ? gunzipSync(raw) : raw);
const contracts = records.filter(r => r.segment === 'NSE_FO' && r.underlying_type === 'EQUITY' &&
  ['FUT', 'CE', 'PE'].includes(r.instrument_type)).map(r => ({
  segment: r.segment, underlying_type: r.underlying_type, underlying_symbol: r.underlying_symbol,
  instrument_key: r.instrument_key, instrument_type: r.instrument_type, expiry: r.expiry,
  tick_size: r.tick_size, lot_size: r.lot_size, strike_price: r.strike_price
}));
if (!contracts.some(r => r.instrument_type === 'FUT') || !contracts.some(r => r.instrument_type === 'CE') ||
    !contracts.some(r => r.instrument_type === 'PE')) throw Error('Incomplete NSE instrument list');
const catalogue = gzipSync(JSON.stringify(contracts));
build.update(catalogue);
await writeFile(path.join(output, 'nse-contracts.json.gz'), catalogue);
console.log('Bundled ' + contracts.length + ' public NSE contract identifiers');
for (const [folder, files] of [[web, webFiles], [extension, sharedFiles]]) {
  for (const name of files) {
    const source = path.join(folder, name);
    build.update(name).update(await readFile(source));
    if (name !== 'index.html') await copyFile(source, path.join(output, name));
  }
}
const version = build.digest('hex').slice(0, 16);
const html = await readFile(path.join(web, 'index.html'), 'utf8');
await writeFile(path.join(output, 'index.html'), html.replace('<html lang="en">', '<html lang="en" data-build="' + version + '">'));
await writeFile(path.join(output, 'version.json'), JSON.stringify({ version }));
console.log('Built Momentum Radar ' + version + ' in momentum-web/dist');
