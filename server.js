import http from 'node:http';
import { connect, estimate, nearby, ping, sweep } from './store.js';

const db = await connect(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379');
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
const server = http.createServer(async (req, res) => {
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data));
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/ping') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 4096) return send(413, { error: 'Ping too large' });
        chunks.push(chunk);
      }
      let p;
      try { p = JSON.parse(Buffer.concat(chunks).toString()); } catch { return send(400, { error: 'Invalid JSON' }); }
      if (!p || !validId(p.id) || !['rider', 'driver'].includes(p.role) ||
          !Number.isFinite(p.longitude) || Math.abs(p.longitude) > 180 ||
          !Number.isFinite(p.latitude) || Math.abs(p.latitude) > 85.05112878 ||
          (p.available !== undefined && (p.role !== 'driver' || typeof p.available !== 'boolean'))) {
        return send(400, { error: 'Invalid ping fields' });
      }
      await ping(db, p);
      return send(200, { ok: true });
    }
    const [, route, id] = /^\/(fetch|estimate)\/([^/]+)$/.exec(url.pathname) ?? [];
    if (req.method !== 'GET' || !route) return send(404, { error: 'Route not found' });
    if (!validId(id)) return send(400, { error: 'Invalid rider ID' });
    if (route === 'fetch') {
      const drivers = await nearby(db, id);
      return drivers ? send(200, { drivers }) : send(404, { error: 'Rider location missing or expired; ping first' });
    }
    const driverId = url.searchParams.get('driverId');
    if (!validId(driverId)) return send(400, { error: 'Valid driverId required' });
    const result = await estimate(db, id, driverId);
    return send(result.error ? 404 : 200, result);
  } catch (error) {
    console.error(error.message);
    send(503, { error: 'Service unavailable' });
  }
});

const timer = setInterval(() => sweep(db).catch(err => console.error(err.message)), 5000);
server.listen(Number(process.env.PORT ?? 3001), process.env.HOST ?? '127.0.0.1', () => console.log(`Listening on port ${server.address().port}`));
process.on('SIGTERM', () => {
  clearInterval(timer);
  server.close(() => db.quit());
});
