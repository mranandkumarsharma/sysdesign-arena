import { design, sc } from "./common";
import type { Problem } from "./types";

export const batch3: Problem[] = [
  {
    id: "order-workflow",
    number: 16,
    title: "Order workflow",
    level: "Advanced",
    tagline: "A two-stage pipeline with a slow shipping API, and half the workers die.",
    brief: [
      "Each order goes through two stages: first it is charged and stock is reserved (a database write), then a shipping label is bought from a carrier's API, which takes 800 ms. Customers only wait for the order to be accepted.",
      "Midway through, an outage kills half of every fleet for a minute. Orders may be delayed, but none may be lost, and no stage may fall more than a minute and a half behind.",
    ],
    facts: [
      "2,000 requests a second: 80% place orders, 20% check status.",
      "API servers need 3 ms of CPU; workers 10 ms per step. Database writes take 15 ms.",
      "The carrier API takes 800 ms, fails 2% of calls and accepts up to 5,000 a second.",
    ],
    scenario: sc(16, { rps: 2000, readRatio: 0.2, keys: 1_000_000 }, [{ type: "killInstances", at: 150, duration: 60, fraction: 0.5, label: "An outage kills half of every fleet." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 120 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 90 },
      { metric: "jobLossPct", op: "<=", value: 0 },
      { metric: "costPerMonth", op: "<=", value: 2000 },
    ],
    fixed: { service: { cpuMs: 3 }, worker: { cpuMs: 10 }, database: { readMs: 5, writeMs: 15 }, externalApi: { latencyMs: 800, errorPct: 2, rateLimitRps: 5000, costPer1k: 0 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 2 }, "Orders API")
      .add("database", "db", {}, "Orders DB")
      .add("queue", "q1", {}, "Orders queue")
      .add("worker", "w1", { instances: 2, threads: 50 }, "Charge & reserve")
      .add("queue", "q2", {}, "Fulfilment queue")
      .add("worker", "w2", { instances: 2, threads: 50 }, "Shipping")
      .add("externalApi", "carrier", {}, "Carrier API")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db", "reads")
      .publish("app", "q1", "writes")
      .link("q1", "w1")
      .link("w1", "db")
      .publish("w1", "q2")
      .link("q2", "w2")
      .link("w2", "carrier")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", { healthCheckS: 2 }, "Load balancer")
      .add("service", "app", { instances: 4 }, "Orders API")
      .add("database", "db", {}, "Orders DB")
      .add("queue", "q1", {}, "Orders queue")
      .add("worker", "w1", { instances: 8, threads: 50 }, "Charge & reserve")
      .add("queue", "q2", {}, "Fulfilment queue")
      .add("worker", "w2", { instances: 10, threads: 300 }, "Shipping")
      .add("externalApi", "carrier", {}, "Carrier API")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db", "reads")
      .publish("app", "q1", "writes")
      .link("q1", "w1")
      .link("w1", "db")
      .publish("w1", "q2")
      .link("q2", "w2")
      .link("w2", "carrier")
      .build(),
    referenceNotes: [
      "Each stage is sized on its own: the first is CPU-bound (about 400 orders a second per worker), the second waits on the carrier (300 threads per worker keep enough calls in flight).",
      "Every fleet has enough headroom to run at half size during the outage, so backlogs stay short.",
      "Failed carrier calls go back in the queue and are retried; nothing is lost.",
    ],
    hints: ["Size each stage separately: one is limited by CPU, the other by waiting.", "If half of a fleet dies, can the other half carry the load?"],
    breaks: ["Two workers per stage cannot keep up even before the outage: both queues grow without limit."],
    followUps: [
      "How do you make each step safe to retry (idempotency, recording progress per step)?",
      "The charge succeeds but the shipping label can never be bought. How do you undo the charge (sagas, compensating actions)?",
      "Would you use a workflow engine (Temporal, Step Functions) instead of queues? What does it give you?",
      "How do you show a customer where their order is in the pipeline?",
    ],
    concepts: ["pipelines", "per-stage sizing", "sagas", "headroom"],
  },
  {
    id: "like-counter",
    number: 17,
    title: "Like counter",
    level: "Advanced",
    tagline: "A post goes viral: a quarter of all likes hit one database row.",
    brief: [
      "Your app counts likes and views: 40,000 increments a second and 10,000 reads of counts. Everyone is liking the same viral post, so a quarter of all increments update one row.",
      "Updating a counter row takes 10 ms because the row is locked. Sharding cannot split a single row. Counts may lag a few seconds behind.",
    ],
    facts: [
      "App servers need 1 ms of CPU per request; workers 0.2 ms per message.",
      "Counter reads take 2 ms; increments 10 ms, whether they add 1 or 1,000.",
      "1 million posts; increments are very concentrated (skew 1.3).",
    ],
    scenario: sc(17, { rps: 50000, readRatio: 0.2, keys: 1_000_000, zipf: 1.1, writeZipf: 1.3, itemKB: 0.1, responseKB: 0.2 }),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 10 },
      { metric: "costPerMonth", op: "<=", value: 2200 },
    ],
    fixed: { service: { cpuMs: 1 }, worker: { cpuMs: 0.2 }, database: { readMs: 2, writeMs: 10 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 16 }, "Counter API")
      .add("cache", "cache", { memoryGB: 1 }, "Count cache")
      .add("database", "db", { shards: 4, poolSize: 100 }, "Counters DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .link("app", "db", "writes")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 16 }, "Counter API")
      .add("cache", "cache", { memoryGB: 1, ttlS: 5 }, "Count cache")
      .add("queue", "q", {}, "Increment stream")
      .add("worker", "agg", { instances: 3, threads: 50, batchSize: 100 }, "Aggregator")
      .add("database", "db", { poolSize: 50 }, "Counters DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .publish("app", "q", "writes")
      .link("q", "agg")
      .link("agg", "db")
      .build(),
    referenceNotes: [
      "Aggregators add up 100 increments and write the sum once: 40,000 increments a second become 400 writes, and the viral row gets about 100 instead of 10,000.",
      "Counts are read from a cache with a 5-second TTL, so slightly stale counts are fine and cheap.",
    ],
    hints: ["The problem is one row, so splitting the table won't help.", "An increment of 100 costs the same as an increment of 1."],
    breaks: ["The viral row needs about 10,000 updates a second at 10 ms each: 100 connections on one shard, all fighting for the same lock. Shards do not help; the hot row lives on one of them."],
    followUps: [
      "If an aggregator crashes after reading messages but before writing, are likes lost or double-counted? How do you fix that?",
      "Could each app server keep counts in memory and flush them? What do you lose if it crashes?",
      "How would you show an exact count to the post's owner and an approximate one to everyone else?",
    ],
    concepts: ["hot keys", "write batching", "eventual consistency"],
  },
  {
    id: "global-readers",
    number: 18,
    title: "Global readers",
    level: "Core",
    tagline: "Readers worldwide, servers in one region 150 ms away. Make pages feel instant.",
    brief: [
      "Your news site's servers are in one region, but readers are all over the world: a round trip to the servers takes 150 ms on average. 20,000 requests a second; most are articles that are the same for everyone.",
      "Readers should get a typical page in under 40 ms. No matter how fast your servers are, a 150 ms round trip makes that impossible from one place.",
    ],
    facts: [
      "Users are 150 ms from your servers and 10 ms from a CDN edge.",
      "80% of reads are public articles a CDN may cache; it keeps 90% of them.",
      "App servers need 3 ms of CPU per request. Database reads 5 ms, writes 10 ms.",
    ],
    scenario: sc(18, { rps: 20000, readRatio: 0.95, cacheableRatio: 0.8, keys: 1_000_000, zipf: 1, itemKB: 4, responseKB: 40, originRttMs: 150 }),
    targets: [
      { metric: "p50Ms", op: "<=", value: 40 },
      { metric: "p99Ms", op: "<=", value: 350 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "costPerMonth", op: "<=", value: 1500 },
    ],
    fixed: { service: { cpuMs: 3 }, database: { readMs: 5, writeMs: 10 }, cdn: { hitRatio: 0.9 }, client: { timeoutMs: 2000 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 20 }, "Web server")
      .add("cache", "cache", { memoryGB: 4 }, "Cache")
      .add("database", "db", {}, "Database")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build(),
    reference: design()
      .add("cdn", "cdn", {}, "CDN")
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 7 }, "Web server")
      .add("cache", "cache", { memoryGB: 4 }, "Cache")
      .add("database", "db", {}, "Database")
      .link("users", "cdn")
      .link("cdn", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build(),
    referenceNotes: [
      "The CDN answers about 70% of requests from an edge 10 ms away; the median comes from those.",
      "Everything else still crosses the ocean, which is why p99 is over 100 ms. Seven servers handle the 6,300 requests a second that reach them.",
    ],
    hints: ["Physics: no server is faster than the speed of light.", "Which responses are the same for everyone?"],
    breaks: ["Every request crosses the 150 ms round trip, so the median can never get under 150 ms, however many servers you add."],
    followUps: [
      "Personalised pages (logged-in users) cannot be cached at the edge as a whole. What can (fragments, edge-side includes)?",
      "When would you run servers and databases in several regions instead? What gets hard (writes, consistency)?",
      "An article is corrected. How fast must the CDN copies change, and how do you purge them?",
    ],
    concepts: ["latency budget", "CDN", "edge caching"],
  },
  {
    id: "typeahead",
    number: 19,
    title: "Search suggestions",
    level: "Advanced",
    tagline: "60,000 keystrokes a second. Every suggestion must arrive within 70 ms.",
    brief: [
      "As people type, your search box suggests completions: one request per keystroke, 60,000 a second. Suggestions that arrive late are useless, because the user has typed the next letter.",
      "Prefix lookups in the database take 15 ms, and its slow tail is what blows the latency target. Popular prefixes are extremely popular.",
    ],
    facts: ["App servers need 1 ms of CPU per request.", "Prefix lookups take 15 ms; there are 5 million prefixes of 2 KB each.", "Prefix popularity is steep (skew 1.2)."],
    scenario: sc(19, { rps: 60000, readRatio: 1, keys: 5_000_000, zipf: 1.2, itemKB: 2, responseKB: 1 }),
    targets: [
      { metric: "p99Ms", op: "<=", value: 70 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "costPerMonth", op: "<=", value: 2000 },
    ],
    fixed: { service: { cpuMs: 1 }, database: { readMs: 15, writeMs: 15 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 20 }, "Suggest API")
      .add("database", "db", { poolSize: 200, replicas: 4, readFromReplicas: true }, "Prefix index")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 20 }, "Suggest API")
      .add("cache", "cache", { nodes: 2, memoryGB: 8, ttlS: 3600 }, "Suggestion cache")
      .add("database", "db", { poolSize: 100 }, "Prefix index")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build(),
    referenceNotes: [
      "All 5 million prefixes fit in 16 GB of cache, and with a long TTL nearly every request is a cache hit (about half a millisecond).",
      "p99 is set by the slowest 1% of requests: once fewer than 1% of requests reach the database, its slow tail no longer counts.",
    ],
    hints: ["p99 is about the slowest 1% of requests. What decides which requests are slow here?", "How much memory would it take to hold every prefix?"],
    breaks: ["Every request goes to the index. 15 ms lookups with a normal slow tail put the 99th percentile over 100 ms, even with plenty of replicas."],
    followUps: [
      "How would you build the prefix data (a trie, precomputed top-k per prefix) and update it as trends change?",
      "Could the browser cache suggestions or debounce keystrokes? What would that save?",
      "How would you personalise suggestions without losing the cache?",
    ],
    concepts: ["tail latency", "caching for latency", "working set"],
  },
  {
    id: "thumbnails",
    number: 20,
    title: "Thumbnail pipeline",
    level: "Core",
    tagline: "Image resizing is CPU-heavy, and uploads triple in the evening rush.",
    brief: [
      "Every uploaded photo needs thumbnails. Resizing takes 300 ms of CPU per photo. Normally 300 photos a second arrive; during the evening rush it is three times that for a minute and a half.",
      "Buying enough workers for the rush all day long is expensive. Thumbnails may lag a little, but not more than two minutes.",
    ],
    facts: [
      "Workers need 300 ms of CPU per photo, then store thumbnails in object storage (50 ms).",
      "A new worker takes 60 s to start.",
      "The upload API needs 2 ms of CPU per request.",
    ],
    scenario: sc(20, { rps: 300, readRatio: 0, keys: 10_000_000 }, [{ type: "spike", at: 100, duration: 90, factor: 3, label: "Evening rush: 3× uploads for 90 s." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 120 },
      { metric: "costPerMonth", op: "<=", value: 3000 },
    ],
    fixed: { service: { cpuMs: 2 }, worker: { cpuMs: 300, scaleDelayS: 60 }, objectStorage: { latencyMs: 50 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 2 }, "Upload API")
      .add("queue", "q", {}, "Resize queue")
      .add("worker", "w", { instances: 24, threads: 8 }, "Resizer")
      .add("objectStorage", "s3", {}, "Object storage")
      .link("users", "lb")
      .link("lb", "app")
      .publish("app", "q")
      .link("q", "w")
      .link("w", "s3")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 2 }, "Upload API")
      .add("queue", "q", {}, "Resize queue")
      .add("worker", "w", { instances: 28, threads: 8, autoscale: true, minInstances: 28, maxInstances: 60, targetUtil: 0.75 }, "Resizer")
      .add("objectStorage", "s3", {}, "Object storage")
      .link("users", "lb")
      .link("lb", "app")
      .publish("app", "q")
      .link("q", "w")
      .link("w", "s3")
      .build(),
    referenceNotes: [
      "Each worker resizes about 13 photos a second (4 cores, 300 ms each). 28 handle normal traffic with a little room.",
      "The autoscaler sees the queue growing and starts more workers; they arrive a minute later and clear the backlog, then scale back in.",
      "Running enough workers for the rush all day would also meet the delay target, but costs more than the budget allows.",
    ],
    hints: ["Work out how many photos one worker can resize per second.", "The rush is short. Do you need peak capacity all the time?"],
    breaks: ["24 workers only just keep up with normal traffic. During the rush the backlog grows by about 600 photos a second and takes minutes to clear."],
    followUps: [
      "Autoscaling reacts a minute late. Could you scale on a schedule, since the rush happens every evening?",
      "Would cheaper interruptible machines (spot instances) work for this? What happens when one is taken away mid-resize?",
      "Should the original upload wait for the thumbnail? What does the user see until it is ready?",
    ],
    concepts: ["autoscaling", "CPU-bound work", "cost vs latency"],
  },
  {
    id: "ride-locations",
    number: 21,
    title: "Ride-hailing locations",
    level: "Advanced",
    tagline: "Drivers send their location every few seconds, and the evening peak doubles it.",
    brief: [
      "Every active driver reports their location every few seconds: 45,000 updates a second, plus 5,000 rider requests a second that search for nearby drivers. During the evening peak, traffic doubles over two minutes and stays there.",
      "Riders must see fresh positions: an update older than five seconds is useless. Nearby-driver searches are geo queries that take 20 ms.",
    ],
    facts: [
      "App servers need 1 ms of CPU; workers 0.2 ms per update.",
      "Location writes take 3 ms, or the same for a batch. Nearby searches take 20 ms.",
      "New app servers take as long to start as you set (default 60 s).",
    ],
    scenario: sc(21, { rps: 50000, readRatio: 0.1, keys: 500_000, zipf: 0.5, itemKB: 0.2, responseKB: 1 }, [{ type: "ramp", at: 60, duration: 120, factor: 2, label: "Evening peak: traffic doubles over two minutes." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 200 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 5 },
      { metric: "costPerMonth", op: "<=", value: 5000 },
    ],
    fixed: { service: { cpuMs: 1 }, worker: { cpuMs: 0.2 }, database: { readMs: 20, writeMs: 3 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 20 }, "Location API")
      .add("database", "db", { poolSize: 100, replicas: 2 }, "Location store")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 16, autoscale: true, minInstances: 16, maxInstances: 40, targetUtil: 0.6, scaleDelayS: 60 }, "Location API")
      .add("queue", "q", {}, "Update stream")
      .add("worker", "w", { instances: 6, threads: 50, batchSize: 100 }, "Location writer")
      .add("database", "db", { poolSize: 100, replicas: 3, readFromReplicas: true }, "Location store")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db", "reads")
      .publish("app", "q", "writes")
      .link("q", "w")
      .link("w", "db")
      .build(),
    referenceNotes: [
      "Updates go through a stream to writers that store 100 at a time: 90,000 updates a second become 900 writes.",
      "Three replicas carry the 10,000 nearby searches a second at the peak (20 ms each).",
      "API servers autoscale from 16 to about 40 as the peak builds; a two-minute ramp gives the autoscaler time to react.",
    ],
    hints: ["Separate the write path from the read path: they have very different costs.", "A slow ramp is exactly what autoscaling is good at."],
    breaks: ["Writing each update separately at the peak needs 270 connections on the primary, and twenty API servers handle only 80,000 requests a second."],
    followUps: [
      "Where would you really keep driver locations (an in-memory geo index, Redis GEO, S2 or H3 cells)?",
      "How do you find the nearest drivers efficiently (geohash cells, searching neighbouring cells)?",
      "Do you need to store every location update forever? What would you keep for trip history?",
    ],
    concepts: ["write batching", "read replicas", "autoscaling on ramps", "freshness"],
  },
  {
    id: "login-attack",
    number: 22,
    title: "Login under attack",
    level: "Core",
    tagline: "Password hashing costs 100 ms of CPU, and a botnet starts guessing passwords.",
    brief: [
      "Your login service checks passwords with a deliberately slow hash: 100 ms of CPU per attempt, so stolen hashes are hard to crack. Normally 300 logins a second arrive.",
      "A botnet starts a credential-stuffing attack: ten times the normal traffic for two minutes. Real users must still be able to log in, and you will not pay for servers to serve the attacker.",
    ],
    facts: ["Each login needs 100 ms of CPU (the password hash).", "Database reads take 5 ms.", "Users wait up to 2 s and retry once."],
    scenario: sc(22, { rps: 300, readRatio: 0.9, keys: 10_000_000, zipf: 0.5 }, [{ type: "spike", at: 90, duration: 120, factor: 10, label: "Credential-stuffing attack: 10× logins for two minutes." }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.5 },
      { metric: "p99Ms", op: "<=", value: 800 },
      { metric: "successRps", op: ">=", value: 300 },
      { metric: "costPerMonth", op: "<=", value: 1000 },
    ],
    fixed: { service: { cpuMs: 100 }, database: { readMs: 5, writeMs: 10 }, client: { timeoutMs: 2000, retries: 1, backoffMs: 500, exponential: true, retryOn429: false } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 10, threads: 200 }, "Login service")
      .add("database", "db", {}, "Users DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: design()
      .add("rateLimiter", "rl", { limitRps: 400, burstS: 0.5 }, "Rate limiter")
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 12, threads: 50 }, "Login service")
      .add("database", "db", {}, "Users DB")
      .link("users", "rl")
      .link("rl", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    referenceNotes: [
      "Each server checks 40 passwords a second (4 cores, 100 ms each); twelve handle 480 a second, comfortably above normal traffic.",
      "The rate limiter refuses everything above 400 a second during the attack, so the servers stay healthy.",
      "Extra threads do nothing for CPU-bound work: the cores are already busy.",
    ],
    hints: ["Hashing is pure CPU. Will more threads help?", "Matching the attacker's traffic would need 75 servers."],
    breaks: ["200 threads per server cannot add CPU: each still checks only 40 passwords a second. During the attack, queues fill, everyone times out, and retries add to the flood."],
    followUps: [
      "This limiter refuses real users too. How would you target the attack (per IP, per account, device fingerprints, CAPTCHA after failures)?",
      "How do you detect credential stuffing as opposed to a real traffic spike?",
      "Which hash would you choose (bcrypt, scrypt, Argon2), and how do you pick its cost?",
    ],
    concepts: ["CPU-bound services", "rate limiting", "security vs capacity"],
  },
  {
    id: "product-page",
    number: 23,
    title: "Product page with a slow dependency",
    level: "Advanced",
    tagline: "Recommendations slow to 2 s. Don't let them take the whole page down.",
    brief: [
      "Your product page calls a recommendations service for “customers also bought”. It normally answers in 100 ms. The page still works without it, just less useful.",
      "Then recommendations have a bad deploy and take 2 seconds per call for a minute and a half. Product pages must keep loading.",
    ],
    facts: [
      "5,000 requests a second. App servers need 3 ms of CPU per request.",
      "Product data comes from a database (5 ms reads); recommendations are an external service (100 ms, 0.5% errors).",
      "A connection can be marked optional: if the call fails, the page is served without it.",
    ],
    scenario: sc(23, { rps: 5000, readRatio: 0.95, keys: 1_000_000, zipf: 0.9 }, [{ type: "slowDependency", at: 100, duration: 90, factor: 20, label: "Recommendations' bad deploy: calls take about 2 s." }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "p99Ms", op: "<=", value: 400 },
      { metric: "costPerMonth", op: "<=", value: 1000 },
    ],
    fixed: { service: { cpuMs: 3 }, database: { readMs: 5, writeMs: 10 }, externalApi: { latencyMs: 100, errorPct: 0.5, rateLimitRps: 1_000_000, costPer1k: 0 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 8, threads: 100 }, "Product page")
      .add("cache", "cache", { memoryGB: 4 }, "Product cache")
      .add("database", "db", {}, "Product DB")
      .add("externalApi", "recs", {}, "Recommendations")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .link("app", "recs", "reads")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 8, threads: 100, callTimeoutMs: 150, circuitBreaker: true }, "Product page")
      .add("cache", "cache", { memoryGB: 4 }, "Product cache")
      .add("database", "db", {}, "Product DB")
      .add("externalApi", "recs", {}, "Recommendations")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .link("app", "recs", "reads", false, true)
      .build(),
    referenceNotes: [
      "Recommendations are optional, so their failures no longer fail the page.",
      "A 150 ms timeout stops a slow call from holding a thread for 2 s, and the circuit breaker stops calling recommendations altogether while they are broken, so threads stay free for product data.",
    ],
    hints: ["Does the page really need recommendations?", "Look at the app server's resilience settings and at the connection's settings."],
    breaks: ["Each page waits for recommendations. At 2 s per call, every thread is soon stuck waiting, the queue fills, and pages fail, even though product data is fine."],
    followUps: [
      "What should the page show instead of recommendations (popular items, a cached list, nothing)?",
      "How do you pick a timeout value? What about calling recommendations in parallel with the database?",
      "Bulkheads: how would you stop one slow dependency using all of a server's threads, even without a breaker?",
    ],
    concepts: ["timeouts", "circuit breakers", "graceful degradation", "bulkheads"],
  },
  {
    id: "checkout-failover",
    number: 24,
    title: "Checkout during a database failover",
    level: "Advanced",
    tagline: "The primary fails and failover takes 30 s. Retry wisely so nobody notices.",
    brief: [
      "Your shop handles 3,000 requests a second: 70% browse orders and products, 30% write (add to cart, place order). Halfway through, the database primary fails; promoting a replica takes 30 seconds.",
      "Writes cannot succeed during those 30 seconds. Clients can retry, but retrying too eagerly multiplies load exactly when the system is weakest.",
    ],
    facts: ["App servers need 3 ms of CPU per request.", "Reads take 5 ms, writes 10 ms. Failover takes 30 s if there is a replica.", "You control the clients' retries and backoff."],
    scenario: sc(24, { rps: 3000, readRatio: 0.7, keys: 1_000_000 }, [{ type: "failPrimary", at: 120, duration: 120 }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.2 },
      { metric: "p99Ms", op: "<=", value: 300 },
      { metric: "amplification", op: "<=", value: 1.3 },
      { metric: "costPerMonth", op: "<=", value: 1200 },
    ],
    fixed: { service: { cpuMs: 3 }, database: { readMs: 5, writeMs: 10, failoverS: 30 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 4 }, "Shop API")
      .add("database", "db", {}, "Shop DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: (() => {
      const d = design()
        .add("loadBalancer", "lb", {}, "Load balancer")
        .add("service", "app", { instances: 4 }, "Shop API")
        .add("database", "db", { replicas: 2, readFromReplicas: true }, "Shop DB")
        .link("users", "lb")
        .link("lb", "app")
        .link("app", "db")
        .build();
      d.nodes = d.nodes.map((n) => (n.type === "client" ? { ...n, params: { ...n.params, retries: 6, backoffMs: 1000, exponential: true } } : n));
      return d;
    })(),
    referenceNotes: [
      "Reads go to replicas, so browsing never notices the failure. With two replicas, one remains after the other is promoted.",
      "Clients retry writes with exponential backoff (1, 2, 4, 8, 16, 32 s with jitter): together that covers the 30-second failover, and spreading retries out keeps extra load small.",
    ],
    hints: ["Retries help only if one of them lands after the failover finishes.", "Immediate retries all fail during the failover and multiply traffic."],
    breaks: ["With no replica, the failure takes the database down for two minutes: every read and write fails."],
    followUps: [
      "Is retrying “place order” safe? What makes it safe (idempotency keys)?",
      "Could you queue writes during the failover instead of making clients retry?",
      "Asynchronous replication can lose the last few writes when a primary fails. How much data loss is acceptable, and what would synchronous replication cost?",
    ],
    concepts: ["failover", "exponential backoff", "retry budgets", "read replicas"],
  },
  {
    id: "flash-sale",
    number: 25,
    title: "Flash sale",
    level: "Advanced",
    tagline: "The final boss: 10× traffic for two minutes, one hot product, and slow order writes.",
    brief: [
      "Your shop runs a flash sale on one product. Normally it gets 5,000 requests a second; when the sale starts, ten times that for two minutes. Most traffic views the product page, much of which is the same for everyone; 10% place orders.",
      "Orders are slow to write (30 ms, with stock checks) and the database cannot take 5,000 a second. Buyers will wait a little for confirmation, but pages must stay fast and almost nothing may fail.",
    ],
    facts: [
      "60% of reads are public product pages a CDN may cache (it keeps 90%).",
      "App servers and workers need 3 ms of CPU per request. Reads take 8 ms, order writes 30 ms.",
      "100,000 products, but the sale item gets a quarter of all traffic.",
      "Users time out after 2 s.",
    ],
    scenario: sc(25, { rps: 5000, readRatio: 0.9, cacheableRatio: 0.6, keys: 100_000, zipf: 1.3, writeZipf: 1.3, itemKB: 4, responseKB: 20 }, [{ type: "spike", at: 60, duration: 120, factor: 10, label: "The sale starts: 10× traffic for two minutes." }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.5 },
      { metric: "p99Ms", op: "<=", value: 500 },
      { metric: "jobDelayMaxS", op: "<=", value: 180 },
      { metric: "rateLimitedPct", op: "<=", value: 5 },
      { metric: "costPerMonth", op: "<=", value: 3500 },
    ],
    fixed: { service: { cpuMs: 3 }, worker: { cpuMs: 3 }, database: { readMs: 8, writeMs: 30 }, cdn: { hitRatio: 0.9 }, client: { timeoutMs: 2000 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 10 }, "Shop")
      .add("database", "db", { poolSize: 100 }, "Shop DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: design()
      .add("cdn", "cdn", {}, "CDN")
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 28, threads: 50 }, "Shop")
      .add("cache", "cache", { memoryGB: 2, ttlS: 30 }, "Product cache")
      .add("queue", "q", { maxDepth: 5_000_000 }, "Order queue")
      .add("worker", "w", { instances: 2, threads: 60 }, "Order worker")
      .add("database", "db", { poolSize: 100, replicas: 1, readFromReplicas: true, replayWorkers: 16 }, "Shop DB")
      .link("users", "cdn")
      .link("cdn", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .publish("app", "q", "writes")
      .link("q", "w")
      .link("w", "db")
      .build(),
    referenceNotes: [
      "The CDN takes about half the page views at the edge; the cache takes nearly all the remaining reads, so the database only sees misses.",
      "Orders join a queue and get an immediate “order received”; two workers write them at the pace the database can take (about 3,300 a second), and the backlog clears about a minute after the sale.",
      "The replica replays 16 writes at a time, enough to keep up with the order workers; with the usual 4 it would show old stock levels for minutes.",
      "28 app servers carry the 26,000 requests a second that reach the origin at the peak.",
    ],
    hints: ["Split the traffic: what can the edge answer, what can a cache answer, and what must reach the database?", "Order writes are the hard limit: let them wait in line.", "Check every stage at 10× load, not just the database."],
    breaks: ["At 50,000 requests a second, ten app servers manage 13,000 and the database is swamped by reads and 5,000 slow writes. Almost everything fails, and retries make it worse."],
    followUps: [
      "How do you avoid selling more units than you have when orders are processed later (reserve stock atomically, sell tokens up front)?",
      "Would you pre-scale before the sale? How far ahead, and how would you test it (load tests, game days)?",
      "What would you put in front of the sale page to keep bots out?",
      "How do you tell a buyer whose order is still in the queue what is happening?",
    ],
    concepts: ["layered caching", "queue-based load levelling", "capacity planning", "hot keys"],
  },
];
