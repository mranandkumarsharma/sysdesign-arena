# SysDesign Arena

Graded system design simulator that runs in the browser (Vite, React, TypeScript, React Flow). Read `README.md`, `docs/ARCHITECTURE.md` and `handoff.md`.

- Run: `npm run dev`. Full check: `npm run check` (typecheck, unit tests, build, browser tests).
- The engine (`src/engine`) has no browser dependencies; keep it that way so tests run in Node.
- After changing the engine or a problem, run `npm run tune` and `npm test`: every reference must pass and every starter must fail. Bump `ENGINE_VERSION` in `src/ui/pages/Arena.tsx` if reference costs change.
- Component settings, defaults and help text live only in `src/engine/components.ts`.
- No server, no analytics, no network calls except the optional Gemini review with the visitor's own key.
- Commit with the owner's GitHub noreply address and no co-author line; ask before committing, pushing or deploying.
