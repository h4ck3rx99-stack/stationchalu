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
