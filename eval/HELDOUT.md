# Held-out scenarios

| | |
|---|---|
| Source hash (SHA-256, line endings normalised) | `976c4d502c3f6066ae8dfa02b33823cdfda8e2fc76b5325098c746fe77948de0` |
| Hash made public before scoring | 31 Dec 2026, as a comment on PR 10 |
| Diagnosis code scored (git tree of `core/diagnose`) | `9f6c58ba6bb486b01049b6a89b18b744ec48cea4` |

A separate Gemini session wrote the scenarios from the spec and the scenario interface. Its permissions denied it the diagnosis and simulator code, and it reported that it did not read them. The lead and the builders are denied the scenario folder. All of this ran on one PC, so it is a soft barrier, not proof.

The first and only scored run was on 31 Dec 2026, with 300 seeds: [REPORT.md](REPORT.md). The hash in the report matches the one above.

The source file is still private. Aayush will publish it here so that anyone can rerun the score. Until then the held-out report cannot be reproduced from this repo alone; the development report can. Once it is public, it must not be used to judge later changes to the diagnosis.
