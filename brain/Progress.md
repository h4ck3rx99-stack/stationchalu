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
| Gate follow-ups (T4b) | Approved and clear, in `night` |
| T6 Database and API, T6b, T6c | Approved and clear, in `night` |
| T10 Evaluation | Scored once on held-out scenarios; report approved and clear, in `night` |
| T7 Screens | Approved and clear after 3 review rounds, in `night` |
| T9 Technician and operations screens | Approved and clear after 3 review rounds, in `night` |
| T8, T11 | Wait for Aayush |

## To resume
- All of tonight's tasks are done and merged into the local branch `night`. Nothing after PR 12 is on GitHub.
- Next: push the task branches in this order and merge each PR when its checks pass: `t2-safety` (PR 11), `t4-gate` (PR 10), `t3-swap-readings`, `t2-stored-texts`, `t4-followups`, `t10-eval`, `t6-api`, `t10-report`, `t6-followups`, `t7-screens`, `t9-ops`. Then a docs PR from `night`.
- Then with Aayush: the open questions, a database for the live site, T8 and T11.
- Diagnosis was scored at git tree `9f6c58b`. Later changes need new held-out scenarios to be judged.

Back to [[Home]].
