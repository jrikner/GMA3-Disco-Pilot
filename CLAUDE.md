# Disco Pilot · start here

Jonathan Rikner's live lighting controller for grandMA3. A mistake can change a running show. The current task and any new directions from Jonathan take precedence over old project briefs.

1. Read [the current handoff](docs/handoff/README.md) before acting. The project lives at `/Users/JonathanRikner/Desktop/Projects/GMA3-Disco-Pilot`. On 20 December 2026 the former `~/Documents/New project` checkout (branch `feat/dj-link` plus its uncommitted work) was committed and merged here, so Git now holds the full product. Ignored local evidence under `release/` may still sit in the old folder until it is moved.
2. **The console is read-only until Jonathan explicitly lifts that restriction.** Work offline by default. Keep the installed app, programmer, audio subscriptions, routing, playback and setup data untouched. Never assume the desk or an onPC session is isolated. The old implementation brief contains superseded hardware permissions.
3. Use the installed `codebase-memory` skill for structural exploration. Check the graph's root and coverage. Read the actual files for gaps and ignored evidence. Start with `git status --short --untracked-files=all` and `bash docs/handoff/check-offline.sh quick`. No app launch, hardware connection, install or dependency refresh is needed.
4. The current reference is **Custom Pools and Wada**, stage `PEEwvb9J`. The app and installer are signed local test builds. Hardware qualification is open. The outstanding music benchmark missed three expected drops despite a successful process exit.
5. Follow the [approved decisions](docs/audit/2026-12-17-887f8b0f/DECISIONS.md) and [finding register](docs/audit/2026-12-17-887f8b0f/IMPLEMENTATION.csv). The audit and triage are complete. Preserve receipt-based replacement, fresh reads and the operator's individual numbering choices. See the handoff for later changes and safe next steps.

If asked only to pick up context, report the verified starting state and wait for the next task. If asked to continue implementation, work on the requested issue and validate the changes offline. Report actual results, unresolved risks and exact artifact paths.
