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
3. **Forward pass** in topological order. Forwarding components (users, CDN, load balancer, rate limiter, cache misses) split flow evenly over eligible edges; app servers and workers call every eligible edge (fan-out). Each component updates its *stages*. A `Stage` (`engine/queueing.ts`) is a pool of servers with a mean holding time and a bounded waiting line. Below capacity it reports Erlang C waiting; above capacity its backlog grows at the excess rate and spills once full. Downstream sees the stage's throughput, not its arrivals.
   - App server capacity = instances × min(threads, cores × holding ÷ CPU) ÷ holding, where holding = CPU + the expected cost of each call (from the children's latest samples, capped by the call timeout).
   - Databases have a hot-shard and a rest-of-shards stage for primaries and for replicas; the hot share is `top key share + (1 − top) / shards`.
   - Caches compute the hit ratio with the Che approximation (`engine/cacheModel.ts`) from memory, key count, skew, TTL and time since the last flush. The miss stream's hot-key share is recomputed.
   - Queues keep FIFO cohorts so the age of the oldest job is exact. Consumers pull at their capacity, and failed jobs return with their original age.
4. **Backward pass** in reverse topological order: each node draws 64 samples per class. A sample's latency is the stage wait plus random work time plus samples drawn from the components it calls; its weight is the probability it succeeded. Users draw 256 samples to give latency percentiles, timeouts and the failure probability.
5. **Retries**: failed attempts are scheduled into later steps by attempt number, with fixed or jittered exponential backoff. Rate-limited attempts are retried only if the client says so. A request fails for the user only when its last attempt fails.
6. **Circuit breakers, autoscaling** (once a second, with boot delay and scale-in after 30 s), and **statistics** (per second, plus a log-scale histogram for the run).

Determinism comes from one seeded PRNG (`engine/rng.ts`) and fixed iteration order.

## Validation

- `test/engine.test.ts`: Erlang C values; M/M/1 percentiles; an exact request-by-request M/M/c simulation at two loads; overload refusing exactly the excess; cores capping throughput; determinism; Che versus an exact LRU cache; flushes; retry storms and random-failure retries; failover with and without replicas; rate limiting; queue backlog and drain; autoscaling; hot shards; timeouts, circuit breakers and optional calls; validation; cost.
- `test/problems.test.ts`: problem data consistency; every reference passes and every starter fails, with a useful explanation; references also pass with two other seeds.
- `test/app.test.ts`: share links (round trip, hostile input), sanitisation, grading stars, the AI prompt.
- `e2e/`: real browser flows on desktop and a phone-sized screen.

## Known limits

No network partitions or regions (distance is a fixed round trip), no data-consistency effects (replication lag, lost writes), global rather than per-client rate limits, fixed cores per instance, and simplified prices. These are left as interview follow-up questions rather than simulated.

## Adding a problem

1. Write it in `src/problems/batchN.ts` (scenario, targets, fixed facts, starter, reference, notes, hints, follow-ups).
2. Run `npm run tune` and adjust numbers until the reference passes with some margin and the starter fails for the intended reason.
3. `npm test` enforces both, plus two extra seeds.
4. If reference costs change, bump `ENGINE_VERSION` in `src/ui/pages/Arena.tsx` so browsers recompute star thresholds.
