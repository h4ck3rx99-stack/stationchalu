# Progress
| Task | State |
|---|---|
| T0 Scaffold and contracts | Merged 2026-12-30, [PR 1](https://github.com/h4ck3rx99-stack/stationchalu/pull/1), live at https://stationchalu.vercel.app |
| T1 Simulator | Merged 2026-12-31, [PR 6](https://github.com/h4ck3rx99-stack/stationchalu/pull/6) |
| T2 Safety | Attack set merged; safety code (PR 11) approved and clear, waiting to be pushed |
| T3 Diagnosis | Merged with its follow-up, PRs 7 and 12 |
| T4 Gate and case states | PR 10, approved and clear after 3 rounds, waiting to be pushed |
| T5 Rerouting and dispatch | Merged 2026-12-31, [PR 8](https://github.com/h4ck3rx99-stack/stationchalu/pull/8) |
| T3c swap answers, T2b texts | Approved and clear, in `night` |
| T6 Database and API | Built (branch `t6-api`), integrating the diagnosis update, then review |
| T10 Evaluation | Harness built (`t10-eval`), in review. Held-out scenarios: OpenCode pane, waiting on its free limit |
| Gate follow-ups | `t4-followups`, in progress |
| T7, T9 | Not started. The T7 brief is ready |
| T8, T11 | Wait for Aayush |

## To resume
Paused about 3:25 AM on 31 Dec at the Claude usage limit. Restart planned for 4:35 AM.
1. T6 round 2 (`t6-api`, builder2): stopped by the limit, unfinished. Tell it to continue `.team/runs/T6/builder-r2.md`, then review and evaluate.
2. `t4-followups` (69c9123): built. The reviewer has it; the evaluator still has to do its part of `.team/runs/T4b/check-r1.md`.
3. `t10-eval` (4359879): reviewer approved. Merge into `night`, then wait for the held-out file and its hash, and only then score.
4. Then T7 (brief ready), the T10 score, T9, and `brain/Morning-Report.md`.

Nothing is pushed tonight, because each push asks Aayush for approval. Reviewed work goes into the local branch `night`. In the morning: push branches, wait for CI, merge the PRs in order.

Back to [[Home]].
