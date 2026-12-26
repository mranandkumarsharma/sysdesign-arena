# SysDesign Arena

**Learn system design by watching your designs break.**

Build an architecture on a canvas, send real-looking traffic through it, and get graded on latency, errors and cost. 25 problems modelled on common interview questions: URL shortener, news feed, chat, webhooks, payments, flash sale and more. Free, no account, and it runs entirely in your browser: **[try it](https://mranandkumarsharma.github.io/sysdesign-arena/)**.

![The first run of the URL shortener: the app server is at 791% load and 73.6% of requests fail](docs/images/first-run.png)

*The first run of problem 1. Two app servers get almost eight times what they can handle, and most requests fail.*

## Why

Most system design practice is reading and drawing boxes. You never see a design fail: the queue that fills during a spike, the cache that goes cold after a deploy, the database primary that fails over while retries pile up. Sandboxes like Breakscale let you play with components, but they don't tell you whether your design is good enough. SysDesign Arena adds the missing part: **problems with targets, automatic grading, and an explanation of what broke first and why.**

## What you can do

- **Build** with load balancers, app servers, caches, databases (replicas, shards, failover), queues, workers, CDNs, rate limiters, external APIs and object storage. Each has the settings that matter: threads, connections, memory, TTLs, timeouts, retries, batching, autoscaling and circuit breakers.
- **Run** a few minutes of traffic in about 200 ms, then replay it and watch each component's load turn from green to red.
- **Get graded** on each problem's targets (p99 latency, error rate, monthly cost, how long jobs wait, retry amplification), with up to three stars for matching the reference design's cost.
- **Understand** what happened: the first component to run out of capacity, why requests failed, retry storms, cold caches, queues that never caught up, plus a timeline of events and charts over time.
- **Compare two runs** of a problem, before and after a change: what you changed, how each figure moved, and both runs in the same charts.
- **Prepare for the interview**: every problem has hints, a reference solution with notes, and the follow-up questions an interviewer would ask.
- **Experiment** in the sandbox with your own traffic, key skew and failures.
- **Share** a design as a link; the design travels compressed inside the URL, with no server involved.
- **Get an AI review** (optional) from Gemini with your own free API key, sent straight from your browser to Google.

![Two runs side by side: what changed in the design, and what it did to latency, errors and cost](docs/images/before-and-after.png)

It works on a phone, with the keyboard alone, and in dark mode.

<p>
  <img src="docs/images/dark.png" alt="A design in dark mode, with an overloaded database whose replicas are 91 seconds behind" width="74%">
  <img src="docs/images/phone.png" alt="Problem 1 on a phone after a run" width="21%">
</p>

## How the simulation works

It does not follow single requests. It moves *rates* through the design in steps of 0.2 seconds, then samples what individual requests would have experienced.

1. **Forward.** Traffic starts at the users and flows along the connections. Each component compares what arrives with what it can handle (threads, CPU cores, connections, memory), queues or refuses the rest, and passes on what it accepted.
2. **Backward.** From the far end back to the users, it draws sample requests. Each one's time is its wait in the queue, plus its own work, plus the time of the calls it makes. A call that fails slowly holds up everyone waiting for it.
3. **Users react.** Failed and timed-out requests come back as retries in a later step, so retry storms appear on their own.

What each part does comes from queueing theory:

- **Waiting** follows M/M/c (Erlang C), or M/M/c/K when the queue is short enough to fill by chance. Above capacity, the backlog grows until the queue is full and the excess is refused.
- **Caches** hold what was read successfully, up to their memory (Che's approximation for LRU) and for their TTL. After a flush they refill only as fast as the database allows.
- **Hot keys** land on one shard or cache node, however many you add.
- **Read replicas** replay the primary's writes a few at a time. Under heavy writes they fall behind, and reads from them return old values.

The same design always gives the same numbers. Tests compare the model with theory and with exact simulations that do follow every request: response times within 12%, cache hit ratios within 2 percentage points, replica lag within 15%. They also check that every reference design passes, with three different random seeds, and that every starting design fails.

It is a model, so it leaves things out: regions, network failures, transactions and exact cloud prices. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details and the known limits.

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
test/            engine, theory, problem and app tests
e2e/             browser tests
scripts/         problem tuning report
```

## Privacy

There is no server, no account and no analytics. Designs and progress stay in your browser's local storage. The optional AI review sends your design and run summary to Google only when you ask for it, using your own key; the key is stored only if you tick "Remember".

## Licence

MIT. The canvas uses [React Flow](https://reactflow.dev) (MIT).
