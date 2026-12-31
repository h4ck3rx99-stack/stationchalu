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

## T3: Working out what is wrong

**What it does.** Looks at the readings and the partner's answers, and ranks the 11 possible causes by how likely they are. Then it picks the next question that would teach us the most for the time it takes.

**Why it is built this way.**
- It uses Bayes' rule: start with how common each cause is, then adjust with every clue. All the numbers are in one table, and every row says why.
- "Not sure" changes nothing. Punishing an honest answer would teach people to guess.
- "Something else" never drops below 2%, so the system can always admit it does not know.
- Partners make mistakes. The battery-swap and reseat checks assume 1 answer in 10 is wrong, so a single answer counts for less.

**Worked example** (simulated charger failure in slot 3).

| What we know | Charger failed (C4) | Battery fault (C7) | Loose connector (C6) |
|---|---|---|---|
| Readings only | 54.8% | 29.9% | 12.8% |
| The battery charges in another slot | 74.2% | 6.6% | 17.0% |
| A good battery fails in slot 3 too | **82.4%** | 1.2% | 14.3% |

Above 80% it stops asking and acts, after two questions.

**Questions a judge might ask**
1. *Where do the probabilities come from?* From our own reasoning, not from real station data. The table is easy to replace once real repair records exist.
2. *Can a wrong answer fool it?* Sometimes. If the partner wrongly says a good battery failed too, a battery fault can be ranked as a charger fault at about 81%. That costs a wasted visit, but the case still cannot close until the slot really charges.
3. *Why not a trained AI model?* There is no real data to train on, and a table can be explained line by line. When it is wrong, we can see which row caused it.

## T2: Keeping people safe

**What it does.** Holds the only 8 checks a partner may be asked to do, spots danger in what people write, and blocks unsafe text. It is all plain code. No AI is involved.

**Why it is built this way.**
- A clear danger, such as smoke, stops everything at once: move away, touch nothing, call 112, send a technician.
- An unclear message pauses the checks and asks one question, with the full list of dangers on screen. Only "No" continues. "Not sure" or silence counts as danger.
- Once a hazard is active, only a technician can sign it off. Later readings or a later "No" cannot.
- Checks are fixed texts. While choosing a model, one told the partner to "stop charging immediately", which is not an approved check. So the AI never writes instructions.

**Worked example.**

| Message | Result |
|---|---|
| "slot 3 se dhuan nikal raha hai" (smoke is coming from slot 3) | Clear hazard |
| "batti jal rahi hai lekin charge nahi ho raha" (the light is on but it is not charging) | Asks the question, because "jal" can also mean burning |
| "jaldi aao slot band hai" (come quickly, the slot is off) | No hazard, although "jaldi" contains "jal" |

**Questions a judge might ask**
1. *Does it catch every danger?* No. It matches words. In the last round our evaluator wrote 58 new danger messages, and it caught 57. It missed "something popped and there was a bang". The first round missed 9 of 48, and we fixed those.
2. *Why treat silence as danger?* A needless technician visit costs money. A missed battery fire can cost a life.
3. *Who approved these rules?* We did, carefully, but they are assumptions. Battery Smart's safety team must review them before any real use.
