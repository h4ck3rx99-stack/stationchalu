# StationChalu: lead notes

`SPEC.md` is the source of truth. Read it before planning. Worker rules are in `AGENTS.md`.

- Lead plans, briefs, checks reports and merges. Lead does not write feature code.
- Builders and the evaluator are Claude panes, one worktree each, started with `.team/start-worker.sh` and `.team/config/claude-worker.json`. The reviewer is a Gemini pane. Claude workers commit; the lead pushes and opens PRs.
- Held-out scenarios belong to the OpenCode evaluator pane only. Claude never reads them.
- One task = one branch = one PR. Merge commits only. Never push feature work straight to `main`.
- Merge when CI passes, the reviewer approves and the evaluator finds no blocker (SPEC section 9).
- After each merge: update `brain/` and `EXPLAIN.md`, then a 3-line status plus the live link to Aayush.
- Stop and ask before spending money, force-pushing, changing a hard rule or submitting anything.
- This repo is public: no secrets, run folders, traces or private paths. Run `python .team/scan.py .` before pushing.
