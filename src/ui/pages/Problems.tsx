import { href } from "../../app/router";
import { progress } from "../../app/storage";
import { PROBLEMS, type Problem } from "../../problems";
import type { Level } from "../../problems/types";

export function Stars({ n }: { n: number }) {
  return (
    <span className="stars" aria-label={`${n} of 3 stars`}>
      {[1, 2, 3].map((i) => (
        <span key={i} className={i <= n ? "" : "off"}>
          ★
        </span>
      ))}
    </span>
  );
}

export function ProblemCard({ p }: { p: Problem }) {
  const pr = progress.get(p.id);
  return (
    <a className="card problem-card" href={href("p", p.id)}>
      <div className="top">
        <span className="n">{String(p.number).padStart(2, "0")}</span>
        <span className={`tag level-${p.level}`}>{p.level}</span>
        {pr.solved ? (
          <span className="solved-badge">
            <Stars n={pr.stars} /> Solved
          </span>
        ) : pr.runs > 0 ? (
          <span className="solved-badge" style={{ color: "var(--ink-3)" }}>
            Tried {pr.runs}×
          </span>
        ) : null}
      </div>
      <h3>{p.title}</h3>
      <p>{p.tagline}</p>
      <div className="tags">
        {p.concepts.map((c) => (
          <span key={c} className="tag">
            {c}
          </span>
        ))}
      </div>
    </a>
  );
}

const LEVELS: { level: Level; text: string }[] = [
  { level: "Warm-up", text: "Capacity, caching and rate limiting: the basics every design needs." },
  { level: "Core", text: "The classic interview questions: queues, replicas, sharding, CDNs, autoscaling." },
  { level: "Advanced", text: "Failures, hot keys, retries and trade-offs that interact. Several fixes at once." },
];

export function Problems() {
  const all = progress.all();
  const solved = PROBLEMS.filter((p) => all[p.id]?.solved).length;
  const stars = PROBLEMS.reduce((t, p) => t + (all[p.id]?.stars ?? 0), 0);
  return (
    <div className="page">
      <h1>Problems</h1>
      <p className="muted" style={{ maxWidth: 680 }}>
        Each problem describes a system, the traffic it gets and what goes wrong during the run. Build a design that meets every target. Three stars if it is as cheap as the reference solution, two if within 25%.
      </p>
      <div className="card" style={{ padding: 14, margin: "16px 0 8px", maxWidth: 520 }}>
        <div className="row-gap" style={{ justifyContent: "space-between", marginBottom: 6 }}>
          <b>
            {solved} of {PROBLEMS.length} solved
          </b>
          <span className="muted small">
            {stars} of {PROBLEMS.length * 3} stars
          </span>
        </div>
        <div className="progress-bar" role="progressbar" aria-label="Problems solved" aria-valuenow={solved} aria-valuemin={0} aria-valuemax={PROBLEMS.length}>
          <div style={{ width: `${(solved / PROBLEMS.length) * 100}%` }} />
        </div>
        <p className="muted small" style={{ margin: "8px 0 0" }}>
          Progress is saved in this browser only.
        </p>
      </div>
      {LEVELS.map(({ level, text }) => (
        <section key={level}>
          <h2 className="section-title">
            <span className={`level-${level}`}>{level}</span>
          </h2>
          <p className="muted" style={{ marginTop: -8 }}>
            {text}
          </p>
          <div className="problem-grid">
            {PROBLEMS.filter((p) => p.level === level).map((p) => (
              <ProblemCard key={p.id} p={p} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
