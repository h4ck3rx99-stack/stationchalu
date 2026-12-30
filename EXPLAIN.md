# EXPLAIN: how StationChalu works, in plain language

One entry per merged task. All data is simulated.

## T0: Scaffold and shared contracts

**What it does.** Sets up the website, the automatic checks that run on every change, and `core/types.ts`: the shared list of what a reading, a case, a check and a "closed" event look like. There are no features yet.

**Why it is built this way.**
- Everyone builds against the same definitions, so the simulator, the diagnosis and the gate cannot disagree about what a reading means.
- Closing without proof does not compile. An ordinary state change cannot say `CLOSED`. The closing event only accepts the actor `gate` and a result where all six conditions passed.
- "Unknown" and "fine" are different values. An error code of `null` means we do not know. `"none"` means we looked and there was no error.
- `core/` cannot read the clock, the network or random numbers. The same inputs always give the same answer, so tests are reliable.

**Worked example.** At speed 10, the session starts with server time 1,000 s matching simulated time 0 s. At server time 1,018 s, 18 real seconds have passed, so simulated time is 0 + 18 × 10 = 180 s. That is the full 3 minutes the gate needs. Speed changes how long you wait, not how much proof is needed: the gate still wants at least 13 fresh readings, no more than 15 simulated seconds apart.

**Questions a judge might ask**
1. *Do types alone stop a false close?* No. They stop mistakes in our code. The gate must also check the numbers when the app runs, and tests must prove no other path works. That is T4.
2. *Where do limits such as 207-253 V come from?* They are our assumptions: 230 V mains, plus or minus 10%. All limits sit in one table so a safety team can review and change them.
3. *How would you use real station data?* Core code reads stations through one interface, `TelemetrySource`. The simulator is one version of it. A real feed would be another, with no change to the gate or the diagnosis.

## T1: Station simulator

**What it does.** Pretends to be a battery-swapping station with 8 slots. Give it a seed, the list of events so far and a time, and it returns the readings at that moment. It can break in 11 ways: causes C1 to C10, plus an unexplained failure, C0.

**Why it is built this way.**
- Nothing runs in the background. Readings are calculated when someone asks, so it works on free hosting. It also lets each visitor have their own station, which T6 will add.
- Battery faults follow the battery, and charger faults stay with the slot. That is what makes the swap checks mean something.
- Error codes describe the symptom, not the cause. A failed charger and a protected battery both show `E20`, so the diagnosis still has to work it out.
- When the station goes offline, every measured value becomes "unknown". It never shows 0 and never looks healthy.

**Worked example** (seed `demo`, slot 3).

| Time | Voltage | Current | Charge | Error |
|---|---|---|---|---|
| 30 s, healthy | 49.3 V | 8.6 A | 46.5% | none |
| 120 s, charger failed at 60 s | 0 V | 0 A | 46.7% | E20 |
| 595 s, still broken | 0 V | 0 A | 46.7% | E20 |
| 605 s, repaired at 600 s | 49.4 V | 7.9 A | 46.7% | none |
| 780 s, three minutes later | 49.7 V | 7.9 A | 48.2% | none |

In those 3 minutes the charge rises 1.5 points, which is 0.5 a minute. That rise is what the closing gate will look for.

**Questions a judge might ask**
1. *Could the simulator hide a fault from the gate?* Our evaluator ran 1,584 tests on broken stations, covering 1,074 different setups of one or two faults. None met all six closing conditions for 3 minutes. That used the evaluator's own copy of the conditions, because the real gate comes in T4. It did find one trick: a loose connector cuts out for 10 seconds, then works for 10, so checking only at lucky moments makes it look healthy. The gate therefore has to read the full history, one reading every 5 seconds.
2. *Is this how real chargers behave?* It is a simple model with our own numbers, such as 0.5% charge a minute. It is good enough to test the logic. It is not evidence about real stations.
3. *Why is a full battery a special case?* Its charge cannot rise, so it can never prove that a slot works. So the gate will ask for a battery that is not full.

## T5: Rerouting drivers and sending a technician

**What it does.** When a station has a problem, it finds each waiting driver another station they can really reach, and holds a charged battery for them. It also decides whether a technician is needed and who should go. This is the logic only; the screens come later.

**Why it is built this way.**
- A driver is never sent further than their remaining range minus a 20% reserve. Being stranded is worse than waiting.
- Drivers with the least range go first, because they have the fewest options. Then it swaps assignments to cut travel and waiting, but never drops someone who already had a place.
- A battery is held as soon as it is promised, so two drivers cannot be sent to the same one.
- If nobody can help a driver, it says why and marks the driver for operations to handle. It never invents an option.

**Worked example.** A driver has 10 km of range left. After the 20% reserve, 8 km is usable. A station 6 km away in a straight line is about 7.8 km by road (we multiply by 1.3), so it is allowed. One 6.2 km away is about 8.1 km by road, so it is refused. At 25 km/h, 7.8 km takes about 19 minutes. The battery is held for that time plus 10 minutes: about 29 minutes.

**Questions a judge might ask**
1. *Is this the best possible plan?* When no batteries are promised yet, it serves as many drivers as can be served: it matched a brute-force search on 500 small random problems. Total travel is improved step by step, so it is good but not guaranteed to be the minimum. It keeps earlier promises while they still hold, so a later driver can sometimes go without even though moving the first one would have helped both.
2. *Why not send a technician every time?* In an area power cut a technician cannot help, so we wait for power. That applies when a power cut is at least 50% likely. A hazard, or the partner asking, still sends one.
3. *Are the distances real?* No. They are straight lines times 1.3, at 25 km/h. Both are our assumptions. A map service could replace that one function.
