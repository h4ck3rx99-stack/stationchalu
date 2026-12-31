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
- Partners make mistakes, so answers are checked. After a battery swap, the live readings are compared with the answer. If they agree, we assume a 1 in 20 chance it is still misleading. If the readings cannot tell, 1 in 5, and it is marked "partner-reported, not confirmed". If they disagree, the readings win and the question is asked once more.

**Worked example** (simulated charger failure in slot 3).

| What we know | Charger failed (C4) | Battery fault (C7) | Loose connector (C6) |
|---|---|---|---|
| Readings only | 54.8% | 29.9% | 12.8% |
| The battery charges in another slot, confirmed by the readings | 76.0% | 4.4% | 17.4% |
| A good battery fails in slot 3 too, also confirmed | **83.2%** | 0.5% | 14.2% |

Above 80% it stops asking and acts, after two questions. The app may ask them in the other order.

**Questions a judge might ask**
1. *Where do the probabilities come from?* From our own reasoning, not from real station data. The table is easy to replace once real repair records exist.
2. *Can a wrong answer fool it?* When the readings can check a swap answer, a wrong one is caught and ignored. When they cannot, for example because the battery was never moved, wrong answers can still push a wrong cause to 82-85%. That costs a wasted visit, but closing still needs the slot to really charge.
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

## T4: The closing gate

**What it does.** This is the heart of the project. A case closes only when live readings show every affected slot really charging for 3 full simulated minutes. Tapping "Fixed" does not close anything. It only starts the test.

**Why it is built this way.**
- Six things must hold together: fresh readings, normal supply voltage, current flowing, charge rising, normal temperatures and no error code. "Unknown" never counts as a pass.
- One function decides whether a case may close, and only one place in the code can create a "closed" event. A test scans the code to prove it.
- If the test fails, it says why at once, such as "Slot 3: no current, 0 A".
- Any repair or battery swap restarts the 3 minutes, so old good readings cannot be reused.

**Worked example.** Slot 3's charger is repaired at 600 s. Readings arrive every 5 seconds. From 600 s to 780 s that is 180 seconds and 37 readings, with about 7.9 A flowing and the charge rising from 46.7% to 48.2%. If everything else is normal, it passes. At 779 s it would still be waiting: 179 seconds is not enough, and there is a test for exactly that.

**What independent testing caught.** The first version passed 343 of its own tests, and the reviewer approved it. A separate evaluator, told to break it, still found real bugs:
1. **The shrinking case.** Someone reported a problem without naming a slot, so all 8 slots had to be tested. A later report about slot 2 shrank the case to slot 2. It closed while slot 5 was still broken. *Now* a case can only ever add slots.
2. **The hidden hazard.** A case about slot 3 closed while another case at the same station had an active smoke report. *Now* nothing at a station closes while any hazard there is open.
3. **The stuck case.** The fix for these caused the opposite problem: a repaired case could get stuck and never close. *Now* tests also prove that a repaired station can always close.

All three are permanent tests that must never be removed. The lesson: people who write code test what they thought of. Someone else has to test what they did not.

**Questions a judge might ask**
1. *How sure are you that it cannot close a broken station?* Apart from the 5-second case in the next answer, no tested path does it. In the last round the evaluator ran 4,600 random case histories with 5,987 cases, and none closed while broken or got stuck. That is strong evidence in a simulation, not a proof about real stations.
2. *What can it still miss?* A fault that starts in the last 5 seconds before closing, because readings arrive every 5 seconds. If the slot fails again within 24 hours, the same case reopens.
3. *Could the AI close a case?* No. It has no way to do it. The AI can only turn a report into facts and write short, checked texts.

## T6: The engine behind the screens

**What it does.** Joins all the parts into one working system. Each visitor gets their own station. Every action is saved as an event in a list, and the current state is rebuilt from that list.

**Why it is built this way.**
- On free hosting nothing runs in the background. So whenever a screen asks for news, the server first works out what should have happened since the last time: a hazard, a finished check, an expired booking, a closing.
- The server owns the clock and takes the readings. A visitor cannot send a time, a reading or a "closed" event. Unknown fields are refused.
- If two requests arrive together, only one can add the next event. The other looks again and decides afresh, so nothing happens twice.
- Every text a person types on the screens is checked for danger first, before anything can refuse the message.

**Worked example** (real server, 60 times speed). Slot 3's charger is broken. A technician has been called. Someone taps "Fixed" too early. The answer is a refusal: "Slot 3: no current, 0 A", and nothing about the case changes. Then the slot is repaired. After 0.6 seconds the check starts by itself. After 3.9 seconds, more than 3 simulated minutes, the case closes by itself.

