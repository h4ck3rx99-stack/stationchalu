# Held-out scenarios

| | |
|---|---|
| Source hash (SHA-256, line endings normalised) | `976c4d502c3f6066ae8dfa02b33823cdfda8e2fc76b5325098c746fe77948de0` |
| Hash made public before scoring | 31 Dec 2026, as a comment on PR 10 |
| Commit scored | `365c5b1d7c3ffa1c8c148e16d62c0ef4d7d0864d` (a local commit; it reaches GitHub with the T10 pull request) |
| Diagnosis code scored (git tree of `core/diagnose`) | `9f6c58ba6bb486b01049b6a89b18b744ec48cea4` |

A separate Gemini session wrote the scenarios from the spec and the scenario interface. Its permissions denied it the diagnosis and simulator code, and it reported that it did not read them. The lead and the builders are denied the scenario folder. All of this ran on one PC, so it is a soft barrier, not proof.

The first and only scored run was on 31 Dec 2026, with 300 seeds: [REPORT.md](REPORT.md). The hash in the report matches the one above.

The source file is still private. Aayush will publish it here so that anyone can rerun the score. Until then the held-out report cannot be reproduced from this repo alone; the development report can. Once it is public, it must not be used to judge later changes to the diagnosis.

## Read the score with care
- **Repeats.** Several seeds give almost the same scenario: one unlisted fault appears 8 times in the worst 10 with the same 90.4%. So there may be far fewer than 300 independent situations, and the real uncertainty is wider than the printed intervals. We have not counted the distinct ones yet.
- **The checklist uses our own ranking.** It only asks questions in a fixed order. A tie on accuracy means we saw no clear difference between the two orders. It does not compare us with another way of diagnosing.
- **Where it is weak.** Faults outside our list (20% right), stale data (54% right, against 67% for the checklist, which is within the intervals), and two faults at once: of the 23 such cases that needed no technician, 22 were sent one.
