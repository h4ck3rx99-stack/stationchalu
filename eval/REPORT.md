# StationChalu evaluation report

**Development run. The scenarios are our own development source, so these numbers prove nothing about unseen cases.**

- Source: dev-source (development only, not held out)
- Source SHA-256: `92516aa8bbf00623fa2f195e02c74575a70320f931913274693ceb69f4631c73`
- Scenarios: 300 (seeds 1 to 300)
- Harness errors (left out of every rate): 0
- Cases where diagnosis asked to repeat a check and the case state machine refused (the harness then skipped it): 46
- Cases that took the hazard path (left out of the diagnosis rows): 14

All data is simulated. Fault probabilities, timings and thresholds are our own assumptions. No real Battery Smart data, partners or results.
Intervals are 95%: Wilson for proportions, normal approximation for means.

## All scenarios

| Measure | StationChalu | Baseline |
|---|---|---|
| Correct top cause | 212/286 = 74.1% (68.8% to 78.9%) | checklist: 219/286 = 76.6% (71.3% to 81.1%) |
| Correct in top 3 | 223/286 = 78.0% (72.8% to 82.4%) | checklist: 225/286 = 78.7% (73.6% to 83.0%) |
| Checks in the first round (mean) | 1.49 (1.34 to 1.63), n=286 | checklist: 2.64 (2.44 to 2.84), n=286 |
| Unnecessary technician visits (cases that did not need one) | 38/121 = 31.4% (23.8% to 40.1%) | always send: 121/121 = 100.0% (96.9% to 100.0%) |
| Closed while still broken (all cases) | 0/300 = 0.0% (0.0% to 1.3%) | trust the tap: 22/300 = 7.3% (4.9% to 10.9%) |
| Closed while still broken (of closings) | 0/290 = 0.0% (0.0% to 1.3%) | trust the tap: 22/298 = 7.4% (4.9% to 10.9%) |
| Repaired but never closed | 10/300 = 3.3% (1.8% to 6.0%) | - |
| Cases where the gate called a fix failed although nothing was broken | 31/300 = 10.3% (7.4% to 14.3%) | - |
| Checks in the whole case (mean) | 2.12 (1.89 to 2.34), n=300 | - |
| Not closed by the end | 10/300 = 3.3% (1.8% to 6.0%) | - |
| Cases with a check asked while a hazard was really there | 0/300 = 0.0% (0.0% to 1.3%) | - |
| Drivers sent somewhere that could not serve them | 0/1045 = 0.0% (0.0% to 0.4%) | nearest station: 626/1045 = 59.9% (56.9% to 62.8%) |
| Drivers told nobody can serve them (raised to operations) | 85/1045 = 8.1% (6.6% to 9.9%) | never says so |
| Drivers served | 960/1045 = 91.9% (90.1% to 93.4%) | nearest station: 419/1045 = 40.1% (37.2% to 43.1%) |
| Km driven by served drivers (mean) | 2.64 (2.54 to 2.74), n=960 | nearest station: 1.37 (1.31 to 1.42), n=419 |
| Extra km over the nearest station, served drivers (mean) | 1.28 (1.18 to 1.37), n=960 | 0 by definition |

## one known cause (60)

| Measure | StationChalu | Baseline |
|---|---|---|
| Correct top cause | 55/55 = 100.0% (93.5% to 100.0%) | checklist: 55/55 = 100.0% (93.5% to 100.0%) |
| Correct in top 3 | 55/55 = 100.0% (93.5% to 100.0%) | checklist: 55/55 = 100.0% (93.5% to 100.0%) |
| Checks in the first round (mean) | 1.20 (0.92 to 1.48), n=55 | checklist: 2.11 (1.66 to 2.56), n=55 |
| Unnecessary technician visits (cases that did not need one) | 0/22 = 0.0% (0.0% to 14.9%) | always send: 22/22 = 100.0% (85.1% to 100.0%) |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Checks in the whole case (mean) | 1.10 (0.83 to 1.37), n=60 | - |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Drivers sent somewhere that could not serve them | 0/206 = 0.0% (0.0% to 1.8%) | nearest station: 129/206 = 62.6% (55.8% to 68.9%) |
| Drivers told nobody can serve them (raised to operations) | 22/206 = 10.7% (7.2% to 15.6%) | never says so |
| Drivers served | 184/206 = 89.3% (84.4% to 92.8%) | nearest station: 77/206 = 37.4% (31.1% to 44.2%) |
| Km driven by served drivers (mean) | 2.77 (2.53 to 3.00), n=184 | nearest station: 1.38 (1.27 to 1.49), n=77 |
| Extra km over the nearest station, served drivers (mean) | 1.37 (1.15 to 1.59), n=184 | 0 by definition |

