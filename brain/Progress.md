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
| T6 Database and API | Approved and clear after 2 review rounds, in `night`. Small follow-ups on `t6-followups` |
| T10 Evaluation | Scored once on held-out scenarios. Report on branch `t10-report`, being checked |
| T7 Screens | In progress, branch `t7-screens` |
| T9 Technician and operations screens | After T7 |
| T8, T11 | Wait for Aayush |

## To resume
- Nothing is pushed tonight, because each push asks Aayush for approval. Reviewed work is merged into the local branch `night`.
- Briefs and reports: `.team/runs/<task>/` on the build PC. Builder panes: builder2, builder3.
- Diagnosis was scored at git tree `9f6c58b`. It may change now, but later scores need new held-out scenarios.
- In the morning: push branches, wait for CI, merge the PRs in order: 11, 10, then T3c, T2b, T4b, T10, T6, T7, T9.

Back to [[Home]].
