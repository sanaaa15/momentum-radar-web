import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const web = path.dirname(fileURLToPath(import.meta.url));
const extension = path.join(web, '..', 'chrome-extension');
const output = path.join(web, 'dist');
const webFiles = ['index.html', 'app.js', 'style.css', 'scanner.js', 'strategy.js', 'portfolio.js',
  'replay.js', 'replay-worker.js', 'notifications.js', '_headers', '_routes.json'];
const sharedFiles = ['market-api.js', 'feed-codec.js', 'signal-engine.js', 'browser-storage.js',
  'browser-scanner.js', 'radar32.png', 'radar128.png'];
const build = createHash('sha256');
build.update(await readFile(path.join(web, '..', 'functions', 'api', 'instruments.js')));
await mkdir(output, { recursive: true });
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
