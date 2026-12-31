# Progress
| Task | State |
|---|---|
| T0 to T7, T9, T10 | Merged by 2026-12-31, PRs 1 to 21 |
| T12a Power question, T12b Ready for live use, docs | Merged and live 2026-12-31, PRs 22 to 24. Region `sin1`; sessions survived three redeploys |
| Live test, 10 demo runs with 10 other visitors | 10 of 10 passed 2026-12-31; slowest request 0.87 s, first after a quiet time 1.0 s |
| T12c Neighbours question at a silent station | Approved and clear; branch `t12c-neighbours` |
| T12d Hindi and English voice files | Cause found (no Hindi voice in the browser, and a bug that hid it). Samples made; Aayush chooses the voice |
| Feature freeze | After T12c and T12d. Then only bug fixes, T8 and T11 |
| T8 LLM, T11 submission | With Aayush |

## To resume
1. Push `t12c-neighbours` and `docs-live-results` after Aayush says yes. Merge with green checks, then check the live site.
2. T12d part B after the choice of voice.
- Diagnosis was scored at git tree `9f6c58b`. Later changes need new held-out scenarios to be judged.

Back to [[Home]].
