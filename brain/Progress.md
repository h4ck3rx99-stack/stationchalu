# Progress
| Task | State |
|---|---|
| T0 to T7, T9, T10 | Merged by 2026-12-31, PRs 1 to 21, live at https://stationchalu.vercel.app |
| Database | Neon (Singapore) connected; sessions survive a redeploy |
| T12a Power question and danger message | Approved and clear after 3 rounds; branch `t6-power-question` |
| T12b Ready for live use | Approved and clear after 3 checks; branch `live-ready` |
| T12c Neighbours question at a silent station | Brief written, starts when T12b is live. Then features are frozen |
| T8 LLM, T11 submission | With Aayush |

## To resume
1. Push `t6-power-question`, `live-ready` and `docs-live` after the reviews. Aayush approves the push. Merge in that order, only with green checks.
2. On the live site: region `sin1`, tables, no memory fallback, the database going to sleep. Then the six demo steps 5 times at each size with 10 other visitors.
3. T12c, then freeze.
- Diagnosis was scored at git tree `9f6c58b`. Later changes need new held-out scenarios to be judged.

Back to [[Home]].
