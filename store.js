import { createClient } from 'redis';

const drivers = 'rider-service:drivers';
const deadlines = 'rider-service:deadlines';
const rider = id => `rider-service:rider:${id}`;
export const radiusMeters = 5000;
const now = "tonumber(redis.call('TIME')[1])";

export async function connect(url) {
  const db = createClient({ url, disableOfflineQueue: true });
  db.on('error', err => console.error('Redis:', err.message));
  await db.connect();
  return db;
}

export function ping(db, { role, id, longitude, latitude, available = true }) {
  if (role === 'rider') return db.set(rider(id), JSON.stringify([longitude, latitude]), { EX: 300 });
  if (!available) return db.multi().zRem(drivers, id).zRem(deadlines, id).exec();
  return db.eval(`
    redis.call('GEOADD', KEYS[1], ARGV[1], ARGV[2], ARGV[3])
    return redis.call('ZADD', KEYS[2], ${now} + 60, ARGV[3])`,
  { keys: [drivers, deadlines], arguments: [String(longitude), String(latitude), id] });
}

export function sweep(db) {
  return db.eval(`
    local expired = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', ${now}, 'LIMIT', 0, 512)
    if #expired > 0 then
      redis.call('ZREM', KEYS[1], unpack(expired))
      redis.call('ZREM', KEYS[2], unpack(expired))
    end`, { keys: [drivers, deadlines] });
}

export async function nearby(db, id) {
  const rows = await db.eval(`
    local pos = redis.call('GET', KEYS[3])
    if not pos then return false end
    local p = cjson.decode(pos)
    local t = ${now}
    repeat
      local rows = redis.call('GEOSEARCH', KEYS[1], 'FROMLONLAT', p[1], p[2], 'BYRADIUS', ARGV[1], 'm', 'ASC', 'COUNT', 20, 'WITHDIST')
      local removed = false
      local result = {}
      for _, row in ipairs(rows) do
        if tonumber(redis.call('ZSCORE', KEYS[2], row[1]) or 0) <= t then
          redis.call('ZREM', KEYS[1], row[1]); redis.call('ZREM', KEYS[2], row[1]); removed = true
        else
          table.insert(result, row)
        end
      end
      if not removed or #rows < 20 then return result end
    until false`, { keys: [drivers, deadlines, rider(id)], arguments: [String(radiusMeters)] });
  return rows?.map(([driverId, meters]) => ({ driverId, distanceMeters: Math.round(Number(meters)) })) ?? null;
}

export async function estimate(db, riderId, driverId) {
  const [pos, driver] = await db.eval(`
    local p = redis.call('GET', KEYS[3])
    if not p then return {false, false} end
    if tonumber(redis.call('ZSCORE', KEYS[2], ARGV[1]) or 0) <= ${now} then return {p, false} end
    return {p, redis.call('GEOPOS', KEYS[1], ARGV[1])[1]}`,
  { keys: [drivers, deadlines, rider(riderId)], arguments: [driverId] });
  if (!pos) return { error: 'Rider location missing or expired; ping first' };
  if (!driver) return { error: 'Driver unavailable' };
  const rad = Math.PI / 180;
  const [lon, lat] = JSON.parse(pos);
  const [x, y] = driver.map(Number);
  const a = Math.sin((y - lat) * rad / 2) ** 2 + Math.cos(lat * rad) * Math.cos(y * rad) * Math.sin((x - lon) * rad / 2) ** 2;
  const meters = 2 * 6372797.560856 * Math.asin(Math.sqrt(Math.min(1, a))); // Redis GEO's Earth radius
  if (meters > radiusMeters) return { error: 'Driver outside pickup radius' };
  return { driverId, distanceMeters: Math.round(meters), etaSeconds: Math.ceil(meters * 3.6 / 25), assumedSpeedKmh: 25, method: 'straight-line' };
}
