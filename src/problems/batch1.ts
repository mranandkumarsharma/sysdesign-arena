import { design, sc } from "./common";
import type { Problem } from "./types";

export const batch1: Problem[] = [
  {
    id: "url-shortener",
    number: 1,
    title: "URL shortener",
    level: "Warm-up",
    tagline: "12,000 redirects a second, growing by half. Keep it fast and cheap.",
    brief: [
      "You run a link shortener. People click short links far more often than they create them: 95% of requests are redirects that look up a short code, 5% create a new link.",
      "A campaign is about to go viral: traffic will grow by half over a couple of minutes and stay there. The single app server and database you have today will not keep up.",
    ],
    facts: ["Each request needs 2 ms of app-server CPU.", "A database read takes 4 ms; a write takes 8 ms.", "10 million short codes; popular links get most clicks.", "Each cached entry is about 0.5 KB."],
    scenario: sc(1, { rps: 12000, readRatio: 0.95, keys: 10_000_000, zipf: 1, itemKB: 0.5, responseKB: 0.5 }, [{ type: "ramp", at: 100, duration: 100, factor: 1.5, label: "The campaign goes viral: traffic climbs 50% over 100 s." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "costPerMonth", op: "<=", value: 1200 },
    ],
    fixed: { service: { cpuMs: 2 }, database: { readMs: 4, writeMs: 8 } },
    starter: design().add("service", "app", { instances: 2 }, "App server").add("database", "db", {}, "Database").link("users", "app").link("app", "db").build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 13, threads: 50 }, "App server")
      .add("cache", "cache", { nodes: 1, memoryGB: 4, ttlS: 3600 }, "Redis")
      .add("database", "db", { poolSize: 50 }, "Database")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build(),
    referenceNotes: [
      "Each app server can do about 2,000 requests a second (4 cores, 2 ms each), so 13 servers handle the 18,000-a-second peak at about 70% busy.",
      "A 4 GB cache holds most of the 10 million codes; nearly every redirect is answered from memory, so the database sees only misses and new links.",
    ],
    hints: [
      "Work out how many requests one app server can do: cores ÷ CPU time per request.",
      "Redirects are reads of the same popular codes again and again. What keeps them away from the database?",
      "The cost limit rules out a much bigger database: cache instead.",
    ],
    breaks: [
      "Two app servers manage about 4,000 requests a second; 12,000 arrive. Their queues fill within seconds and most requests are refused.",
      "Even with enough app servers, one database with 50 connections tops out near 12,500 reads a second at 4 ms each, and the peak needs more.",
    ],
    followUps: [
      "How do you generate short codes so two servers never hand out the same one?",
      "301 or 302 redirect: which one, and what does it do to your analytics and your cache?",
      "How would you count clicks per link without slowing redirects down?",
      "A link is deleted for abuse. How long can it keep working because of caching, and is that acceptable?",
    ],
    concepts: ["capacity planning", "read-through cache", "load balancing"],
  },
  {
    id: "public-api-rate-limit",
    number: 2,
    title: "Public API under a scraper",
    level: "Warm-up",
    tagline: "A scraper sends six times your normal traffic. Stay up without paying for it.",
    brief: [
      "You run a public API that normally handles 2,000 requests a second. Today, one scraper starts sending 10,000 requests a second on top of that for a minute.",
      "Buying enough servers for the scraper would cost more than the API earns. You need to refuse the excess quickly so real users keep getting answers.",
    ],
    facts: [
      "Each request needs 8 ms of app-server CPU (JSON rendering and auth).",
      "Database reads take 5 ms, writes 10 ms.",
      "Users retry once after 500 ms; they do not retry a 429 (rate-limited) answer.",
    ],
    scenario: sc(2, { rps: 2000, readRatio: 0.8, keys: 1_000_000, zipf: 0.8 }, [{ type: "spike", at: 100, duration: 60, factor: 6, label: "A scraper starts: traffic jumps to 6× for a minute." }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "p99Ms", op: "<=", value: 250 },
      { metric: "successRps", op: ">=", value: 2000 },
      { metric: "costPerMonth", op: "<=", value: 750 },
    ],
    fixed: { service: { cpuMs: 8 }, database: { readMs: 5, writeMs: 10 }, client: { retries: 1, backoffMs: 500, exponential: true, retryOn429: false, timeoutMs: 1000 } },
    starter: design().add("service", "app", { instances: 4 }, "API server").add("database", "db", {}, "Database").link("users", "app").link("app", "db").build(),
    reference: design()
      .add("rateLimiter", "rl", { limitRps: 3000, burstS: 1 }, "Rate limiter")
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 8, threads: 50 }, "API server")
      .add("database", "db", { poolSize: 50 }, "Database")
      .link("users", "rl")
      .link("rl", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    referenceNotes: [
      "Eight API servers handle 4,000 requests a second; a limit of 3,000 leaves headroom above normal traffic.",
      "During the scrape the limiter refuses the excess in microseconds with a 429, which costs almost nothing, so the servers behind it stay at normal load.",
    ],
    hints: ["Refusing a request early is much cheaper than failing it late.", "Set the limit above normal traffic but below what your servers can handle."],
    breaks: [
      "Four servers handle 2,000 requests a second at 100% busy; any extra queues up. When the scraper arrives, queues fill, requests time out, and the retries add even more load.",
      "Autoscaling cannot save you: new servers take a minute to start, by which time the scrape is over, and you pay for them.",
    ],
    followUps: [
      "This limiter is global, so real users were refused during the scrape too. How would you limit per API key or per IP instead?",
      "Token bucket, leaky bucket, fixed window or sliding window: what are the trade-offs?",
      "You run 20 API servers. Where does the rate-limit counter live, and what happens if that store is slow?",
      "What should the 429 response tell clients so they back off properly?",
    ],
    concepts: ["rate limiting", "load shedding", "token bucket"],
  },
  {
    id: "catalogue-cache-flush",
    number: 3,
    title: "Product catalogue: survive a cache flush",
    level: "Core",
    tagline: "A bad deploy empties the cache at peak. Don't let the database go down with it.",
    brief: [
      "Your shop's product pages are read 25,000 times a second; prices and stock change rarely. A cache in front of the database answers most reads, and the database could never handle them all alone: product queries join several tables and take 12 ms.",
      "Halfway through the busiest hour a bad deploy restarts the cache cluster, and it comes back empty. Every read goes to the database until the cache warms up again. This is called a cache stampede.",
    ],
    facts: ["App servers need 3 ms of CPU per request.", "Product reads take 12 ms on the database; writes 15 ms.", "5 million products; each cached entry is 4 KB.", "Users time out after 1 s and retry twice."],
    scenario: sc(3, { rps: 25000, readRatio: 0.98, keys: 5_000_000, zipf: 0.9, itemKB: 4, responseKB: 8 }, [{ type: "flushCache", at: 150, label: "A bad deploy restarts the cache cluster: it comes back empty." }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "p99Ms", op: "<=", value: 500 },
      { metric: "costPerMonth", op: "<=", value: 3000 },
    ],
    fixed: { service: { cpuMs: 3 }, database: { readMs: 12, writeMs: 15 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 25 }, "App server")
      .add("cache", "cache", { nodes: 2, memoryGB: 8, ttlS: 600 }, "Redis")
      .add("database", "db", { poolSize: 100 }, "Database")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 25, threads: 100 }, "App server")
      .add("cache", "cache", { nodes: 2, memoryGB: 8, ttlS: 600 }, "Redis")
      .add("database", "db", { poolSize: 100, replicas: 3, readFromReplicas: true }, "Database")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build(),
    referenceNotes: [
      "Three read replicas with 100 connections each can serve 25,000 reads a second at 12 ms: enough to carry the full read load while the cache refills.",
      "The cache still does the everyday work; the replicas are insurance for the minutes it is cold.",
    ],
    hints: [
      "Look at the database's capacity with and without the cache. What happens in the first seconds after the flush?",
      "Reads can be spread across copies of the database.",
      "Retries during a stampede make it worse: think about the client's timeout and retry settings too.",
    ],
    breaks: [
      "Before the flush everything looks fine. After it, all 24,500 reads a second hit one database that can do about 8,000. Requests pile up, time out, and retries double the load.",
      "The cache refills from database results, so a database that is drowning also slows the cache's recovery.",
    ],
    followUps: [
      "Replicas are expensive insurance. What else limits a stampede: request coalescing, staggered TTLs, serving stale data, warming the cache before switching traffic?",
      "How stale can a product price be? How do you invalidate the cache when a price changes?",
      "Two app servers miss on the same hot key at once. How do you stop both querying the database?",
    ],
    concepts: ["cache stampede", "read replicas", "cache warming"],
  },
  {
    id: "news-feed",
    number: 4,
    title: "News feed",
    level: "Core",
    tagline: "30,000 feed reads a second, slow fan-out writes. Keep posting from slowing reading.",
    brief: [
      "Your social app serves feeds: 97% of requests read a timeline, 3% publish a post. Publishing is expensive because the post is copied into every follower's timeline (fan-out on write); each publish holds a database connection for 120 ms.",
      "Breaking news is coming: for a minute everyone refreshes and posts at once, half again as much traffic. Feeds must stay fast, and new posts should reach timelines within half a minute.",
    ],
    facts: [
      "App servers need 1.5 ms of CPU per request; workers 20 ms per post.",
      "Timeline reads take 8 ms on the database; a fan-out write takes 120 ms.",
      "2 million active timelines, 8 KB each; celebrity timelines are read far more than others.",
    ],
    scenario: sc(4, { rps: 30000, readRatio: 0.97, keys: 2_000_000, zipf: 1.1, itemKB: 8, responseKB: 8 }, [{ type: "spike", at: 120, duration: 60, factor: 1.5, label: "Breaking news: 1.5× traffic for a minute." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 150 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 30 },
      { metric: "costPerMonth", op: "<=", value: 4000 },
    ],
    fixed: { service: { cpuMs: 1.5 }, worker: { cpuMs: 20 }, database: { readMs: 8, writeMs: 120 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 20 }, "Feed service")
      .add("cache", "cache", { nodes: 2, memoryGB: 8 }, "Timeline cache")
      .add("database", "db", { poolSize: 100 }, "Database")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .link("app", "db", "writes")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 26, threads: 50 }, "Feed service")
      .add("cache", "cache", { nodes: 2, memoryGB: 8, ttlS: 600 }, "Timeline cache")
      .add("database", "db", { poolSize: 200, replicas: 1, replayWorkers: 24 }, "Database")
      .add("queue", "q", {}, "Post queue")
      .add("worker", "fanout", { instances: 8, threads: 32 }, "Fan-out worker")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .publish("app", "q", "writes")
      .link("q", "fanout")
      .link("fanout", "db")
      .build(),
    referenceNotes: [
      "Posting returns as soon as the post is safely in the queue (a few ms), so slow fan-out never shows up in latency.",
      "Each worker can fan out about 200 posts a second (4 cores, 20 ms of CPU each, while waiting 120 ms on the database), so eight workers cover the 1,350 a second at the peak.",
      "The primary gets 200 connections: fan-out writes need up to about 160.",
      "Timeline reads come from the cache; a replica takes the cache misses away from the primary, which is busy with fan-out writes.",
      "The replica replays 24 writes at a time. With the usual 4 it would fall further behind every second, because each fan-out is a big write.",
    ],
    hints: [
      "Does the person posting need to wait while the post is copied to a million timelines?",
      "Workers need enough capacity for the peak, or the backlog grows and posts arrive late.",
      "Fan-out writes and timeline reads compete for the same database connections.",
    ],
    breaks: [
      "Every publish holds a request open for 120 ms of database work, and longer when the database is busy. Only 3% of requests are publishes, but that is enough to put p99 latency over 150 ms.",
      "At the peak, fan-out writes need about 160 database connections, more than the database has, so writes queue and fail.",
    ],
    followUps: [
      "A celebrity with 50 million followers posts. Fan-out on write would take minutes. What do you do instead (fan-out on read for celebrities, a hybrid)?",
      "How do you rank a timeline rather than sort it by time, and where does that work happen?",
      "A post is deleted. How do you remove it from millions of timelines and caches?",
      "How would you make reading a timeline work while the database is down?",
    ],
    concepts: ["fan-out on write", "message queue", "asynchronous processing", "hot keys"],
  },
  {
    id: "chat",
    number: 5,
    title: "Chat messages",
    level: "Core",
    tagline: "7,500 messages a second, and the database primary is about to fail.",
    brief: [
      "Your chat app sends 7,500 messages a second and loads message history just as often. Some rooms are very busy. A message must never be lost once the app shows it as sent.",
      "At some point the database primary will fail. Promoting a replica takes 20 seconds, and nothing can be written to the database during that time. Users must not notice.",
    ],
    facts: [
      "App servers and workers need 2 ms of CPU per message.",
      "Reads take 5 ms; writes 10 ms. Failover takes 20 s when there is a replica.",
      "1 million rooms; busy rooms get a large share of messages.",
    ],
    scenario: sc(5, { rps: 15000, readRatio: 0.5, keys: 1_000_000, zipf: 1, writeZipf: 0.9, itemKB: 2 }, [{ type: "failPrimary", at: 150, duration: 120 }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "p99Ms", op: "<=", value: 150 },
      { metric: "jobDelayMaxS", op: "<=", value: 45 },
      { metric: "jobLossPct", op: "<=", value: 0 },
      { metric: "costPerMonth", op: "<=", value: 3000 },
    ],
    fixed: { service: { cpuMs: 2 }, worker: { cpuMs: 2 }, database: { readMs: 5, writeMs: 10, failoverS: 20 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 10 }, "Chat service")
      .add("database", "db", { poolSize: 100 }, "Message store")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 12, threads: 50 }, "Chat service")
      .add("database", "db", { poolSize: 200, replicas: 2, readFromReplicas: true, replayWorkers: 16 }, "Message store")
      .add("queue", "q", { maxDepth: 5_000_000 }, "Message log")
      .add("worker", "writer", { instances: 8, threads: 50 }, "Writer")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db", "reads")
      .publish("app", "q", "writes")
      .link("q", "writer")
      .link("writer", "db")
      .build(),
    referenceNotes: [
      "A message counts as sent once it is in a durable log (the queue). Writers copy it to the database; if the database is failing over, they retry later.",
      "History reads go to replicas, so they keep working while the primary is down. With two replicas, one is left to serve reads after the other is promoted.",
      "Writers (about 16,000 a second) and a 200-connection primary have enough spare capacity to clear the 20-second backlog quickly once writes work again.",
      "Replicas replay 16 writes at a time, so history is a few milliseconds old. With the usual 4 they could not keep up with 7,500 messages a second.",
    ],
    hints: [
      "Where could a message wait safely for 20 seconds while the database is unavailable?",
      "Reads need a second copy of the data to keep working during the failover.",
      "After the failover the backlog has to drain: size the writers for it.",
    ],
    breaks: [
      "With one database and no replica, the failure takes everything down until the primary is repaired: both sending and history fail.",
      "With a replica but synchronous writes, every message sent during the 20-second failover fails, which is far above 0.1% of the run.",
    ],
    followUps: [
      "How do you deliver messages to users who are online right now (WebSockets, a presence service)?",
      "Messages in a room must appear in order. Where is that order decided, and what happens with two writers?",
      "How would you shard messages: by room, by user, by time? What does each do to a very busy room?",
      "How do you know the message log itself will not lose data (replication, acknowledgements)?",
    ],
    concepts: ["failover", "durable queue", "read replicas", "write-ahead log"],
  },
];
