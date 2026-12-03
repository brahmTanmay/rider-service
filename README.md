# Rider pickup service

Local Node.js 20+ and Redis 7 prototype. A rider pings on app open, fetches up to 20 available drivers within 5 km, then requests the selected driver's pickup ETA. Driver selection does not reserve the driver.

## Run locally

Start a dedicated local Redis instance in one terminal:

```sh
redis-server --bind 127.0.0.1 --port 6379 --save '' --appendonly no
```

In another terminal:

```sh
npm ci
npm start
```

Exercise the flow from a third terminal:

```sh
npm run seed
curl -s http://127.0.0.1:3001/fetch/demo-rider
curl -s 'http://127.0.0.1:3001/estimate/demo-rider?driverId=demo-driver-01'
```

The seed posts real HTTP pings for one Bengaluru rider, 25 eligible drivers, one offline driver, and one beyond 5 km. On a clean instance the fetch returns `demo-driver-01` through `demo-driver-20` in order. The first is about 167 m away with a 25 s estimated pickup time. Rerun the seed to refresh positions. Configure the API with `REDIS_URL`, `HOST`, `PORT`; configure the seed with `BASE_URL`.

## API

| Request | Behavior |
| --- | --- |
| `POST /ping` | JSON fields: `role` (`rider` or `driver`), `id`, numeric `longitude`, `latitude`. Drivers may send `available: false` to go offline; otherwise a ping marks them available. |
| `GET /fetch/{riderId}` | Returns `drivers` with `driverId` and rounded `distanceMeters`, nearest first; an empty list means no eligible drivers. |
| `GET /estimate/{riderId}?driverId={driverId}` | Rechecks freshness and radius. Returns straight-line distance, `etaSeconds`, and the assumed speed of 25 km/h. Does not account for roads or traffic. |

Example app-open ping:

```sh
curl -s http://127.0.0.1:3001/ping -H 'Content-Type: application/json' \
  -d '{"role":"rider","id":"demo-rider","latitude":12.9716,"longitude":77.5946}'
```

Positions use server receipt time. Drivers must ping more frequently than every 60 s; rider positions expire after 5 minutes. Rider and driver IDs are distinct namespaces. Invalid fields return 400; expired or unknown riders and ineligible selected drivers return 404. Fetch distance uses Redis GEO, not driving distance.

## Verification and scale

`npm test` launches isolated local Redis and API processes on ephemeral ports and tests the seeded HTTP flow; `redis-server` must be on `PATH`.
To run the same test on the service port, stop any API already listening there and run `TEST_PORT=3001 npm test`.

This is a single-instance baseline, not a validated 1M RPS deployment. Redis `GEOSEARCH ... ASC COUNT 20` avoids approximate early termination. A second sorted set tracks expiry; lookup prunes expired candidates and refills before returning. A periodic sweep bounds idle buildup under moderate churn. Dense regions or large expiry backlogs can block a single Redis process during a lookup.

Before production, partition by geography, query adjacent partitions across boundaries, deduplicate and merge nearest results, and handle moving drivers across partitions. Budget for location writes separately from fetches: 100 million simultaneously online drivers pinging every 15 s would add about 6.7M writes/s. Specify a percentile and measure end-to-end latency under realistic density, churn, peak skew and failover before claiming sub-100 ms. Add authentication, identity-bound pings, transport security, rate limits and location privacy controls before exposing this API.
