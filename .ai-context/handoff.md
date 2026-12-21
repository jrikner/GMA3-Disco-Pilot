## GMA3 Disco Pilot — repo cleanup & hardening — session handoff

**Decisions:**
- CLAUDE.md added on branch `claude/add-claude-documentation-DsGWE` (commit d7a6342, pushed, no PR yet) — gives future agents the architecture map; read it first.
- Work order: #2 path-traversal fix → #3 duplicates → #4 CI → #5 Dashboard split → #1 PR(s) — security fix is small and highest-risk; Dashboard split is largest and benefits from CI being in place.
- Dashboard split (#5) should move pure logic (BPM/genre disambiguation consts + helpers near the top of the file, auto-gain, drop calibration) into modules — so `scripts/test-*.mjs`-style Node tests can cover it without Electron.

**Rejected alternatives:**
- Deleting root-level `Dashboard.jsx`, `bpmDetector.js`, `genreDetector.js`, `appState.js`, `tempoAnalysis.js` outright — verified they all DIFFER from their `src/` counterparts (nothing imports them), so they may hold unmerged changes; diff and port anything worth keeping first.

**Open / blocked:**
1. Open PR for `claude/add-claude-documentation-DsGWE` → main.
2. `electron/main.js` ~L345-348 (`http:start`): `path.join(distPath, req.url)` allows `/../` traversal to any file on the LAN-exposed server. Fix: strip query string, decode, `path.resolve`, reject if not inside `distPath` (403). Also map `.png/.svg/.txt/.bin` MIME types if needed.
3. Root duplicates: `diff` each vs `src/audio/*`, `src/store/appState.js`, `src/dashboard/Dashboard.jsx`; port real improvements, delete roots, then fix the last bullet of CLAUDE.md (currently claims they're "legacy copies" — unverified).
4. Add `.github/workflows/ci.yml`: Node 20, `npm ci`, `npm run test:bpm`, `npm run test:drop`, `npx vite build`. Confirm both scripts exit non-zero on failure first; fix if not.
5. Split `src/dashboard/Dashboard.jsx` (1,711 lines). Keep behavior identical; run `npm run test:bpm`/`test:drop` + `vite build` after each step.
- Undecided: one PR per task vs. one combined PR — ask the user.

**Conventions noted:**
- Don't create PRs unless asked (user has now asked for #1). Develop on a branch, never push to main directly.
