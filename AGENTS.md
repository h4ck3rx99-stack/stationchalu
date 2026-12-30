# Rules for every worker

StationChalu takes a battery-swapping station from fault report to verified fix. Spec: `SPEC.md`. Your brief names the sections you need.

## Never break these
1. Code decides; the LLM only extracts facts, greets, acknowledges and summarises recorded facts. Checks and hazard messages are stored templates.
2. Only the verification gate may close a case. No API, button or LLM path may do it.
3. Partner checks come only from the approved list. No opening units, wiring, breakers, fuses or water.
4. Everything works with no LLM key.
5. Data is simulated and labelled so. Never claim real Battery Smart data, results or branding.
6. No secrets in git. `.env.example` has names only.
7. `core/` is pure: no network, database, LLM, `Date.now()` or `Math.random()`. Pass time and seed in.
8. Stale readings mean unknown: never zero, never healthy.

## How to work
- Work only in your own worktree, on the branch your brief names. Touch only the files it lists.
- After T0, only the lead edits `core/types.ts`. Need a change? Say so in your report.
- Small real commits, clear messages (`feat: ...`, `fix: ...`, `test: ...`). Tests pass before each commit you report. Claude workers do not push; the lead does.
- Never push to `main`, force-push, merge a PR, skip hooks, or change git config.
- Do not weaken or delete a test to make it pass.
- Report what really happened, including failures. Then stop.
