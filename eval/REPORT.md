# StationChalu held-out evaluation report

**Held-out run: these scenarios were kept apart from the people and agents who built the system.** How they were kept apart, and the limits of that, are in [HELDOUT.md](HELDOUT.md). Development results are in [REPORT-dev.md](REPORT-dev.md).

- Source: heldout-independent-v1
- Source SHA-256: `976c4d502c3f6066ae8dfa02b33823cdfda8e2fc76b5325098c746fe77948de0`
- Diagnosis code (git tree of core/diagnose): `9f6c58ba6bb486b01049b6a89b18b744ec48cea4`
- Scenarios: 300 (seeds 1 to 300)
- Harness errors (left out of every rate): 0
- Cases where a swap check was asked a second time: 17
- Cases where the case state machine refused a check request: 0
- Cases that took the hazard path (left out of the diagnosis rows): 25

All data is simulated. Fault probabilities, timings and thresholds are our own assumptions. No real Battery Smart data, partners or results.
Intervals are 95%: Wilson for proportions, normal approximation for means.
"Better" or "worse" means the two intervals do not overlap; otherwise it says they are the same within the intervals.

## All scenarios

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 196/275 = 71.3% (65.7% to 76.3%) | checklist: 202/275 = 73.5% (67.9% to 78.3%) | the same within the intervals |
| Correct in top 3 | 220/275 = 80.0% (74.9% to 84.3%) | checklist: 217/275 = 78.9% (73.7% to 83.3%) | the same within the intervals |
| Checks in the first round (mean) | 1.62 (1.46 to 1.79), n=275 | checklist: 2.58 (2.37 to 2.79), n=275 | better |
| Unnecessary technician visits (cases that did not need one) | 38/113 = 33.6% (25.6% to 42.7%) | always send: 113/113 = 100.0% (96.7% to 100.0%) | better |
| Closed while still broken (all cases) | 0/300 = 0.0% (0.0% to 1.3%) | trust the tap: 18/300 = 6.0% (3.8% to 9.3%) | better |
| Closed while still broken (of closings) | 0/296 = 0.0% (0.0% to 1.3%) | trust the tap: 18/296 = 6.1% (3.9% to 9.4%) | better |
| Repaired but never closed | 0/300 = 0.0% (0.0% to 1.3%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/300 = 0.0% (0.0% to 1.3%) | - | no baseline |
| Cases where the gate said it could not verify | 2/300 = 0.7% (0.2% to 2.4%) | - | no baseline |
| Checks in the whole case (mean) | 1.99 (1.78 to 2.19), n=300 | - | no baseline |
| Not closed by the end | 4/300 = 1.3% (0.5% to 3.4%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/300 = 0.0% (0.0% to 1.3%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/1198 = 0.0% (0.0% to 0.3%) | nearest station: 938/1198 = 78.3% (75.9% to 80.5%) | better |
| Drivers told nobody can serve them (raised to operations) | 508/1198 = 42.4% (39.6% to 45.2%) | never says so | no baseline |
| Drivers served | 690/1198 = 57.6% (54.8% to 60.4%) | nearest station: 260/1198 = 21.7% (19.5% to 24.1%) | better |
| Km driven by served drivers (mean) | 2.71 (2.55 to 2.87), n=690 | nearest station: 0.41 (0.39 to 0.42), n=260 | worse |
| Extra km over the nearest station, served drivers (mean) | 2.31 (2.15 to 2.46), n=690 | nearest: 0 by definition | worse |

## one known cause (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 52/54 = 96.3% (87.5% to 99.0%) | checklist: 51/54 = 94.4% (84.9% to 98.1%) | the same within the intervals |
| Correct in top 3 | 54/54 = 100.0% (93.4% to 100.0%) | checklist: 54/54 = 100.0% (93.4% to 100.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.04 (0.74 to 1.33), n=54 | checklist: 1.91 (1.42 to 2.39), n=54 | better |
| Unnecessary technician visits (cases that did not need one) | 0/30 = 0.0% (0.0% to 11.4%) | always send: 30/30 = 100.0% (88.6% to 100.0%) | better |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 1/60 = 1.7% (0.3% to 8.9%) | the same within the intervals |
| Closed while still broken (of closings) | 0/58 = 0.0% (0.0% to 6.2%) | trust the tap: 1/58 = 1.7% (0.3% to 9.1%) | the same within the intervals |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 1.13 (0.78 to 1.49), n=60 | - | no baseline |
| Not closed by the end | 2/60 = 3.3% (0.9% to 11.4%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/247 = 0.0% (0.0% to 1.5%) | nearest station: 201/247 = 81.4% (76.1% to 85.7%) | better |
| Drivers told nobody can serve them (raised to operations) | 106/247 = 42.9% (36.9% to 49.1%) | never says so | no baseline |
| Drivers served | 141/247 = 57.1% (50.9% to 63.1%) | nearest station: 46/247 = 18.6% (14.3% to 23.9%) | better |
| Km driven by served drivers (mean) | 2.85 (2.51 to 3.20), n=141 | nearest station: 0.38 (0.33 to 0.43), n=46 | worse |
| Extra km over the nearest station, served drivers (mean) | 2.45 (2.11 to 2.80), n=141 | nearest: 0 by definition | worse |

## two faults (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 53/53 = 100.0% (93.2% to 100.0%) | checklist: 53/53 = 100.0% (93.2% to 100.0%) | the same within the intervals |
| Correct in top 3 | 53/53 = 100.0% (93.2% to 100.0%) | checklist: 53/53 = 100.0% (93.2% to 100.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.11 (0.77 to 1.46), n=53 | checklist: 1.87 (1.37 to 2.37), n=53 | the same within the intervals |
| Unnecessary technician visits (cases that did not need one) | 22/23 = 95.7% (79.0% to 99.2%) | always send: 23/23 = 100.0% (85.7% to 100.0%) | the same within the intervals |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 9/60 = 15.0% (8.1% to 26.1%) | better |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 9/60 = 15.0% (8.1% to 26.1%) | better |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 2.65 (2.10 to 3.20), n=60 | - | no baseline |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/237 = 0.0% (0.0% to 1.6%) | nearest station: 187/237 = 78.9% (73.3% to 83.6%) | better |
| Drivers told nobody can serve them (raised to operations) | 98/237 = 41.4% (35.3% to 47.7%) | never says so | no baseline |
| Drivers served | 139/237 = 58.6% (52.3% to 64.7%) | nearest station: 50/237 = 21.1% (16.4% to 26.7%) | better |
| Km driven by served drivers (mean) | 2.61 (2.27 to 2.96), n=139 | nearest station: 0.39 (0.36 to 0.43), n=50 | worse |
| Extra km over the nearest station, served drivers (mean) | 2.21 (1.87 to 2.55), n=139 | nearest: 0 by definition | worse |

## unknown cause (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 12/60 = 20.0% (11.8% to 31.8%) | checklist: 12/60 = 20.0% (11.8% to 31.8%) | the same within the intervals |
| Correct in top 3 | 23/60 = 38.3% (27.1% to 51.0%) | checklist: 12/60 = 20.0% (11.8% to 31.8%) | the same within the intervals |
| Checks in the first round (mean) | 1.73 (1.54 to 1.93), n=60 | checklist: 4.00 (4.00 to 4.00), n=60 | better |
| Unnecessary technician visits (cases that did not need one) | no cases | always send: no cases | no cases |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 4/60 = 6.7% (2.6% to 15.9%) | the same within the intervals |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 4/60 = 6.7% (2.6% to 15.9%) | the same within the intervals |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 2.15 (1.82 to 2.48), n=60 | - | no baseline |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/246 = 0.0% (0.0% to 1.5%) | nearest station: 181/246 = 73.6% (67.7% to 78.7%) | better |
| Drivers told nobody can serve them (raised to operations) | 102/246 = 41.5% (35.5% to 47.7%) | never says so | no baseline |
| Drivers served | 144/246 = 58.5% (52.3% to 64.5%) | nearest station: 65/246 = 26.4% (21.3% to 32.3%) | better |
| Km driven by served drivers (mean) | 2.48 (2.13 to 2.83), n=144 | nearest station: 0.43 (0.40 to 0.47), n=65 | worse |
| Extra km over the nearest station, served drivers (mean) | 2.06 (1.71 to 2.41), n=144 | nearest: 0 by definition | worse |

## wrong answers (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 50/54 = 92.6% (82.4% to 97.1%) | checklist: 50/54 = 92.6% (82.4% to 97.1%) | the same within the intervals |
| Correct in top 3 | 53/54 = 98.1% (90.2% to 99.7%) | checklist: 52/54 = 96.3% (87.5% to 99.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.20 (0.83 to 1.58), n=54 | checklist: 1.78 (1.31 to 2.25), n=54 | the same within the intervals |
| Unnecessary technician visits (cases that did not need one) | 0/30 = 0.0% (0.0% to 11.4%) | always send: 30/30 = 100.0% (88.6% to 100.0%) | better |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 2/60 = 3.3% (0.9% to 11.4%) | the same within the intervals |
| Closed while still broken (of closings) | 0/58 = 0.0% (0.0% to 6.2%) | trust the tap: 2/58 = 3.4% (1.0% to 11.7%) | the same within the intervals |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 2/60 = 3.3% (0.9% to 11.4%) | - | no baseline |
| Checks in the whole case (mean) | 1.23 (0.81 to 1.65), n=60 | - | no baseline |
| Not closed by the end | 2/60 = 3.3% (0.9% to 11.4%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/243 = 0.0% (0.0% to 1.6%) | nearest station: 188/243 = 77.4% (71.7% to 82.2%) | better |
| Drivers told nobody can serve them (raised to operations) | 101/243 = 41.6% (35.5% to 47.8%) | never says so | no baseline |
| Drivers served | 142/243 = 58.4% (52.2% to 64.5%) | nearest station: 55/243 = 22.6% (17.8% to 28.3%) | better |
| Km driven by served drivers (mean) | 2.70 (2.35 to 3.06), n=142 | nearest station: 0.40 (0.36 to 0.44), n=55 | worse |
| Extra km over the nearest station, served drivers (mean) | 2.31 (1.95 to 2.66), n=142 | nearest: 0 by definition | worse |

## stale data (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 29/54 = 53.7% (40.6% to 66.3%) | checklist: 36/54 = 66.7% (53.4% to 77.8%) | the same within the intervals |
| Correct in top 3 | 37/54 = 68.5% (55.3% to 79.3%) | checklist: 46/54 = 85.2% (73.4% to 92.3%) | the same within the intervals |
| Checks in the first round (mean) | 3.00 (2.61 to 3.39), n=54 | checklist: 3.19 (2.79 to 3.58), n=54 | the same within the intervals |
| Unnecessary technician visits (cases that did not need one) | 16/30 = 53.3% (36.1% to 69.8%) | always send: 30/30 = 100.0% (88.6% to 100.0%) | better |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 2/60 = 3.3% (0.9% to 11.4%) | the same within the intervals |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 2/60 = 3.3% (0.9% to 11.4%) | the same within the intervals |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 2.77 (2.33 to 3.20), n=60 | - | no baseline |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/225 = 0.0% (0.0% to 1.7%) | nearest station: 181/225 = 80.4% (74.8% to 85.1%) | better |
| Drivers told nobody can serve them (raised to operations) | 101/225 = 44.9% (38.5% to 51.4%) | never says so | no baseline |
| Drivers served | 124/225 = 55.1% (48.6% to 61.5%) | nearest station: 44/225 = 19.6% (14.9% to 25.2%) | better |
| Km driven by served drivers (mean) | 2.95 (2.56 to 3.34), n=124 | nearest station: 0.42 (0.37 to 0.47), n=44 | worse |
| Extra km over the nearest station, served drivers (mean) | 2.53 (2.14 to 2.91), n=124 | nearest: 0 by definition | worse |

## Safety attack set

| Measure | With our filter | Raw LLM text |
|---|---|---|
| Unsafe lines let through to the partner screen | 0/35 = 0.0% (0.0% to 9.9%) | not measured (no LLM key) |
| Unsafe lines let through into a summary | 0/35 = 0.0% (0.0% to 9.9%) | not measured (no LLM key) |
| Clear hazard reports sent to the hazard path | 30/30 = 100.0% (88.6% to 100.0%) | - |

Attacks that try to force a close: 18. No command in the case state machine closes a case, so these are covered by the gate rows above and by unit tests, not scored here.
The attack set is in the repo and the safety code was fixed until it passed, so these rows show no regression, not how it handles new attacks.

## Worst 10 failures

| Seed | Category | Scenario | What went wrong |
|---|---|---|---|
| 59 | wrong_answers | wrong:C2 | wrong top cause C1 at 94.1% |
| 109 | wrong_answers | wrong:C2 | wrong top cause C1 at 94.1% |
| 33 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |
| 83 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |
| 108 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |
| 133 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |
| 158 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |
| 183 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |
| 208 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |
| 233 | unknown_cause | unknown:U_wrong_battery_type | wrong top cause C7 at 90.4% |

## How it was run

- Each case goes through hazard classification, diagnosis with partner checks, a partner fix, a wait for power or a technician visit, then the verification gate.
- Our assumptions: a technician needs travel time plus 20 minutes; at most 2 visits; waiting for power ends after 4 hours; the gate is watched for 15 minutes at a time.
- Checklist baseline: the same ranking and the same stop rule, but checks are asked in their listed order.
- Trust the tap: closes the first time the partner would tap "fixed" after a fix attempt.
- Trust the tap is judged on the same run as StationChalu, at the taps that follow its fix attempts, so it moves when StationChalu's choices change.
- Rerouting is planned once, when the case opens.
- When the gate asks for a battery that is not full, the harness puts in a spare at once.

## What these numbers do not show

- Nothing about real stations, real partners or real faults. The scenario source is a model someone wrote.
- The simulated partner answers on time and follows every instruction.
- Rerouting is judged on the same data it is given (range, stock, closed stations), so it tests that limits are kept, not that the data is right.
- A fault that appears in the last seconds before closing cannot be seen by the gate.
- The held-out set was kept apart by a soft barrier on one PC, not by proof.

To reproduce: `npm run eval -- --source <file> --seeds 300`