**What independent testing caught.** All 1,245 tests passed and the reviewer had approved it. Then the evaluator used the real server and found:
1. **A lost warning.** "There is smoke and fire", typed into an answer the system refused, was thrown away with it. *Now* danger words are recorded even if the rest of the message is refused.
2. **A late alarm.** After a technician signed off, a slot at 72 °C raised no alarm for 3 minutes. *Now* a hot slot is excused only while it is really cooling, and a technician cannot sign off one that is not.

The builder then found two dead ends while writing tests that check whether an open case could wait for ever with nobody assigned.

**Questions a judge might ask**
1. *What if two judges use it at once?* Each has a separate session with a random 128-bit id. Tests check that one cannot see or change the other.
2. *What if the server restarts?* With a database, nothing is lost: the state is rebuilt from the events. A test restarts it between every step of the demo.
3. *Can someone fake a closing through the API?* We tried forged events, evidence, times and ids, and all were refused. Someone with direct access to the database could still change it.

## T10: Does it really work?

**What it does.** Runs 300 simulated station problems through the core logic (not the website) and compares the result with simpler ways of working. A separate AI model wrote the problems from the spec, without access to the diagnosis code. We made a fingerprint (hash) of its file public before the first score, so nobody could change the exam afterwards.

**Results, first and only scored run.**

| Question | StationChalu | Simpler way |
|---|---|---|
| Closed a station that was still broken | **0 of 300** | 18 of 300, trusting the "Fixed" tap |
| Named the right cause first | 71.3% | 73.5%, same ranking with questions in a fixed order |
| Questions in the first round | **1.6** | 2.6, fixed order |
| Sent a technician when none was needed (113 such cases) | **34%** | 100%, always sending one |
| Drivers who got a battery | **690 of 1,198** | 260 of 1,198, nearest station |
| Drivers sent to a station that could not serve them | **0** | 938, nearest station |
| Drivers told that nobody can serve them | 508 of 1,198 | the simple way never says so |
| Repaired but never closed | 0 of 300 | no comparison |

**What this says.** The closing gate did its job. Diagnosis is **not more accurate** than asking the same questions in a fixed order. It gets about the same answer with roughly a third fewer questions. Drivers who were served drove 2.7 km on average, 2.3 km more than to the nearest station, because the nearest one usually could not help them. For 42% of drivers no station could help, and the system said so.

**Where it is weak.** For faults that are not on our list, it ranks the right answer first only 20% of the time. With missing readings it is 54%, against 67% for the fixed order. With two faults at once it sent a technician in 22 of the 23 cases that needed none.

**Questions a judge might ask**
1. *Is 0 of 300 proof?* No. With 300 separate cases, the true rate could still be up to about 1.3%. Some of the 300 are near copies, so the real limit could be well above that; we have not counted it. And it is a simulation.
2. *Who wrote the test?* A Gemini session wrote the scenarios. Claude wrote the diagnosis and is blocked from the scenario folder. It all ran on one computer, so this is a careful separation, not proof.
3. *Why show weak results?* Because the gate is what makes the system safe, not a perfect diagnosis. A wrong guess costs time. In these 300 cases it never closed a broken station.

## T7: The three main screens

**What it does.** Shows the whole story at once on a laptop: the station, the partner's phone in Hindi, and the case. On a phone you see one at a time, partner first.

**Why it is built this way.**
- The partner sees one instruction at a time, with a picture and big buttons. A shop owner is standing at a machine, not reading a manual.
- "Fixed" on a broken slot fills the phone with "अभी ठीक नहीं हुआ है" and a meter showing 0 A. The proof is something you can see, not a rule you must believe.
- Old readings turn grey with the time they were last seen. A missing reading says "No reading", never 0.
- The simulator's controls have their own colour, so nobody mistakes "Break something" for part of the product.

**Worked example** (10 times speed). Break slot 3's charger. The app asks one or two questions and calls a technician with a charger part. Tap "Fixed": refused, 0 A. Tap Repair, and the 3-minute check takes 18 real seconds. The whole run takes about 45 seconds.

**What independent testing caught.** On the first version, a quick double tap on Send also answered "No" to the danger question, because "No" appeared under the finger. It happened 12 times out of 12, and the danger check was skipped unread. *Now* the screen waits 1.5 seconds before it takes a "No", the buttons sit elsewhere, and the server refuses a "No" that comes too fast. Tapping a danger in the list counts at once, and the server never refuses a "Yes".

