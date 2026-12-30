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
- Overnight, 31 Dec: nothing is pushed, because each push asks Aayush for approval. Work is on local branches; reviewed work is merged into the local branch `night`.
- Order: T2 and T4, swap-check follow-up, T6, T7, T10, T9. T8 and T11 wait for Aayush.
- Briefs and reports are in `.team/runs/<task>/` on the build PC.
- Morning: push branches, wait for CI, merge the PRs in order.

Back to [[Home]].
