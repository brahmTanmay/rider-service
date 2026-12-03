import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { seed } from '../seed.js';
import { connect } from '../store.js';

test('rider pickup flow against isolated Redis', { timeout: 15000 }, async t => {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  function launch(cmd, args, ready, env) {
    const child = spawn(cmd, args, { env: { ...process.env, ...env } });
    t.after(() => child.kill());
    return new Promise((resolve, reject) => {
      let output = '';
      child.once('error', reject);
      child.once('exit', code => reject(new Error(`${cmd} exited (${code}): ${output}`)));
      child.stdout.on('data', data => {
        output += data;
        const match = output.match(ready);
        if (match) resolve(match);
      });
      child.stderr.on('data', data => { output += data; });
    });
  }
  await launch('redis-server', ['--bind', '127.0.0.1', '--port', String(port), '--save', '', '--appendonly', 'no'], /Ready to accept connections/);
  const url = `redis://127.0.0.1:${port}`;
  const [, httpPort] = await launch(process.execPath, ['server.js'], /Listening on port (\d+)/, { REDIS_URL: url, PORT: process.env.TEST_PORT ?? '0', HOST: '127.0.0.1' });
  const base = `http://127.0.0.1:${httpPort}`;
  const get = path => fetch(base + path);
  assert.equal((await get('/fetch/demo-rider')).status, 404);
  assert.equal((await fetch(base + '/ping', { method: 'POST', body: '{}' })).status, 400);
  await seed(base);
  const list = async () => (await (await get('/fetch/demo-rider')).json()).drivers;
  const drivers = await list();
  assert.deepEqual(drivers.map(d => d.driverId), Array.from({ length: 20 }, (_, i) => `demo-driver-${String(i + 1).padStart(2, '0')}`));
  const eta = await (await get('/estimate/demo-rider?driverId=demo-driver-01')).json();
  assert.ok(Math.abs(eta.distanceMeters - 167) < 2);
  assert.equal(eta.etaSeconds, 25);
  for (const id of ['demo-far', 'demo-offline']) assert.equal((await get(`/estimate/demo-rider?driverId=${id}`)).status, 404);
  const db = await connect(url);
  try {
    await db.zAdd('rider-service:deadlines', [{ score: 0, value: 'demo-driver-01' }]);
    assert.equal((await get('/estimate/demo-rider?driverId=demo-driver-01')).status, 404);
    const fresh = await list();
    assert.equal(fresh.length, 20);
    assert.equal(fresh[0].driverId, 'demo-driver-02');
    assert.equal(fresh.at(-1).driverId, 'demo-driver-21');
    await db.expire('rider-service:rider:demo-rider', 0);
    assert.equal((await get('/fetch/demo-rider')).status, 404);
  } finally { await db.quit(); }
});
