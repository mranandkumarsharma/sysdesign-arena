import { href } from "../../app/router";

export function NotFound() {
  return (
    <div className="page">
      <h1>Not found</h1>
      <p className="muted">There is nothing at this address.</p>
      <a className="btn" href={href("problems")}>
        See the problems
      </a>
    </div>
  );
}