## two faults (60)

| Measure | StationChalu | Baseline |
|---|---|---|
| Correct top cause | 48/56 = 85.7% (74.3% to 92.6%) | checklist: 53/56 = 94.6% (85.4% to 98.2%) |
| Correct in top 3 | 54/56 = 96.4% (87.9% to 99.0%) | checklist: 56/56 = 100.0% (93.6% to 100.0%) |
| Checks in the first round (mean) | 1.66 (1.34 to 1.98), n=56 | checklist: 2.75 (2.34 to 3.16), n=56 |
| Unnecessary technician visits (cases that did not need one) | 25/30 = 83.3% (66.4% to 92.7%) | always send: 30/30 = 100.0% (88.6% to 100.0%) |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 14/60 = 23.3% (14.4% to 35.4%) |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 14/58 = 24.1% (15.0% to 36.5%) |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Checks in the whole case (mean) | 2.82 (2.33 to 3.30), n=60 | - |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Drivers sent somewhere that could not serve them | 0/224 = 0.0% (0.0% to 1.7%) | nearest station: 144/224 = 64.3% (57.8% to 70.3%) |
| Drivers told nobody can serve them (raised to operations) | 24/224 = 10.7% (7.3% to 15.4%) | never says so |
| Drivers served | 200/224 = 89.3% (84.6% to 92.7%) | nearest station: 80/224 = 35.7% (29.7% to 42.2%) |
| Km driven by served drivers (mean) | 2.72 (2.49 to 2.95), n=200 | nearest station: 1.30 (1.17 to 1.43), n=80 |
| Extra km over the nearest station, served drivers (mean) | 1.39 (1.17 to 1.61), n=200 | 0 by definition |

## unknown cause (60)

| Measure | StationChalu | Baseline |
|---|---|---|
| Correct top cause | 0/60 = 0.0% (0.0% to 6.0%) | checklist: 0/60 = 0.0% (0.0% to 6.0%) |
| Correct in top 3 | 0/60 = 0.0% (0.0% to 6.0%) | checklist: 0/60 = 0.0% (0.0% to 6.0%) |
| Checks in the first round (mean) | 1.30 (1.12 to 1.48), n=60 | checklist: 4.00 (4.00 to 4.00), n=60 |
| Unnecessary technician visits (cases that did not need one) | no cases | always send: no cases |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Checks in the whole case (mean) | 1.30 (1.12 to 1.48), n=60 | - |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Drivers sent somewhere that could not serve them | 0/213 = 0.0% (0.0% to 1.8%) | nearest station: 123/213 = 57.7% (51.0% to 64.2%) |
| Drivers told nobody can serve them (raised to operations) | 13/213 = 6.1% (3.6% to 10.2%) | never says so |
| Drivers served | 200/213 = 93.9% (89.8% to 96.4%) | nearest station: 90/213 = 42.3% (35.8% to 49.0%) |
| Km driven by served drivers (mean) | 2.55 (2.34 to 2.77), n=200 | nearest station: 1.37 (1.25 to 1.50), n=90 |
| Extra km over the nearest station, served drivers (mean) | 1.26 (1.05 to 1.48), n=200 | 0 by definition |

## wrong answers (60)

| Measure | StationChalu | Baseline |
|---|---|---|
| Correct top cause | 55/60 = 91.7% (81.9% to 96.4%) | checklist: 60/60 = 100.0% (94.0% to 100.0%) |
| Correct in top 3 | 60/60 = 100.0% (94.0% to 100.0%) | checklist: 60/60 = 100.0% (94.0% to 100.0%) |
| Checks in the first round (mean) | 1.25 (0.87 to 1.63), n=60 | checklist: 1.67 (1.16 to 2.17), n=60 |
| Unnecessary technician visits (cases that did not need one) | 0/45 = 0.0% (0.0% to 7.9%) | always send: 45/45 = 100.0% (92.1% to 100.0%) |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 8/60 = 13.3% (6.9% to 24.2%) |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 8/60 = 13.3% (6.9% to 24.2%) |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Checks in the whole case (mean) | 1.78 (1.20 to 2.37), n=60 | - |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Drivers sent somewhere that could not serve them | 0/207 = 0.0% (0.0% to 1.8%) | nearest station: 114/207 = 55.1% (48.3% to 61.7%) |
| Drivers told nobody can serve them (raised to operations) | 14/207 = 6.8% (4.1% to 11.0%) | never says so |
| Drivers served | 193/207 = 93.2% (89.0% to 95.9%) | nearest station: 93/207 = 44.9% (38.3% to 51.7%) |
| Km driven by served drivers (mean) | 2.47 (2.26 to 2.68), n=193 | nearest station: 1.37 (1.26 to 1.48), n=93 |
| Extra km over the nearest station, served drivers (mean) | 1.09 (0.89 to 1.29), n=193 | 0 by definition |

