import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, copyFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const project = path.dirname(fileURLToPath(import.meta.url));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function until(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { const result = await fn(); if (result) return result; } catch (error) { last = error; }
    await delay(250);
  }
  throw new Error(`Timed out waiting for local Worker${last ? ': ' + last.message : ''}`);
}
async function shutdown(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
  await Promise.race([exited, delay(5000)]);
}

test('workerd authenticates and restores simulation and alarms after restart', {timeout: 90000}, async () => {
  const root = path.join(project, '.wrangler', 'runtime-tests');
  await mkdir(root, {recursive: true});
  const dir = await mkdtemp(path.join(root, 'run-'));
  const token = randomBytes(32).toString('base64url');
  let child;
  let output = '';
  try {
    await Promise.all(['worker.mjs','wrangler.jsonc'].map(name => copyFile(path.join(project, name), path.join(dir, name))));
    await writeFile(path.join(dir, '.dev.vars'), `SIMULATION_API_TOKEN="${token}"\n`);
    const port = await availablePort();
    const base = `http://127.0.0.1:${port}`;
    const call = (pathname, method = 'GET', credential = token) => fetch(base + pathname, {method, headers: credential ? {Authorization: `Bearer ${credential}`} : {}});
    async function startRuntime() {
      output = '';
      child = spawn(process.execPath, [path.join(project, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', path.join(dir, 'state'), '--config', path.join(dir, 'wrangler.jsonc')], {cwd: dir, env: {...process.env, XDG_CONFIG_HOME: path.join(dir, 'config'), WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1'}, stdio: ['ignore','pipe','pipe']});
      child.stdout.on('data', chunk => { output += chunk.toString(); });
      child.stderr.on('data', chunk => { output += chunk.toString(); });
      try { await until(async () => (await call('/status')).status === 200); }
      catch (error) { throw new Error(`${error.message}\n${output.replaceAll(token, '[redacted]')}`); }
    }
    await startRuntime();
    const origin = 'https://momentum-radar-web.pages.dev';
    const preflight = await fetch(base + '/start', {method:'OPTIONS', headers:{Origin:origin, 'Access-Control-Request-Method':'POST', 'Access-Control-Request-Headers':'authorization'}});
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    const corsStatus = await fetch(base + '/status', {headers:{Origin:origin, Authorization:'Bearer '+token}});
    assert.equal(corsStatus.status, 200);
    assert.equal(corsStatus.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal((await call('/status','GET','')).status, 401);
    assert.equal((await call('/status','GET',randomBytes(32).toString('base64url'))).status, 401);
    assert.equal((await call('/orders','POST')).status, 404);
    assert.equal((await call('/start','POST')).status, 200);
    const before = await until(async () => { const s = await (await call('/status')).json(); return s.step >= 2 && s.events.length ? s : false; }, 25000);
    assert.equal(before.mode, 'simulation');
    assert.equal(before.running, true);
    await shutdown(child); child = null;
    await startRuntime();
    const restored = await (await call('/status')).json();
    assert.ok(restored.step >= before.step);
    assert.equal(restored.running, true);
    assert.ok(restored.events.some(event => before.events.some(old => old.id === event.id)));
    const resumed = await until(async () => { const s = await (await call('/status')).json(); return s.step > restored.step ? s : false; }, 25000);
    assert.equal((await call('/stop','POST')).status, 200);
    const stopped = await (await call('/status')).json();
    assert.equal(stopped.running, false);
    assert.ok(stopped.step >= resumed.step);
    await shutdown(child); child = null;
    await startRuntime();
    await delay(6500);
    const recoveredStopped = await (await call('/status')).json();
    assert.equal(recoveredStopped.running, false);
    assert.equal(recoveredStopped.step, stopped.step);
  } finally {
    await shutdown(child);
    await rm(dir, {recursive:true, force:true});
  }
});
