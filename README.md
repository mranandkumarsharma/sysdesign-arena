# SysDesign Arena

**Learn system design by watching your designs break.**

Build an architecture on a canvas, send real-looking traffic through it, and get graded on latency, errors and cost. 25 problems modelled on common interview questions: URL shortener, news feed, chat, webhooks, payments, flash sale and more. Free, no account, and it runs entirely in your browser.

## Why

Most system design practice is reading and drawing boxes. You never see a design fail: the queue that fills during a spike, the cache that goes cold after a deploy, the database primary that fails over while retries pile up. Sandboxes like Breakscale let you play with components, but they don't tell you whether your design is good enough. SysDesign Arena adds the missing part: **problems with targets, automatic grading, and an explanation of what broke first and why.**

## What you can do

- **Build** with load balancers, app servers, caches, databases (replicas, shards, failover), queues, workers, CDNs, rate limiters, external APIs and object storage. Each has the settings that matter: threads, connections, memory, TTLs, timeouts, retries, batching, autoscaling and circuit breakers.
- **Run** a few minutes of traffic in about 200 ms, then replay it and watch each component's load turn from green to red.
- **Get graded** on each problem's targets (p99 latency, error rate, monthly cost, how long jobs wait, retry amplification), with up to three stars for matching the reference design's cost.
- **Understand** what happened: the first component to run out of capacity, why requests failed, retry storms, cold caches, queues that never caught up, plus a timeline of events and charts over time.
- **Prepare for the interview**: every problem has hints, a reference solution with notes, and the follow-up questions an interviewer would ask.
- **Experiment** in the sandbox with your own traffic, key skew and failures.
- **Share** a design as a link; the design travels compressed inside the URL, with no server involved.
- **Get an AI review** (optional) from Gemini with your own free API key, sent straight from your browser to Google.

## How the simulator works

Time advances in 0.2 s steps. In each step, traffic flows forward through the design: each component turns its arrivals into load on thread pools, connection pools or cache nodes, works out what it must refuse, and passes the rest on. Then the simulator works backwards, drawing sample requests whose latency combines queueing delay, random work time and samples from whatever the component calls.

- Waiting below capacity follows **M/M/c queueing (Erlang C)**; above capacity a backlog grows until the queue is full, then the excess is refused.
- Cache hit ratios use the **Che approximation** for LRU under Zipf popularity, with TTLs and warm-up after a flush.
- **Hot keys** are concentrated on one shard or cache node. CPU cores cap throughput however many threads you add, and slow downstream calls hold threads.
- **Retries, timeouts, failover, instance loss with health checks, autoscaling with boot delay, circuit breakers, batching** and **optional calls** all play out on the timeline.
- Runs are **deterministic**: the same design and problem always give the same numbers.

The model is checked by tests against theory and exact simulations. A single server matches M/M/1 percentiles within 8%. A server pool matches a request-by-request M/M/c simulation within 10% at 50% and 85% load. The cache model matches an exact LRU cache within 2 percentage points. On every build, each problem's reference design is checked to pass (with three different random seeds) and its starting design to fail. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the details and the known limits.

## Run it locally

Requires Node.js 22 or newer.

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # engine, problem and app tests (Vitest)
npm run build        # static site in dist/
npm run e2e          # browser tests (Playwright; uses your installed Chrome locally)
npm run check        # all of the above
npm run tune         # report how each problem's reference and starting designs score
```

## Deploy (free)

The site is static files in `dist/` with hash-based routing, so any static host works.

- **GitHub Pages:** in the repository's settings, set Pages to deploy from GitHub Actions, then add a repository variable `PAGES_ENABLED` = `true`. Every push to `main` then tests, builds and publishes the site.
- **Cloudflare Pages:** connect the repository, with build command `npm run build` and output directory `dist`.

## Project layout

```
src/engine/      the simulator: components, queueing, cache model, simulation, grading, analysis
src/problems/    the 25 graded problems
src/app/         browser plumbing: routing, storage, share links, simulation worker client, AI review
src/worker/      runs simulations off the main thread
src/ui/          React pages, the canvas (React Flow), charts and results
test/            engine, problem and app tests
e2e/             browser tests
scripts/         problem tuning report
```

## Privacy

There is no server, no account and no analytics. Designs and progress stay in your browser's local storage. The optional AI review sends your design and run summary to Google only when you ask for it, using your own key; the key is stored only if you tick "Remember".

## Licence

MIT. The canvas uses [React Flow](https://reactflow.dev) (MIT).
