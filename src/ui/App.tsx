import { useEffect, useState } from "react";
import { href, useRoute } from "../app/router";
import { theme as themeStore, type Theme } from "../app/storage";
import { Icon } from "./components/Icon";
import { About } from "./pages/About";
import { Arena } from "./pages/Arena";
import { Home } from "./pages/Home";
import { Learn } from "./pages/Learn";
import { NotFound } from "./pages/NotFound";
import { Problems } from "./pages/Problems";
import { Sandbox } from "./pages/Sandbox";

export const REPO_URL = "https://github.com/mranandkumarsharma/sysdesign-arena";

function ThemeToggle() {
  const [t, setT] = useState<Theme>(themeStore.get());
  const next: Record<Theme, Theme> = { system: "light", light: "dark", dark: "system" };
  const label = { system: "Theme: auto, follows your system", light: "Theme: light", dark: "Theme: dark" }[t];
  return (
    <button
      className="btn icon ghost"
      aria-label={`${label}. Click to change.`}
      title={label}
      onClick={() => {
        const n = next[t];
        themeStore.set(n);
        setT(n);
      }}
    >
      <Icon name={t === "dark" ? "moon" : "sun"} />
      {t === "system" && <span className="small muted">auto</span>}
    </button>
  );
}

export function App() {
  const route = useRoute();
  const [section] = route.path;
  const full = section === "p" || section === "sandbox";

  useEffect(() => {
    if (!full) window.scrollTo(0, 0);
  }, [route.path.join("/"), full]); // eslint-disable-line react-hooks/exhaustive-deps

  let page;
  if (!section) page = <Home />;
  else if (section === "problems") page = <Problems />;
  else if (section === "p" && route.path[1]) page = <Arena id={route.path[1]} share={route.query.get("d")} />;
  else if (section === "sandbox") page = <Sandbox share={route.query.get("d")} />;
  else if (section === "learn") page = <Learn section={route.query.get("s")} />;
  else if (section === "about") page = <About />;
  else page = <NotFound />;

  const nav = [
    { to: href("problems"), label: "Problems", active: section === "problems" || section === "p" },
    { to: href("sandbox"), label: "Sandbox", active: section === "sandbox" },
    { to: href("learn"), label: "Learn", active: section === "learn" },
  ];

  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault(); // the part after # is the page, not a place on it
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="header">
        <a className="brand" href="#/" aria-label="SysDesign Arena">
          <img src="./favicon.svg" alt="" />
          <span>SysDesign Arena</span>
        </a>
        <nav className="nav" aria-label="Main">
          {nav.map((n) => (
            <a key={n.label} href={n.to} className={n.active ? "active" : undefined} aria-current={n.active ? "page" : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className="spacer" />
        <ThemeToggle />
      </header>
      <main id="main" tabIndex={-1}>{page}</main>
      {!full && (
        <footer className="footer">
          <span>SysDesign Arena: free, open source, runs entirely in your browser.</span>
          <a href={href("about")}>About and privacy</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            Source code
          </a>
        </footer>
      )}
    </>
  );
}
