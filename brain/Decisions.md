# Decisions
| Date | What | Why | Alternatives |
|---|---|---|---|
| 2026-12-30 | Next.js on Vercel, Postgres on Neon, PGlite locally | Free tiers cover a demo; same SQL in both places | One long-running server: not needed, see [[Architecture]] |
| 2026-12-30 | Builder, reviewer and evaluator use different models | One model's blind spots are less likely to pass every check. Partly replaced by 17: builder and evaluator are now both Claude, the reviewer is still Gemini | One model for everything |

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

## Decisions during the build
Made by the lead unless a row says otherwise.

| # | What | Why | Alternatives |
|---|---|---|---|
| 13 | `null` means unknown; `"none"` means read with no error | One value for both would make a stale slot look healthy | A separate stale flag |
| 14 | A state-change event cannot name `CLOSED`; only a gate event with passing evidence can | Found in T0 review: a case could be closed without proof | Rely on runtime checks only |
| 15 | TypeScript 6 and ESLint 9 | The newest versions do not yet work with the Next.js lint rules | Drop the lint rules |
| 16 | Fire and electric shock are clear hazards too | The original list missed both; adding them only makes the rules stricter | Rely on the "burning smell" and "sparks" entries |
| 17 | Claude and Antigravity run every worker, in herdr panes; several builders may work at once on independent tasks. The OpenCode evaluator is kept only for held-out scenarios | Free OpenCode limits stopped both workers for hours; Aayush asked for Claude and Antigravity panes on 31 Dec 2026 | Wait for resets; pay for OpenAI or OpenCode Go |
| 18 | Claude workers commit; the lead pushes and opens PRs | Aayush's settings ask before every push, which would stall an unattended pane | Loosen that setting |
| 19 | A driver's battery is held for the travel time plus 10 minutes | A flat 10 minutes could run out before the driver arrives | A longer flat time |
| 20 | No technician for a power cut only when it is at least 50% likely | A weak guess of a power cut should not leave a case with no help | Any time a power cut ranks first |
| 21 | A battery promised to a driver stays theirs while the station is open, in range and in stock | A promise that can be taken back is not a promise | Replan everyone each time |
| 22 | One hazard question with a list of seven items, covering the time since the problem started; a partner's report of a hot charger is clear | The old question named four hazards, so a "No" could clear one it never mentioned. The list now covers every trigger. A warm charger seen only by the sensors stays on the C5 path until the critical limit | A separate question per hazard; asking about a hot charger first |
| 23 | A technician can be sent straight from `PARTNER_FIX`, `WAITING_POWER` and `VERIFYING` (there, when the partner asks or after 10 silent minutes with something left to do), blaming no cause; the system may start verification itself when readings look normal again, but never in a case that had a hazard; a hot slot that is not cooling cannot be signed off | A refused "Fixed" tap or a station that goes silent must not leave a case waiting for nobody, a repaired station should close without another tap, and the log must never say that someone tapped when nobody did | Passing through a verification that never ran; logging a partner's tap; a second technician for the same hot slot; ending a silent check as "cannot verify", which would drop the battery that still has to be changed |
| 24 | In a wait for power, 10 silent minutes ask the partner "Is the power back?" instead of sending a technician; two messages in a row without an answer (60 real seconds each) send one. The danger message says that we are arranging a technician, and to stay away until told it is safe | A power cut often takes the router down too, so silence is expected and a visit would be wasted. This replaces the part of row 23 about silence in `WAITING_POWER`. "We are sending" promised something that may not have happened yet | A technician after 10 silent minutes; waiting for ever; a reply window in simulated time, which would last 1 second at x60 |
| 25 | A power cut that starts during a check, a fix or a verification leads to `WAITING_POWER`, blaming nothing, but a fix that was in place still counts as failed if it fails afterwards. While the supply is gone, "Is the power back?" is asked every 10 minutes; after "No" the neighbour question follows, with readings or without. Neighbours with power, or two messages without an answer, send a technician. Two times "not sure" is flagged to operations, who decide | Changed in T12a round 3 and T12c. The first version stopped asking after "No" and sent nobody when nobody answered. A trip (C2) gives the same readings as a power cut, and "No" is the truth in both, so a trip could wait for ever. It also made C1 the acting cause, which hid a repair that failed. T12c: a silent station can have tripped too, and "not sure" is no evidence for a visit, so a person decides | A technician at once; waiting without asking; believing "the neighbours are dark" for the whole wait (now 30 minutes) |
| 26 | Live use: no memory fallback in production, polling that slows down and stops, functions in Singapore. A lost database shows one clear message, and the advice for a danger stays | Sessions in memory split over several servers and vanish without a word, and a tab left open would keep the free database awake all month | A memory fallback; a realtime service; a paid database that never sleeps |

LLM provider: decided at T8, at zero cost.
