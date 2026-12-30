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
- Nothing runs in the background. Readings are calculated when someone asks, so it works on free hosting and every visitor gets their own station.
- Battery faults follow the battery, and charger faults stay with the slot. That is what makes the swap checks mean something.
- Error codes describe the symptom, not the cause. A failed charger and a protected battery both show `E20`, so the diagnosis still has to work it out.
- When the station goes offline, every value becomes "unknown". It never shows 0 and never looks healthy.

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
1. *Could the simulator hide a fault from the gate?* Our evaluator ran 1,584 broken-station scenarios, single faults and pairs. None met all six closing conditions for 3 minutes. It did find one trick: a loose connector cuts out for 10 seconds, then works for 10, so checking only at lucky moments makes it look healthy. The gate therefore has to read the full 5-second history.
2. *Is this how real chargers behave?* It is a simple model with our own numbers, such as 0.5% charge a minute. It is good enough to test the logic. It is not evidence about real stations.
3. *Why is a full battery a special case?* Its charge cannot rise, so it can never prove that a slot works. The gate asks for a battery that is not full.