**Questions a judge might ask**
1. *Does it work without AI?* Yes. This version uses no AI at all. The phone shows "सामान्य मोड" (basic mode).
2. *Has a real partner used it?* No. A model checked the Hindi, not yet a person. It has not been tried on a real phone or with a screen reader either.
3. *Why does it sometimes ask two questions?* One answer leaves the charger fault just under our 80% limit. We kept the limit and did not adjust it for the demo.

## T9: Technician and operations screens

**What it does.** The technician gets a job card on the phone: which station and slot, what part to bring, the likely causes, and which of the partner's answers the readings confirmed. Operations sees all open cases, drivers and stock, with a simple map.

**Why it is built this way.**
- The technician should arrive with the right part and not repeat the partner's checks.
- Signing off does not close a case. It starts the reading check, the same as for everyone else.
- A technician cannot sign off a slot that is hot and not cooling. The card names the slot and the temperature.
- The map is drawn from made-up coordinates and says so. The lists beside it carry the same information.

**Worked example.** Slot 3's charger fails. Driver A goes to Station 2, 1.3 km by road, with about 3 minutes' wait. Driver B goes to Station 3, 1.7 km. Each has one battery kept for the travel time plus 10 minutes. The technician who is sent has a charger module in the van.

**What independent testing caught.** Operations said "Station 1 has a fault" when someone had only sent a report and all 8 slots were charging. The state only proved that a case was open. We then checked every fixed sentence on all five screens and changed about 20 that claimed more than the readings show. *Now* a station is called faulty only while its newest reading shows a fault.

**Questions a judge might ask**
1. *Are the places real?* No. The stations, drivers and distances are made up, and the map says so.
2. *Why can the technician not close the case?* Because "fixed" is a claim, whoever says it. The readings are the proof.
3. *What if no technician is free?* Operations shows that case at the top as urgent, with how long it has waited. The danger message says "We are arranging a technician", which is true either way.

## T12: Power cuts, and ready for live use

**What it does.** When a station goes silent or loses its supply, the app asks the partner "Is the power back?" before it sends anyone. The live site keeps every session in a database, and says "try again" if that database is gone.

**Why it is built this way.**
- A power cut often takes the router down too. Silence alone does not prove that a visit is needed.
- A tripped switch at the station looks the same as an area power cut in the readings. So the app also asks about the neighbours.
- Two messages in a row without an answer send a technician, so a station is not forgotten.
- If the database is down, the app never carries on from memory. On a serverless host each server has its own memory, and a visitor's case would vanish without a word.
- Screens ask for news every 1.5 seconds while something is open and every 10 seconds when calm. They stop when hidden or untouched for 5 minutes, so a forgotten tab does not keep the free database awake.

**Worked example.** The supply goes. After 10 simulated minutes the phone asks "Is the power back?" The partner says No, then says that the neighbours have power. So the problem is at the station, and a technician is sent. If the neighbours are dark too, the app waits and asks again every 10 minutes. If the partner is not sure twice, operations see "Needs a decision" and a person decides.

**What independent testing caught.** All three bugs below had passed the builders' own tests, and one reviewer had approved the code each time.
1. A tripped station could wait for ever. The partner truthfully said "No, the power is not back", and the app took that as an area power cut. *Now* it asks about the neighbours.
2. A power cut could hide a failed repair. If the power went while a repair was being checked, a failure afterwards was not counted, and the partner was offered the same swap again. *Now* the case remembers which repair was interrupted.
3. A danger reported while the database was down was forgotten when it came back: the advice and the 112 button disappeared, and no technician was sent. *Now* the advice stays, and the phone sends the report again until the server has it. A repeated command is never applied twice.

**Questions a judge might ask**
1. *What if the partner closes the app?* Then nothing runs. This demo works only while a screen is open. A real service needs a background job and an SMS or a phone call. It is the first item in the README's known limits.
2. *Can this send a technician for a real area power cut?* Yes, if the partner does not answer two messages in a row. We prefer one visit too many to a station nobody looks at.
3. *Where was it wrong live?* Before the database, about half of the requests lost their session when several people used the site at once. In the first check with the database, 0 of 100 did.
4. *Does it hold up with several visitors?* On 31 December 2026 we ran the six demo steps on the live site 5 times on a laptop size and 5 times at 360 px, with 10 other visitors active. All 10 passed without a retry. No visitor lost a session in 1,329 requests. The slowest took 0.87 seconds, and the first request after about 7 quiet minutes took 1.0. This was a browser on one PC, not real phones.
