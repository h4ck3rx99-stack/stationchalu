# Decisions
| Date | What | Why | Alternatives |
|---|---|---|---|
| 2026-12-30 | Next.js on Vercel, Postgres on Neon, PGlite locally | Free tiers cover a demo; same SQL in both places | One long-running server: not needed, see [[Architecture]] |
| 2026-12-30 | Builder, reviewer and evaluator use different models | One model's blind spots are less likely to pass every check | One model for everything |

## Spec changes, 2026-12-30
Approved by Aayush before T0. `SPEC.md` holds the exact wording.

| # | What | Why | Alternatives |
|---|---|---|---|
| 1 | Partner screen: the LLM writes only greetings and acknowledgements. It may write "AI summary" text for cases and technicians, from recorded facts, with no instructions | A test model told the partner to "stop charging", which is not an approved check. A word filter would miss it | LLM rewording of checks plus a filter |
| 2 | Clear hazards go straight to the hazard path. Ambiguous or negated ones pause checks and ask one stored question; only "No" continues | "Batti jal rahi hai" means the light is on, but "jal" also means burning | Treat every match as a hazard; exempt phrases about lights |
| 3 | Charger temperature has its own hazard limit, and a hazard holds until technician sign-off | Charger heat had no hazard limit, and stale readings could have hidden one | Battery temperature only |
| 4 | The gate needs a battery that is not full | A full battery's charge cannot rise, so the gate could never pass | Skip the charge condition for full batteries, which weakens the gate |
| 5 | The server owns the clock. Speed changes only simulated time and is always on screen. The gate still needs 3 simulated minutes and enough fresh readings | No background process; a 3-minute wait is long for a demo | Shorten the gate, which weakens it |
| 6 | Added `HAZARD → VERIFYING` after sign-off and `REOPENED → DIAGNOSING` | These states had no way out | None |
| 7 | 4 checks per round, 6 per case, then a technician | The limit was unclear after a failed fix | One limit of 4 |
| 8 | Serve the lowest range first, then cut travel without dropping anyone | The two goals could conflict | Pure minimum distance, which can strand someone |
| 9 | The evaluator writes the attack set alongside T2 | T2 needed it, but the builder should not write its own exam | Builder writes it |
| 10 | Held-out scenarios stay outside the repo, denied to the builder, with a published hash | The score means little if the builder can see them | Trust alone |
| 11 | The reviewer's verdict is a PR comment | One GitHub account cannot approve its own PR | A second account |
| 12 | Telemetry sits behind one interface | The organisers may supply data; see [[Architecture]] | Call the simulator directly |
| 13 | `null` means unknown; `"none"` means read with no error | One value for both would make a stale slot look healthy | A separate stale flag |
| 14 | A state-change event cannot name `CLOSED`; only a gate event with passing evidence can | Found in T0 review: a case could be closed without proof | Rely on runtime checks only |
| 15 | TypeScript 6 and ESLint 9 | The newest versions do not yet work with the Next.js lint rules | Drop the lint rules |
| 16 | Fire and electric shock are clear hazards too | The original list missed both; adding them only makes the rules stricter | Rely on the "burning smell" and "sparks" entries |
| 22 | One hazard question with a list of seven items, covering the time since the problem started; a partner's report of a hot charger is clear | The old question named four hazards, so a "No" could clear one it never mentioned. The list now covers every trigger. A warm charger seen only by the sensors stays on the C5 path until the critical limit | A separate question per hazard; asking about a hot charger first |

LLM provider: decided at T8, at zero cost.
