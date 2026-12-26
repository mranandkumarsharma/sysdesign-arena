# Architecture

SysDesign Arena is a static single-page app. Everything, including the simulator, runs in the browser.

```
React pages ──► Workspace (canvas, inspector, results)
                   │ design + scenario
                   ▼
            app/runner.ts ──postMessage──► worker/simWorker.ts ──► engine/sim.ts
                   ▲                                                  │
                   └──────────── SimResult (per-second stats) ◄───────┘
                   │
            engine/grade.ts, engine/analysis.ts ──► grade, findings, charts
```

## Data model

- `Design` (`engine/types.ts`): nodes (type, label, params, position) and edges (from, to, kind = all/reads/writes, async, optional). Shared links and saved designs use this format, and `sanitizeDesign` makes untrusted ones safe: unknown types dropped, parameters clamped to the catalog's ranges, and size capped.
- `Scenario`: duration, warm-up, seed, traffic (rate, read share, cacheable share, key count, Zipf skew for reads and writes, item size, network round trip) and timed events (spike, ramp, primary failure, cache flush, instance loss, slow dependency, slow database).
- `Problem` (`problems/types.ts`): a scenario, targets, *fixed* parameters (facts like query time that the player cannot change; applied over every node of that type), starter and reference designs, hints, explanations and follow-up questions.
- The component catalog (`engine/components.ts`) is the single source of truth for each component's settings, defaults, limits, help text and prices. The inspector, the Learn page and sanitisation are all generated from it.

## The simulation step (`engine/sim.ts`)

Each 0.2 s step:

1. **Events** start or end (failover timers, repairs, restores).
2. **Traffic**: the original requests for this step plus retries scheduled from earlier steps, split into cacheable reads, other reads and writes. Each flow also carries its hot-key share.
3. **Forward pass** in topological order. Forwarding components (users, CDN, load balancer, rate limiter, cache misses) split flow evenly over eligible edges; app servers and workers call every eligible edge (fan-out). Each component updates its *stages*. A `Stage` (`engine/queueing.ts`) is a pool of servers with a mean holding time and a bounded waiting line. Below capacity it reports Erlang C waiting, or M/M/c/K when the waiting line is short enough to fill by chance (then it also refuses a few requests, and nobody waits longer than a full queue takes); above capacity its backlog grows at the excess rate and spills once full. Downstream sees the stage's throughput, not its arrivals.
   - App server capacity = instances × min(threads, cores × holding ÷ CPU) ÷ holding, where holding = CPU + the expected cost of each call (from the children's latest samples, capped by the call timeout, and smoothed so sampling noise does not look like a change in load). A server limited by its CPU queues for its cores, not its threads.
   - A server that takes direct requests and jobs from a queue gives the queue only the capacity direct requests leave free.
   - Databases have a hot-shard and a rest-of-shards stage for primaries and for replicas; the hot share is `top key share + (1 − top) / shards`.
   - Replicas replay what their primary accepted, in order and `replayWorkers` at a time (`engine/replication.ts`). A read from one is stale with probability `1 − e^(−m)`, where `m` is the number of unreplayed writes expected for the item it asks for; behind a cache, only items the cache does not hold are asked for. This draws no random numbers and does not change latency or errors.
   - Caches track what they hold (`CacheContents` in `engine/cacheModel.ts`): the probability that each group of equally popular keys is present. It rises when a miss is read successfully from behind the cache, falls one TTL after an item was stored, and is limited by the Che approximation for LRU. So a flushed cache warms up at the speed the database allows, and a cache with a TTL runs empty while its database is down. The miss stream's hot-key share is recomputed, and a second cache in a row only answers what the first does not hold.
   - Queues keep FIFO cohorts so the age of the oldest job is exact. Consumers pull at their capacity, and failed jobs return with their original age.
4. **Backward pass** in reverse topological order: each node draws 64 samples per class. A sample's latency is the stage wait plus random work time plus samples drawn from the components it calls; its weight is the probability it succeeded, and it also carries how long it takes to fail, so a call that times out holds the threads of every caller waiting for it. Users draw 256 samples to give latency percentiles, timeouts and the failure probability.
5. **Retries**: failed attempts are scheduled into later steps by attempt number, with fixed or jittered exponential backoff, counted from when the user learns of the failure. Rate-limited attempts are retried only if the client says so. A request fails for the user only when its last attempt fails.
6. **Circuit breakers** (which weigh each kind of call by how often it is made), **autoscaling** (once a second, with boot delay and scale-in after 30 s), and **statistics** (per second, plus a log-scale histogram for the run).

Determinism comes from one seeded PRNG (`engine/rng.ts`) and fixed iteration order.

## Validation

- `test/engine.test.ts`: Erlang C values; M/M/1 percentiles; an exact request-by-request M/M/c simulation at two loads; overload refusing exactly the excess; cores capping throughput; determinism; Che versus an exact LRU cache; flushes; retry storms and random-failure retries; failover with and without replicas; rate limiting; queue backlog and drain; autoscaling; hot shards; timeouts, circuit breakers and optional calls; validation; cost.
- `test/theory.test.ts`: the awkward corners, against theory or exact simulations written separately in `test/helpers.ts`: short queues (Erlang B, M/M/c/K), 99.9% load, CPU queueing behind slow calls, TTL caches, a cache whose source fails or refuses, caches in a row, slow failures two tiers down, breakers, shared servers, hot keys from two streams, overlapping events.
- `test/replication.test.ts`: replica lag and stale reads against an exact write-by-write simulation, and what makes replicas fall behind and catch up.
- `test/problems.test.ts`: problem data consistency; every reference passes and every starter fails, with a useful explanation; references also pass with two other seeds; the numbers of problem 1's first Run are fixed.
- `test/app.test.ts`: share links (round trip, hostile input), sanitisation, grading stars, the AI prompt.
- `e2e/`: real browser flows on desktop and a phone-sized screen.

## Known limits

No network partitions or regions (distance is a fixed round trip), no data-consistency effects beyond replica lag (conflicts, stale values kept in caches, writes lost on failover), global rather than per-client rate limits, fixed cores per instance, and simplified prices. Replaying writes takes no capacity from a replica's reads, takes a tenth of the original write (an assumption), and does not serialise writes to the same item. Under overload the queue limit counts requests waiting for a thread, not those already holding a thread while they wait for a core. A pool of servers shares one queue, which is slightly kinder than separate queues behind a load balancer. These are left as interview follow-up questions rather than simulated.

## Adding a problem

1. Write it in `src/problems/batchN.ts` (scenario, targets, fixed facts, starter, reference, notes, hints, follow-ups).
2. Run `npm run tune` and adjust numbers until the reference passes with some margin and the starter fails for the intended reason.
3. `npm test` enforces both, plus two extra seeds.
4. If reference costs change, bump `ENGINE_VERSION` in `src/ui/pages/Arena.tsx` so browsers recompute star thresholds.
