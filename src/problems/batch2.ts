import { design, sc } from "./common";
import type { Problem } from "./types";

export const batch2: Problem[] = [
  {
    id: "search",
    number: 6,
    title: "Search",
    level: "Core",
    tagline: "Every query costs 40 ms of index time. Scale reads for a growing audience.",
    brief: [
      "Your site's search runs on an index that answers each query in about 40 ms. Today it gets 8,000 queries a second, and a marketing push will add half again over the next few minutes.",
      "Queries have a long tail: a few are very common, but most are typed once. A cache helps with the common ones; the rest have to reach the index.",
    ],
    facts: [
      "The search index is modelled as a database: queries are reads (40 ms), index updates are writes (20 ms).",
      "App servers need 5 ms of CPU per query.",
      "50 million distinct queries with a long tail (skew 0.7); a cached result is 10 KB.",
    ],
    scenario: sc(6, { rps: 8000, readRatio: 0.98, keys: 50_000_000, zipf: 0.7, itemKB: 10, responseKB: 10 }, [{ type: "ramp", at: 100, duration: 100, factor: 1.5, label: "A marketing push: traffic climbs 50% over 100 s." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 600 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "costPerMonth", op: "<=", value: 3000 },
    ],
    fixed: { service: { cpuMs: 5 }, database: { readMs: 40, writeMs: 20 } },
    starter: design().add("loadBalancer", "lb", {}, "Load balancer").add("service", "app", { instances: 6 }, "Search API").add("database", "db", { poolSize: 100 }, "Search index").link("users", "lb").link("lb", "app").link("app", "db").build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 20, threads: 100 }, "Search API")
      .add("cache", "cache", { nodes: 2, memoryGB: 16, ttlS: 3600 }, "Result cache")
      .add("database", "db", { poolSize: 100, replicas: 4, readFromReplicas: true }, "Search index")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache")
      .link("cache", "db")
      .build(),
    referenceNotes: [
      "The cache answers the popular queries; with a long tail, that is only part of the traffic.",
      "Four replicas with 100 connections each serve 10,000 index queries a second, enough for the cache misses at the peak.",
      "Each API server does about 800 queries a second (4 cores, 5 ms each); twenty leave headroom for 12,000 at the peak.",
    ],
    hints: [
      "Index time per query is fixed: the only ways to serve more are more copies of the index or fewer queries reaching it.",
      "A cache helps less when most queries are unique. Check its hit ratio after a run.",
    ],
    breaks: ["One index with 100 connections serves 2,500 queries a second at 40 ms each: less than a third of the traffic.", "Six API servers manage about 4,800 queries a second."],
    followUps: [
      "Replicas copy the whole index. When does the index stop fitting on one machine, and how do you shard it (by document, by term)?",
      "How fresh must results be? How do new documents get into the index, and how quickly?",
      "How would you add typo tolerance or ranking without making each query slower?",
    ],
    concepts: ["read replicas", "long-tail caching", "horizontal scaling"],
  },
  {
    id: "webhooks",
    number: 7,
    title: "Webhook delivery",
    level: "Core",
    tagline: "Deliver 3,000 events a second to customers' slow, flaky servers.",
    brief: [
      "Your platform notifies customers of events by calling their HTTPS endpoints (webhooks): 3,000 a second. Customers' servers are slow (400 ms) and fail 3% of the time. Every event must eventually be delivered.",
      "Midway through, a large customer's endpoint slows to 4 seconds for a minute. The services producing events must not slow down or fail because of it.",
    ],
    facts: [
      "Producing services wait for your API to accept each event; they give up after 1 s.",
      "Your API needs 2 ms of CPU per event; delivery workers 5 ms per call.",
      "Customer endpoints: 400 ms, 3% errors. They are not rate-limited and cost you nothing to call.",
    ],
    scenario: sc(7, { rps: 3000, readRatio: 0, keys: 100_000 }, [{ type: "slowDependency", at: 120, duration: 60, factor: 10, label: "A large customer's endpoint slows to about 4 s." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 180 },
      { metric: "jobLossPct", op: "<=", value: 0 },
      { metric: "costPerMonth", op: "<=", value: 1500 },
    ],
    fixed: { service: { cpuMs: 2 }, worker: { cpuMs: 5 }, externalApi: { latencyMs: 400, errorPct: 3, rateLimitRps: 1_000_000, costPer1k: 0 }, client: { timeoutMs: 1000 } },
    starter: design().add("loadBalancer", "lb", {}, "Load balancer").add("service", "app", { instances: 3 }, "Events API").add("externalApi", "hooks", {}, "Customer endpoints").link("users", "lb").link("lb", "app").link("app", "hooks").build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 3, threads: 50 }, "Events API")
      .add("queue", "q", { maxDepth: 10_000_000 }, "Delivery queue")
      .add("worker", "deliver", { instances: 10, threads: 400 }, "Delivery worker")
      .add("externalApi", "hooks", {}, "Customer endpoints")
      .link("users", "lb")
      .link("lb", "app")
      .publish("app", "q")
      .link("q", "deliver")
      .link("deliver", "hooks")
      .build(),
    referenceNotes: [
      "The API only writes each event to a queue and answers in a few milliseconds; delivery happens later.",
      "Delivery is waiting, not computing: each call holds a thread for 400 ms (4 s during the slowdown). 400 threads per worker keep many calls in flight; failed deliveries go back in the queue and are retried.",
      "During the slowdown the backlog grows; ten workers have enough spare capacity to clear it within a minute or two.",
    ],
    hints: ["The producers should not wait for the customer's server.", "Delivery workers spend most of their time waiting on the network. What does that mean for threads?"],
    breaks: [
      "Calling the customer inside the request makes every producer wait 400 ms or more, and 3% of events fail outright.",
      "When the endpoint slows to 4 s, each request holds a thread ten times longer, the API's threads run out, and everything times out.",
    ],
    followUps: [
      "One slow customer delays everyone's webhooks here. How would you isolate customers (a queue or concurrency limit per customer)?",
      "Delivery is at least once: a customer may get an event twice. How do they de-duplicate it?",
      "A customer's endpoint is down for a day. How long do you keep retrying, and what happens after (dead-letter queue, alerts)?",
      "How do customers verify that a webhook really came from you (signatures)?",
    ],
    concepts: ["asynchronous delivery", "retries", "I/O-bound concurrency", "at-least-once"],
  },
  {
    id: "notifications",
    number: 8,
    title: "Push notifications",
    level: "Core",
    tagline: "A campaign sends 5× traffic, but the push provider takes only 3,000 a second.",
    brief: [
      "Your notification service sends 1,500 push notifications a second through a provider that accepts at most 3,000 a second and refuses the rest.",
      "Marketing launches a campaign: for one minute, five times the usual notifications are requested. Nothing may be lost, and every notification should go out within five minutes.",
    ],
    facts: ["The provider takes 200 ms per call, fails 1% of calls, and refuses anything above 3,000 a second.", "Your API needs 2 ms of CPU per request; workers 3 ms per notification."],
    scenario: sc(8, { rps: 1500, readRatio: 0, keys: 10_000_000 }, [{ type: "spike", at: 100, duration: 60, factor: 5, label: "The campaign starts: 5× notifications for a minute." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 300 },
      { metric: "jobLossPct", op: "<=", value: 0 },
      { metric: "costPerMonth", op: "<=", value: 800 },
    ],
    fixed: { service: { cpuMs: 2 }, worker: { cpuMs: 3 }, externalApi: { latencyMs: 200, errorPct: 1, rateLimitRps: 3000, costPer1k: 0 } },
    starter: design().add("loadBalancer", "lb", {}, "Load balancer").add("service", "app", { instances: 6, threads: 200 }, "Notification API").add("externalApi", "push", {}, "Push provider").link("users", "lb").link("lb", "app").link("app", "push").build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 5, threads: 50 }, "Notification API")
      .add("queue", "q", { maxDepth: 10_000_000 }, "Send queue")
      .add("worker", "send", { instances: 3, threads: 200 }, "Sender")
      .add("externalApi", "push", {}, "Push provider")
      .link("users", "lb")
      .link("lb", "app")
      .publish("app", "q")
      .link("q", "send")
      .link("send", "push")
      .build(),
    referenceNotes: [
      "The queue absorbs the campaign; senders drain it at just under the provider's limit, so they never get refused.",
      "Three senders with 200 threads each deliver about 2,950 a second (each call waits 200 ms). The backlog from the minute-long campaign clears in about three minutes.",
    ],
    hints: ["You cannot send faster than the provider allows. What happens to the rest?", "More senders than the provider accepts only produce refusals. Size senders to the limit."],
    breaks: ["Calling the provider directly: during the campaign 7,500 a second arrive, the provider refuses 60% of them, and those notifications are lost."],
    followUps: [
      "Some notifications are urgent (a security alert) and some are not (a promotion). How would you keep urgent ones fast during a campaign?",
      "How do you avoid sending the same notification twice after a retry?",
      "A user has notifications turned off, or the app was uninstalled. Where is that checked, and what do you do with invalid device tokens?",
    ],
    concepts: ["queue as a buffer", "respecting rate limits", "backpressure"],
  },
  {
    id: "file-uploads",
    number: 9,
    title: "File uploads",
    level: "Core",
    tagline: "560 uploads a second of 20 MB files. Stop paying servers to wait.",
    brief: [
      "Users upload photos and documents (about 20 MB each): 560 uploads a second, plus 240 metadata requests a second. Today every upload streams through your app servers on its way to object storage.",
      "Each upload takes 1.5 seconds to transfer. Your app servers spend almost all of that time waiting, and you are paying for a big fleet to do it.",
    ],
    facts: [
      "Writes are uploads (1.5 s to object storage); reads are metadata lookups in the database (5 ms).",
      "App servers need 5 ms of CPU per request. Users wait up to 10 s.",
      "Users can upload straight to object storage with a short-lived signed URL.",
    ],
    scenario: sc(9, { rps: 800, readRatio: 0.3, keys: 10_000_000 }),
    targets: [
      { metric: "p99Ms", op: "<=", value: 5000 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "costPerMonth", op: "<=", value: 400 },
    ],
    fixed: { service: { cpuMs: 5 }, objectStorage: { latencyMs: 1500 }, database: { readMs: 5, writeMs: 10 }, client: { timeoutMs: 10000 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 4 }, "Upload API")
      .add("objectStorage", "s3", {}, "Object storage")
      .add("database", "db", {}, "Metadata DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "s3", "writes")
      .link("app", "db", "reads")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 2 }, "Metadata API")
      .add("objectStorage", "s3", {}, "Object storage")
      .add("database", "db", {}, "Metadata DB")
      .link("users", "s3", "writes")
      .link("users", "lb", "reads")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    referenceNotes: [
      "Uploads go straight from users to object storage with signed URLs; your servers never touch the bytes.",
      "Two small servers handle the metadata requests. Object storage scales by itself.",
    ],
    hints: ["Your app servers add nothing to the bytes of an upload: they just pass them along.", "A connection from Users can carry only reads or only writes."],
    breaks: [
      "Each upload holds a server thread for 1.5 s. 560 uploads a second need about 840 threads busy at once, about 17 servers, before anything else.",
      "With four servers, threads run out, queues fill, and uploads fail.",
    ],
    followUps: [
      "How does the app learn that an upload finished (object-storage events, a confirm call)?",
      "How do you resume a 2 GB upload after the connection drops (multipart uploads)?",
      "How do you scan uploads for malware or make thumbnails without slowing the upload down?",
      "What stops someone uploading huge files with a signed URL (size limits in the signature, expiry)?",
    ],
    concepts: ["signed URLs", "offloading", "object storage"],
  },
  {
    id: "leaderboard",
    number: 10,
    title: "Game leaderboard",
    level: "Core",
    tagline: "28,000 score updates a second during a tournament. One database can't take them.",
    brief: [
      "Your game's leaderboard takes score updates from 10 million players and shows the top of the board. 70% of requests are score updates; 30% read the board, which everyone looks at.",
      "During the tournament final, traffic rises by 30% for a minute. A single database primary can only write so fast.",
    ],
    facts: ["Score writes take 5 ms; board reads 10 ms.", "App servers need 1 ms of CPU per request.", "Score updates are spread evenly over players; board reads are concentrated on the top of the board."],
    scenario: sc(10, { rps: 40000, readRatio: 0.3, keys: 10_000_000, zipf: 1.2, itemKB: 1 }, [{ type: "spike", at: 150, duration: 60, factor: 1.3, label: "Tournament final: 1.3× traffic for a minute." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "costPerMonth", op: "<=", value: 2200 },
    ],
    fixed: { service: { cpuMs: 1 }, worker: { cpuMs: 0.5 }, database: { readMs: 10, writeMs: 5 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 16 }, "Score API")
      .add("cache", "cache", { memoryGB: 4 }, "Board cache")
      .add("database", "db", { poolSize: 100 }, "Scores DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .link("app", "db", "writes")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 18, threads: 50 }, "Score API")
      .add("cache", "cache", { memoryGB: 4, ttlS: 60 }, "Board cache")
      .add("database", "db", { shards: 5, poolSize: 50 }, "Scores DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .link("app", "db", "writes")
      .build(),
    referenceNotes: [
      "Five shards split players' scores five ways: each primary takes about 7,300 writes a second at the peak, under its 10,000 limit.",
      "Board reads are nearly all cache hits, because everyone reads the same few entries.",
    ],
    hints: ["Reads and writes have different fixes.", "Writes spread evenly over players can be split across several primaries."],
    breaks: ["One primary with 100 connections takes 20,000 writes a second at 5 ms each; 28,000 arrive, and 36,400 at the peak."],
    followUps: [
      "Sharded by player, how do you compute the global top 100 (merge per-shard top lists, a sorted set in Redis)?",
      "How do you show a player their own rank among 10 million?",
      "Would batching score updates through a queue be cheaper here? When does it become cheaper than sharding?",
      "Someone submits impossible scores. Where do you validate them?",
    ],
    concepts: ["sharding", "write scaling", "hot reads"],
  },
  {
    id: "payments",
    number: 11,
    title: "Payments",
    level: "Advanced",
    tagline: "The payment provider slows down mid-checkout. Don't fail or hammer it.",
    brief: [
      "Checkout calls a payment provider that normally answers in 300 ms and fails 2% of calls; payment requests carry an idempotency key, so retrying one is safe. 80% of requests are payments; 20% check an order's status.",
      "Then the provider has an incident: for a minute it takes 1.5 s per call. You must keep failures rare, without multiplying traffic to a provider that is already struggling.",
    ],
    facts: [
      "The checkout page waits up to 3 s per attempt.",
      "App servers need 4 ms of CPU per request. Order reads take 5 ms; writes 10 ms.",
      "The provider allows 1,500 calls a second.",
    ],
    scenario: sc(11, { rps: 600, readRatio: 0.2, keys: 1_000_000 }, [{ type: "slowDependency", at: 120, duration: 60, factor: 5, label: "The payment provider has an incident: calls take about 1.5 s." }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 0.2 },
      { metric: "amplification", op: "<=", value: 1.2 },
      { metric: "p50Ms", op: "<=", value: 500 },
      { metric: "costPerMonth", op: "<=", value: 700 },
    ],
    fixed: { service: { cpuMs: 4 }, database: { readMs: 5, writeMs: 10 }, externalApi: { latencyMs: 300, errorPct: 2, rateLimitRps: 1500, costPer1k: 0 }, client: { timeoutMs: 3000 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 3 }, "Checkout API")
      .add("database", "db", {}, "Orders DB")
      .add("externalApi", "psp", {}, "Payment provider")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .link("app", "psp", "writes")
      .build(),
    reference: (() => {
      const d = design()
        .add("loadBalancer", "lb", {}, "Load balancer")
        .add("service", "app", { instances: 4, threads: 400 }, "Checkout API")
        .add("database", "db", {}, "Orders DB")
        .add("externalApi", "psp", {}, "Payment provider")
        .link("users", "lb")
        .link("lb", "app")
        .link("app", "db")
        .link("app", "psp", "writes")
        .build();
      d.nodes = d.nodes.map((n) => (n.type === "client" ? { ...n, params: { ...n.params, retries: 2, backoffMs: 300, exponential: true } } : n));
      return d;
    })(),
    referenceNotes: [
      "Each payment holds a thread while it waits for the provider: 300 ms normally, 1.5 s during the incident. 400 threads per server keep enough payments in flight; the CPU is barely used.",
      "Two retries with exponential backoff turn the provider's 2% failures into almost none, and add only a few percent of extra calls.",
    ],
    hints: [
      "During the incident each payment waits five times longer. What runs out first on your servers?",
      "Retries hide random failures, but too many, too fast, pile onto a struggling provider.",
    ],
    breaks: [
      "Three servers with 50 threads each can keep 150 payments in flight. During the incident that is only 100 payments a second; the rest queue, time out, and are retried, multiplying the load.",
    ],
    followUps: [
      "What exactly makes a payment retry safe (idempotency keys), and where are they stored?",
      "The provider times out but may have charged the card. How do you find out (status query, webhooks, reconciliation)?",
      "Should checkout wait for the payment at all, or accept the order and confirm by email later?",
      "How would you fail over to a second payment provider?",
    ],
    concepts: ["idempotency", "retries with backoff", "thread pools for I/O"],
  },
  {
    id: "job-scheduler",
    number: 12,
    title: "Job scheduler",
    level: "Core",
    tagline: "Everyone schedules jobs at the top of the minute. Don't size for the spike.",
    brief: [
      "Your service runs customers' scheduled jobs. Most of the time 400 jobs a second are submitted, but customers love round times: at the start of every minute, fifteen times as many arrive for three seconds.",
      "Each job takes 100 ms of CPU. Jobs may start a little late, but none may take longer than a minute to finish, and submitting must stay fast.",
    ],
    facts: ["Workers need 100 ms of CPU per job and write the result to the database (10 ms).", "The submission API needs 2 ms of CPU per request."],
    scenario: sc(
      12,
      { rps: 400, readRatio: 0, keys: 100_000 },
      [60, 120, 180, 240].map((at) => ({ type: "spike" as const, at, duration: 3, factor: 15, label: "Top of the minute: 15× submissions for 3 s." })),
    ),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobDelayMaxS", op: "<=", value: 60 },
      { metric: "costPerMonth", op: "<=", value: 1800 },
    ],
    fixed: { service: { cpuMs: 2 }, worker: { cpuMs: 100 }, database: { readMs: 5, writeMs: 10 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 2 }, "Submit API")
      .add("queue", "q", {}, "Job queue")
      .add("worker", "w", { instances: 8, threads: 8 }, "Job worker")
      .add("database", "db", {}, "Results DB")
      .link("users", "lb")
      .link("lb", "app")
      .publish("app", "q")
      .link("q", "w")
      .link("w", "db")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 4 }, "Submit API")
      .add("queue", "q", {}, "Job queue")
      .add("worker", "w", { instances: 21, threads: 8 }, "Job worker")
      .add("database", "db", {}, "Results DB")
      .link("users", "lb")
      .link("lb", "app")
      .publish("app", "q")
      .link("q", "w")
      .link("w", "db")
      .build(),
    referenceNotes: [
      "Averaged over a minute, about 680 jobs a second arrive. 21 workers do 840 a second (4 cores ÷ 100 ms each), enough to clear each burst well before the next one.",
      "Sizing for the burst itself (6,000 jobs a second) would need 150 workers sitting idle 95% of the time.",
      "Four submission servers absorb the 6,000-a-second burst of submissions without refusing any.",
    ],
    hints: ["Work out the average rate over a minute, not the peak.", "The submission API sees the burst too: it must accept it, even if workers take a while."],
    breaks: ["Eight workers finish 320 jobs a second, less than the 400 that arrive even between bursts. The backlog grows forever."],
    followUps: [
      "How does the scheduler itself fire millions of jobs at exactly the right minute (a timer wheel, a database index on next run time)?",
      "How do you make sure a job runs once, even if a worker dies halfway (leases, idempotent jobs)?",
      "Could you ask customers to spread their jobs (jitter), and how would you encourage it?",
    ],
    concepts: ["average vs peak capacity", "queue smoothing", "worker pools"],
  },
  {
    id: "analytics-ingestion",
    number: 13,
    title: "Analytics ingestion",
    level: "Advanced",
    tagline: "60,000 events a second, and half your machines disappear in a zone outage.",
    brief: [
      "Your analytics product receives 60,000 events a second from customers' apps. Events must be accepted quickly and stored without loss; dashboards can be a minute behind.",
      "At some point an availability zone fails and half of your app servers and workers die. Replacements arrive a minute later. Customers' SDKs retry failed sends.",
    ],
    facts: [
      "App servers and workers need 0.5 ms of CPU per event.",
      "A database write takes 10 ms whether it stores one event or a batch.",
      "Users retry up to twice with backoff.",
    ],
    scenario: sc(13, { rps: 60000, readRatio: 0, keys: 10_000_000 }, [{ type: "killInstances", at: 150, duration: 60, fraction: 0.5, label: "An availability zone fails: half the servers and workers die." }]),
    targets: [
      { metric: "p99Ms", op: "<=", value: 100 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "jobLossPct", op: "<=", value: 0 },
      { metric: "jobDelayMaxS", op: "<=", value: 60 },
      { metric: "costPerMonth", op: "<=", value: 3000 },
    ],
    fixed: { service: { cpuMs: 0.5 }, worker: { cpuMs: 0.5 }, database: { readMs: 5, writeMs: 10 }, client: { retries: 2, backoffMs: 200, exponential: true, timeoutMs: 1000 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 8 }, "Ingest API")
      .add("database", "db", { poolSize: 100 }, "Events DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", { healthCheckS: 2 }, "Load balancer")
      .add("service", "app", { instances: 16, threads: 50 }, "Ingest API")
      .add("queue", "q", { maxDepth: 20_000_000 }, "Event stream")
      .add("worker", "w", { instances: 16, threads: 50, batchSize: 500 }, "Batch writer")
      .add("database", "db", { poolSize: 50 }, "Events DB")
      .link("users", "lb")
      .link("lb", "app")
      .publish("app", "q")
      .link("q", "w")
      .link("w", "db")
      .build(),
    referenceNotes: [
      "Writers combine 500 events into one database write, so 60,000 events a second become about 120 writes.",
      "Sixteen API servers and sixteen writers each run below 50% busy, so losing half still leaves enough capacity (N+1 thinking for zones).",
      "A short health-check interval plus the SDK's retries means only a handful of events fail while the load balancer notices the dead servers.",
    ],
    hints: ["A database write costs the same for one event or many.", "If half the fleet can vanish, how busy can each machine be beforehand?", "Look at the load balancer's settings."],
    breaks: ["Writing each event separately needs 600 database connections busy at once: far more than one database has."],
    followUps: [
      "How do you guarantee no event is lost between your API accepting it and the queue storing it?",
      "Batching adds delay. How do you choose batch size and maximum wait?",
      "How would you store and query a year of events (columnar storage, partitions by day)?",
      "How do you stop one huge customer from crowding out the others?",
    ],
    concepts: ["batching", "zone failure", "headroom", "health checks"],
  },
  {
    id: "media-cdn",
    number: 14,
    title: "Image hosting",
    level: "Core",
    tagline: "40,000 image views a second. Serve them close to users, not from your servers.",
    brief: [
      "Your site serves user images: 40,000 views a second and a trickle of uploads. Images never change once uploaded, so they can be cached anywhere.",
      "Users notice slow images. Most should load in a couple of dozen milliseconds, which is less than one round trip to your data centre.",
    ],
    facts: [
      "Users are 40 ms away from your data centre; a CDN edge is 10 ms away and keeps 95% of popular images.",
      "Object storage answers in 60 ms. App servers need 4 ms of CPU per request.",
      "1 million images, popularity skewed (1.0).",
    ],
    scenario: sc(14, { rps: 40000, readRatio: 0.995, cacheableRatio: 1, keys: 1_000_000, zipf: 1, itemKB: 100, responseKB: 100 }),
    targets: [
      { metric: "p50Ms", op: "<=", value: 25 },
      { metric: "p99Ms", op: "<=", value: 300 },
      { metric: "errorRatePct", op: "<=", value: 0.1 },
      { metric: "costPerMonth", op: "<=", value: 1500 },
    ],
    fixed: { service: { cpuMs: 4 }, cdn: { hitRatio: 0.95 }, objectStorage: { latencyMs: 60 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 10 }, "Image server")
      .add("objectStorage", "s3", {}, "Object storage")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "s3")
      .build(),
    reference: design()
      .add("cdn", "cdn", {}, "CDN")
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 2 }, "Upload API")
      .add("objectStorage", "s3", {}, "Object storage")
      .link("users", "cdn")
      .link("cdn", "s3", "reads")
      .link("cdn", "lb", "writes")
      .link("lb", "app")
      .link("app", "s3")
      .build(),
    referenceNotes: [
      "The CDN answers 95% of views from an edge 10 ms away; misses go straight to object storage, which can serve files itself.",
      "App servers only handle uploads, so two are plenty.",
    ],
    hints: ["Can anything answer faster than one round trip to your data centre?", "Do images need your code to run at all on the way out?"],
    breaks: ["Every view crosses the 40 ms round trip, so the median can never get under 40 ms.", "Ten servers do 10,000 requests a second (4 ms each); 40,000 arrive."],
    followUps: [
      "An image is deleted for legal reasons. How do you purge it from every CDN edge?",
      "How do you serve different sizes and formats (resize on upload, or on the fly at the edge)?",
      "How do you stop other sites embedding your images and running up your bill (signed URLs, referrer checks)?",
    ],
    concepts: ["CDN", "edge caching", "static content offload"],
  },
  {
    id: "ticket-booking",
    number: 15,
    title: "Concert ticket sale",
    level: "Advanced",
    tagline: "The sale opens: 20× traffic, all on the same seats. Don't let the database melt.",
    brief: [
      "A big concert goes on sale. Normally your booking site sees 500 requests a second; when the sale opens, it gets twenty times that for 90 seconds, and most requests try to reserve seats in the same few sections.",
      "Reserving a seat locks rows in the database for 20 ms, and the hottest section is a single shard no matter how you split the data. Fans will accept waiting in line; they will not accept errors.",
    ],
    facts: [
      "60% of requests try to reserve; 40% browse seat maps.",
      "App servers need 3 ms of CPU per request; workers 2 ms. Reservations take 20 ms on the database; reads 5 ms.",
      "1,000 sections; the most popular one gets about a quarter of all reservations.",
    ],
    scenario: sc(15, { rps: 500, readRatio: 0.4, keys: 1000, zipf: 1.2, writeZipf: 1.2, itemKB: 2 }, [{ type: "spike", at: 60, duration: 90, factor: 20, label: "The sale opens: 20× traffic for 90 s." }]),
    targets: [
      { metric: "errorRatePct", op: "<=", value: 1 },
      { metric: "p99Ms", op: "<=", value: 1000 },
      { metric: "rateLimitedPct", op: "<=", value: 5 },
      { metric: "jobDelayMaxS", op: "<=", value: 180 },
      { metric: "costPerMonth", op: "<=", value: 1200 },
    ],
    fixed: { service: { cpuMs: 3 }, worker: { cpuMs: 2 }, database: { readMs: 5, writeMs: 20 } },
    starter: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 8 }, "Booking API")
      .add("database", "db", { poolSize: 100 }, "Inventory DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "db")
      .build(),
    reference: design()
      .add("loadBalancer", "lb", {}, "Load balancer")
      .add("service", "app", { instances: 9, threads: 50 }, "Booking API")
      .add("cache", "cache", { memoryGB: 1, ttlS: 5 }, "Seat map cache")
      .add("queue", "q", { maxDepth: 5_000_000 }, "Reservation line")
      .add("worker", "w", { instances: 2, threads: 50 }, "Reserver")
      .add("database", "db", { poolSize: 100 }, "Inventory DB")
      .link("users", "lb")
      .link("lb", "app")
      .link("app", "cache", "reads")
      .link("cache", "db")
      .publish("app", "q", "writes")
      .link("q", "w")
      .link("w", "db")
      .build(),
    referenceNotes: [
      "Reservation requests join a line (the queue) and get an immediate answer: “you're in line”. Two reservers work through it at a pace the database can take.",
      "Seat maps come from a cache with a short TTL, so browsing never touches the locked rows.",
      "Nine API servers handle the 10,000 requests a second at the peak.",
    ],
    hints: ["The database's write rate is the hard limit. Everything else is about waiting politely.", "A rate limiter turns people away; a queue makes them wait. Which do fans prefer?"],
    breaks: ["6,000 reservations a second at 20 ms each need 120 connections; the database has 100, and the hottest section is far beyond its share. Requests queue, time out, and the retries make it worse."],
    followUps: [
      "Reserving is not buying: how do you hold seats for ten minutes while someone pays, and release them if they don't?",
      "How do you stop two people getting the same seat (row locks, conditional updates, optimistic concurrency)?",
      "Bots buy tickets to resell. How would you keep the line fair?",
      "How do you tell each person in line roughly how long they will wait?",
    ],
    concepts: ["waiting room", "hot rows", "queue-based load levelling"],
  },
];
