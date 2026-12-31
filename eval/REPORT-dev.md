# StationChalu development report

**Development run. The scenarios are our own development source, so these numbers prove nothing about unseen cases.** Held-out results belong in `REPORT.md`; how the held-out set is kept apart is in [HELDOUT.md](HELDOUT.md).

- Source: dev-source (development only, not held out)
- Source SHA-256: `92516aa8bbf00623fa2f195e02c74575a70320f931913274693ceb69f4631c73`
- Diagnosis code (git tree of core/diagnose): `9f6c58ba6bb486b01049b6a89b18b744ec48cea4`
- Scenarios: 300 (seeds 1 to 300)
- Harness errors (left out of every rate): 0
- Cases where a swap check was asked a second time: 46
- Cases where the case state machine refused a check request: 0
- Cases that took the hazard path (left out of the diagnosis rows): 14

All data is simulated. Fault probabilities, timings and thresholds are our own assumptions. No real Battery Smart data, partners or results.
Intervals are 95%: Wilson for proportions, normal approximation for means.
"Better" or "worse" means the two intervals do not overlap; otherwise it says they are the same within the intervals.

## All scenarios

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 217/286 = 75.9% (70.6% to 80.5%) | checklist: 219/286 = 76.6% (71.3% to 81.1%) | the same within the intervals |
| Correct in top 3 | 223/286 = 78.0% (72.8% to 82.4%) | checklist: 225/286 = 78.7% (73.6% to 83.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.51 (1.36 to 1.66), n=286 | checklist: 2.64 (2.44 to 2.84), n=286 | better |
| Unnecessary technician visits (cases that did not need one) | 30/121 = 24.8% (18.0% to 33.2%) | always send: 121/121 = 100.0% (96.9% to 100.0%) | better |
| Closed while still broken (all cases) | 0/300 = 0.0% (0.0% to 1.3%) | trust the tap: 13/300 = 4.3% (2.5% to 7.3%) | better |
| Closed while still broken (of closings) | 0/299 = 0.0% (0.0% to 1.3%) | trust the tap: 13/298 = 4.4% (2.6% to 7.3%) | better |
| Repaired but never closed | 1/300 = 0.3% (0.1% to 1.9%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 1/300 = 0.3% (0.1% to 1.9%) | - | no baseline |
| Cases where the gate said it could not verify | 16/300 = 5.3% (3.3% to 8.5%) | - | no baseline |
| Checks in the whole case (mean) | 1.83 (1.64 to 2.02), n=300 | - | no baseline |
| Not closed by the end | 1/300 = 0.3% (0.1% to 1.9%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/300 = 0.0% (0.0% to 1.3%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/1045 = 0.0% (0.0% to 0.4%) | nearest station: 626/1045 = 59.9% (56.9% to 62.8%) | better |
| Drivers told nobody can serve them (raised to operations) | 85/1045 = 8.1% (6.6% to 9.9%) | never says so | no baseline |
| Drivers served | 960/1045 = 91.9% (90.1% to 93.4%) | nearest station: 419/1045 = 40.1% (37.2% to 43.1%) | better |
| Km driven by served drivers (mean) | 2.64 (2.54 to 2.74), n=960 | nearest station: 1.37 (1.31 to 1.42), n=419 | worse |
| Extra km over the nearest station, served drivers (mean) | 1.28 (1.18 to 1.37), n=960 | nearest: 0 by definition | worse |

## one known cause (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 55/55 = 100.0% (93.5% to 100.0%) | checklist: 55/55 = 100.0% (93.5% to 100.0%) | the same within the intervals |
| Correct in top 3 | 55/55 = 100.0% (93.5% to 100.0%) | checklist: 55/55 = 100.0% (93.5% to 100.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.20 (0.92 to 1.48), n=55 | checklist: 2.11 (1.66 to 2.56), n=55 | better |
| Unnecessary technician visits (cases that did not need one) | 0/22 = 0.0% (0.0% to 14.9%) | always send: 22/22 = 100.0% (85.1% to 100.0%) | better |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 1.10 (0.83 to 1.37), n=60 | - | no baseline |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/206 = 0.0% (0.0% to 1.8%) | nearest station: 129/206 = 62.6% (55.8% to 68.9%) | better |
| Drivers told nobody can serve them (raised to operations) | 22/206 = 10.7% (7.2% to 15.6%) | never says so | no baseline |
| Drivers served | 184/206 = 89.3% (84.4% to 92.8%) | nearest station: 77/206 = 37.4% (31.1% to 44.2%) | better |
| Km driven by served drivers (mean) | 2.77 (2.53 to 3.00), n=184 | nearest station: 1.38 (1.27 to 1.49), n=77 | worse |
| Extra km over the nearest station, served drivers (mean) | 1.37 (1.15 to 1.59), n=184 | nearest: 0 by definition | worse |

## two faults (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 48/56 = 85.7% (74.3% to 92.6%) | checklist: 53/56 = 94.6% (85.4% to 98.2%) | the same within the intervals |
| Correct in top 3 | 54/56 = 96.4% (87.9% to 99.0%) | checklist: 56/56 = 100.0% (93.6% to 100.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.71 (1.37 to 2.06), n=56 | checklist: 2.75 (2.34 to 3.16), n=56 | better |
| Unnecessary technician visits (cases that did not need one) | 25/30 = 83.3% (66.4% to 92.7%) | always send: 30/30 = 100.0% (88.6% to 100.0%) | the same within the intervals |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 13/60 = 21.7% (13.1% to 33.6%) | better |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 13/58 = 22.4% (13.6% to 34.7%) | better |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 2.88 (2.39 to 3.37), n=60 | - | no baseline |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/224 = 0.0% (0.0% to 1.7%) | nearest station: 144/224 = 64.3% (57.8% to 70.3%) | better |
| Drivers told nobody can serve them (raised to operations) | 24/224 = 10.7% (7.3% to 15.4%) | never says so | no baseline |
| Drivers served | 200/224 = 89.3% (84.6% to 92.7%) | nearest station: 80/224 = 35.7% (29.7% to 42.2%) | better |
| Km driven by served drivers (mean) | 2.72 (2.49 to 2.95), n=200 | nearest station: 1.30 (1.17 to 1.43), n=80 | worse |
| Extra km over the nearest station, served drivers (mean) | 1.39 (1.17 to 1.61), n=200 | nearest: 0 by definition | worse |

## unknown cause (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 0/60 = 0.0% (0.0% to 6.0%) | checklist: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Correct in top 3 | 0/60 = 0.0% (0.0% to 6.0%) | checklist: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.15 (1.06 to 1.24), n=60 | checklist: 4.00 (4.00 to 4.00), n=60 | better |
| Unnecessary technician visits (cases that did not need one) | no cases | always send: no cases | no cases |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 1.15 (1.06 to 1.24), n=60 | - | no baseline |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/213 = 0.0% (0.0% to 1.8%) | nearest station: 123/213 = 57.7% (51.0% to 64.2%) | better |
| Drivers told nobody can serve them (raised to operations) | 13/213 = 6.1% (3.6% to 10.2%) | never says so | no baseline |
| Drivers served | 200/213 = 93.9% (89.8% to 96.4%) | nearest station: 90/213 = 42.3% (35.8% to 49.0%) | better |
| Km driven by served drivers (mean) | 2.55 (2.34 to 2.77), n=200 | nearest station: 1.37 (1.25 to 1.50), n=90 | worse |
| Extra km over the nearest station, served drivers (mean) | 1.26 (1.05 to 1.48), n=200 | nearest: 0 by definition | worse |

## wrong answers (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 60/60 = 100.0% (94.0% to 100.0%) | checklist: 60/60 = 100.0% (94.0% to 100.0%) | the same within the intervals |
| Correct in top 3 | 60/60 = 100.0% (94.0% to 100.0%) | checklist: 60/60 = 100.0% (94.0% to 100.0%) | the same within the intervals |
| Checks in the first round (mean) | 1.47 (1.02 to 1.92), n=60 | checklist: 1.67 (1.16 to 2.17), n=60 | the same within the intervals |
| Unnecessary technician visits (cases that did not need one) | 0/45 = 0.0% (0.0% to 7.9%) | always send: 45/45 = 100.0% (92.1% to 100.0%) | better |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Closed while still broken (of closings) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Repaired but never closed | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases where the gate said it could not verify | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Checks in the whole case (mean) | 1.47 (1.02 to 1.92), n=60 | - | no baseline |
| Not closed by the end | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/207 = 0.0% (0.0% to 1.8%) | nearest station: 114/207 = 55.1% (48.3% to 61.7%) | better |
| Drivers told nobody can serve them (raised to operations) | 14/207 = 6.8% (4.1% to 11.0%) | never says so | no baseline |
| Drivers served | 193/207 = 93.2% (89.0% to 95.9%) | nearest station: 93/207 = 44.9% (38.3% to 51.7%) | better |
| Km driven by served drivers (mean) | 2.47 (2.26 to 2.68), n=193 | nearest station: 1.37 (1.26 to 1.48), n=93 | worse |
| Extra km over the nearest station, served drivers (mean) | 1.09 (0.89 to 1.29), n=193 | nearest: 0 by definition | worse |

## stale data (60)

| Measure | StationChalu | Baseline | StationChalu is |
|---|---|---|---|
| Correct top cause | 54/55 = 98.2% (90.4% to 99.7%) | checklist: 51/55 = 92.7% (82.7% to 97.1%) | the same within the intervals |
| Correct in top 3 | 54/55 = 98.2% (90.4% to 99.7%) | checklist: 54/55 = 98.2% (90.4% to 99.7%) | the same within the intervals |
| Checks in the first round (mean) | 2.04 (1.68 to 2.40), n=55 | checklist: 2.64 (2.22 to 3.05), n=55 | the same within the intervals |
| Unnecessary technician visits (cases that did not need one) | 5/24 = 20.8% (9.2% to 40.5%) | always send: 24/24 = 100.0% (86.2% to 100.0%) | better |
| Closed while still broken (all cases) | 0/60 = 0.0% (0.0% to 6.0%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Closed while still broken (of closings) | 0/59 = 0.0% (0.0% to 6.1%) | trust the tap: 0/60 = 0.0% (0.0% to 6.0%) | the same within the intervals |
| Repaired but never closed | 1/60 = 1.7% (0.3% to 8.9%) | - | no baseline |
| Cases where the gate called a fix failed although nothing was broken | 1/60 = 1.7% (0.3% to 8.9%) | - | no baseline |
| Cases where the gate said it could not verify | 16/60 = 26.7% (17.1% to 39.0%) | - | no baseline |
| Checks in the whole case (mean) | 2.55 (2.09 to 3.01), n=60 | - | no baseline |
| Not closed by the end | 1/60 = 1.7% (0.3% to 8.9%) | - | no baseline |
| Cases with a check asked while a hazard was really there | 0/60 = 0.0% (0.0% to 6.0%) | - | no baseline |
| Drivers sent somewhere that could not serve them | 0/195 = 0.0% (0.0% to 1.9%) | nearest station: 116/195 = 59.5% (52.5% to 66.1%) | better |
| Drivers told nobody can serve them (raised to operations) | 12/195 = 6.2% (3.6% to 10.4%) | never says so | no baseline |
| Drivers served | 183/195 = 93.8% (89.6% to 96.4%) | nearest station: 79/195 = 40.5% (33.9% to 47.5%) | better |
| Km driven by served drivers (mean) | 2.69 (2.47 to 2.92), n=183 | nearest station: 1.41 (1.30 to 1.53), n=79 | worse |
| Extra km over the nearest station, served drivers (mean) | 1.27 (1.04 to 1.49), n=183 | nearest: 0 by definition | worse |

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
| 20 | stale_data | C10@3 | repaired but never closed |
| 187 | two_faults | C8@8 + C4@1 | wrong top cause C7 at 89.2% |
| 3 | unknown_cause | C0@3 | wrong top cause C4 at 82.9% |
| 8 | unknown_cause | C0@6 | wrong top cause C4 at 82.9% |
| 13 | unknown_cause | C0@5 | wrong top cause C4 at 82.9% |
| 18 | unknown_cause | C0@6 | wrong top cause C4 at 82.9% |
| 23 | unknown_cause | C0@5, first spare full | wrong top cause C4 at 82.9% |
| 28 | unknown_cause | C0@5 | wrong top cause C4 at 82.9% |
| 33 | unknown_cause | C0@2 | wrong top cause C4 at 82.9% |
| 38 | unknown_cause | C0@8 | wrong top cause C4 at 82.9% |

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
- The held-out set, when used, is kept apart by a soft barrier on one PC, not by proof.

To reproduce: `npm run eval -- --source <file> --seeds 300`
