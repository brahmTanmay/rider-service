import { pathToFileURL } from 'node:url';

export async function seed(base) {
  const origin = { latitude: 12.9716, longitude: 77.5946 };
  const points = [
    { role: 'rider', id: 'demo-rider', ...origin },
    ...Array.from({ length: 25 }, (_, i) => ({
      role: 'driver', id: `demo-driver-${String(i + 1).padStart(2, '0')}`,
      ...origin, latitude: origin.latitude + (i + 1) * 0.0015,
    })),
    { role: 'driver', id: 'demo-far', ...origin, latitude: origin.latitude + 0.06 },
    { role: 'driver', id: 'demo-offline', ...origin, available: false },
  ];
  for (const point of points) {
    const res = await fetch(`${base}/ping`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(point) });
    if (!res.ok) throw new Error(`Seed failed for ${point.id}: ${res.status} ${await res.text()}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seed(process.env.BASE_URL ?? 'http://127.0.0.1:3001');
  console.log('Seeded demo-rider, 25 nearby drivers, one distant driver and one offline driver.');
}