## stale data (60)

| Measure | StationChalu | Baseline |
|---|---|---|
| Correct top cause | 54/55 = 98.2% (90.4% to 99.7%) | checklist: 51/55 = 92.7% (82.7% to 97.1%) |
| Correct in top 3 | 54/55 = 98.2% (90.4% to 99.7%) | checklist: 54/55 = 98.2% (90.4% to 99.7%) |
| Checks in the first round (mean) | 2.05 (1.69 to 2.42), n=55 | checklist: 2.64 (2.22 to 3.05), n=55 |
| Unnecessary technician visits (cases that did not need one) | 13/24 = 54.2% (35.1% to 72.1%) | always send: 24/24 = 100.0% (86.2% to 100.0%) |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) |
| Closed while still broken (of closings) | 0/50 = 0.0% (0.0% to 7.1%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) |
| Repaired but never closed | 10/60 = 16.7% (9.3% to 28.0%) | - |
| Cases where the gate called a fix failed although nothing was broken | 31/60 = 51.7% (39.3% to 63.8%) | - |
| Checks in the whole case (mean) | 3.58 (3.06 to 4.11), n=60 | - |
| Not closed by the end | 10/60 = 16.7% (9.3% to 28.0%) | - |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - |
| Drivers sent somewhere that could not serve them | 0/195 = 0.0% (0.0% to 1.9%) | nearest station: 116/195 = 59.5% (52.5% to 66.1%) |
| Drivers told nobody can serve them (raised to operations) | 12/195 = 6.2% (3.6% to 10.4%) | never says so |
| Drivers served | 183/195 = 93.8% (89.6% to 96.4%) | nearest station: 79/195 = 40.5% (33.9% to 47.5%) |
| Km driven by served drivers (mean) | 2.69 (2.47 to 2.92), n=183 | nearest station: 1.41 (1.30 to 1.53), n=79 |
| Extra km over the nearest station, served drivers (mean) | 1.27 (1.04 to 1.49), n=183 | 0 by definition |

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
| 130 | stale_data | C5@6 | repaired but never closed |
| 235 | stale_data | C10@3 | repaired but never closed |
| 240 | stale_data | C10@1, first spare full | repaired but never closed |
| 85 | stale_data | C3@4 | repaired but never closed |
| 105 | stale_data | C3@7 | repaired but never closed |
| 300 | stale_data | C3@1 | repaired but never closed |
| 175 | stale_data | C7@8, first spare full | repaired but never closed |
| 190 | stale_data | C7@5 | repaired but never closed |
| 185 | stale_data | C9@4, first spare full | repaired but never closed |
| 270 | stale_data | C9@5 | repaired but never closed |

## How it was run

- Each case goes through hazard classification, diagnosis with partner checks, a partner fix, a wait for power or a technician visit, then the verification gate.
- Our assumptions: a technician needs travel time plus 20 minutes; at most 2 visits; waiting for power ends after 4 hours; the gate is watched for 15 minutes at a time.
- Checklist baseline: the same ranking and the same stop rule, but checks are asked in their listed order.
- Trust the tap: closes the first time the partner would tap "fixed" after a fix attempt.
- Rerouting is planned once, when the case opens.
- When the gate asks for a battery that is not full, the harness puts in a spare at once.

## What these numbers do not show

- Nothing about real stations, real partners or real faults. The scenario source is a model someone wrote.
- The simulated partner answers on time and follows every instruction.
- Rerouting is judged on the same data it is given (range, stock, closed stations), so it tests that limits are kept, not that the data is right.
- A fault that appears in the last seconds before closing cannot be seen by the gate.
- The held-out set, when used, is kept apart by a soft barrier on one PC, not by proof.

To reproduce: `npm run eval -- --source <file> --seeds 300`
