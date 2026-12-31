# Held-out scenarios

| | |
|---|---|
| Source hash (SHA-256, line endings normalised) | `976c4d502c3f6066ae8dfa02b33823cdfda8e2fc76b5325098c746fe77948de0` |
| Hash made public before scoring | 31 Dec 2026, as a comment on PR 10 |
| Diagnosis code scored (git tree of `core/diagnose`) | `9f6c58ba6bb486b01049b6a89b18b744ec48cea4` |

A separate Gemini session wrote the scenarios from the spec and the scenario interface. Its permissions denied it the diagnosis and simulator code, and it reported that it did not read them. The lead and the builders are denied the scenario folder. All of this ran on one PC, so it is a soft barrier, not proof.

After the first score, the source file is published here. Diagnosis changes made after that must not be judged with this set.
