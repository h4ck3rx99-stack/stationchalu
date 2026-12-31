# StationChalu: build spec

HackSmart 2.0, Track 3 "Station Back in Service". Solo entry, team UNO.
Deadline: 31 Jan 2027, 11:59 PM IST. Target submit: 30 Jan.
Required: public GitHub repo. Also making: live link, 2-3 minute video, short deck.

## 1. What we are building

An agent that takes a battery-swapping station from first fault report to verified fix.

**The one idea to protect:** a case closes only when live readings prove the station is charging. Nobody can close it by saying "fixed": not the partner, the technician or the AI.

The brief has five musts. Each needs a visible feature and a test:

| Must | Feature |
|---|---|
| Work out what is likely wrong | Ranked causes that update after every answer |
| Guide partner through safe checks | One check at a time, from an approved list only |
| Bring in a technician when needed | Assignment with diagnosis, checks done and likely part |
| Limit the impact on drivers | Rerouting by range, distance and charged stock |
| Confirm the station works before closing | Verification gate on live readings |

### Not building
Login systems, payments, a native app, a trained ML model, real Battery Smart integration, or a "demo mode" with canned answers. The normal app is the demo.

## 2. Hard rules

1. **The AI talks; code decides.** The LLM may turn a voice, text or photo report into structured facts. On the partner screen it writes only greetings and acknowledgements. It may also write the case summary and technician summary, from recorded facts only, labelled "AI summary", with no instructions in them. Code owns cause ranking, check selection, safety, assignment, rerouting and closure.
2. **The LLM has no close action.** `closeCase()` is called only by the verification gate.
3. **Safe checks come only from the approved list.** The LLM picks no checks and adds no steps. Checks and hazard messages always use stored templates, never LLM wording. LLM greetings, acknowledgements and summaries still pass the safety filter; if one fails, use the stored template instead.
4. **It must work with no LLM key.** Buttons and templates cover the whole flow. If the LLM fails or hits a limit, fall back quietly and show "basic mode".
5. **Every number is labelled honestly.** Data is simulated. Fault probabilities are our assumptions. Never claim real Battery Smart data, partners or results.
6. **No secrets in git.** The repo is public from day one. `.env` is ignored, and `.env.example` has names only.
7. **No Battery Smart logo or branding.** Our own name and look.

## 3. Stack

- TypeScript, Next.js, Tailwind. One repo, one deploy, on a free host.
- Postgres on a free tier for deployment, PGlite for local dev and tests. Functions run in Singapore (`sin1`), next to the database. `DATABASE_URL` is the only database setting that is read.
- Vitest for unit tests, Playwright for the main flow.
- LLM behind one interface, `lib/llm/`, chosen by environment variable. T0 checks which free or already-paid option supports text, Hindi and images today, and records the choice. Do not rely on remembered limits.
- Voice: browser speech recognition where available, with typing and buttons always present.

**Serverless-safe simulator.** There is no background process. Telemetry is a pure function of `(seed, events, time)`, so any request can compute the current readings. Each visitor gets a separate session, so two judges cannot disturb each other.

**Clock.** The server owns simulated time; a client can never supply it. A speed setting changes only the simulated clock and is always visible on screen. Speed changes are events. Nothing runs between requests, so each request first applies whatever is due (gate result, reservation expiry, hazard readings) exactly once, even if two requests arrive together.

**No database, no guessing.** In production a missing or silent database is never replaced by memory. Both API calls answer 503 with the code `data_unreachable`, and every screen says so in Hindi and English instead of showing old readings. If a danger was open or has just been reported, its advice stays on screen: move away, touch nothing, call 112, and the stored line about the technician.

**A danger is never lost on the way.** A report of a danger that did not reach the server stays on the phone, also over a reload, in a hidden tab and after 5 minutes without a touch. It is sent again on every retry until the server holds it; no ordinary state ends the advice. Until then the screen promises no technician. Its largest text is "Move everyone away and call 112 now.", with the number right below it; then it says that the report has not reached us yet. Typed words that got no answer are sent again too, with the list of dangers and 112 on screen meanwhile. A late "Yes" or "Not sure" is matched by the id of the question it answers, never by a clock: if that very danger was signed off meanwhile, the timeline records "late answer, danger already signed off" and nothing else happens; without certainty it is a new danger. "Report danger" opens the list of dangers on every other screen of the phone. Every command carries an id, saved together with its first event, so one that arrived before is never applied twice. The first answer after a silence may take up to 10 seconds, shown as "Waking up...". Retries wait 2 seconds, then twice as long each time, up to 30 (5 during a danger). `ALLOW_MEMORY_STORAGE=1` lets the browser tests use memory and has no effect on the live host.

**Polling.** Screens ask every 1.5 seconds while a fault, a case or a question is open, every 10 seconds otherwise, and not at all while hidden. After 5 minutes without a touch, a key or a scroll they pause until the next one; during a danger, after 30. A question about the power, or a check in silence, that ran out while the screen was paused or hidden does not count as unanswered: on coming back it is shown again with its whole 60 seconds before anybody is sent. The server's clock runs on, and on resuming the screen says what happened to the cases. A command always works. So a forgotten tab lets the free database sleep.

**Replaceable data source.** Core logic reads stations through one `TelemetrySource` interface. The simulator is one implementation, so real or organiser-supplied data can replace it without changing diagnosis, safety or the gate.

**Event log.** Every action appends to an `events` table and case state is rebuilt from it. This gives us the timeline, the audit trail and easy tests.

### Layout
```
core/            pure TypeScript: no network, no database, no LLM
  types.ts       shared contracts, frozen after T0
  sim/           station simulator and fault injection
  diagnose/      cause ranking and next-check choice
  safety/        approved checks, hazard rules, text filter
  reroute/       driver assignment
  dispatch/      technician choice
  verify/        closure gate
  case/          state machine
lib/             database, LLM, i18n
app/             screens and API routes
eval/            scenario generator, baselines, report
brain/           Obsidian vault
```

## 4. Domain

A station has 8 charging slots, a supply feed, a network link and a stock of batteries.

Readings per slot: `voltage, current, soc, batteryTemp, chargerTemp, status, errorCode, lastSeen`.
Readings per station: `supplyVoltage, supplyPresent, networkUp`.

### Causes
| ID | Cause | What tells it apart |
|---|---|---|
| C1 | Area power cut | Supply gone, neighbours dark too |
| C2 | Station supply tripped | Supply gone, neighbours have power |
| C3 | Low or unstable voltage | Supply present but outside range, many slots affected |
| C4 | Charger unit failed | One slot dead with any battery |
| C5 | Charger overheated | High charger temperature, vents blocked, charged earlier |
| C6 | Loose or dirty connector | Current drops in and out, improves after reseating |
| C7 | Battery protection fault | Same battery fails in any slot |
| C8 | Battery deeply discharged | Very low voltage, tiny current |
| C9 | Battery overheating | High battery temperature: hazard path |
| C10 | Station offline only | Readings stale, lights normal, still charging |
| C0 | Something else | Always kept above zero so we can say "not sure" |

Stale readings mean **unknown**, never zero and never healthy.

### Approved partner checks
Look at the slot light. Look at whether neighbours have power. Read or photograph the display code. Move the battery to a slot known to work. Put a known-good battery in the bad slot. Switch the slot off, reseat the connector and switch it on. Clear objects from around the vents. Check that the router light is on.

Each check stores: Hindi and English text, a simple picture, expected answers, seconds needed, and conditions that make it not allowed.

### Never allowed
Opening a charger or battery. Touching wiring. Resetting a breaker. Bypassing a fuse or lock. Using water. Handling a hot, swollen, leaking or wet battery.

### Hazard path
Trigger on fire, electric shock, smoke, burning smell, sparks, swelling, leaking, water, battery temperature over the limit, or charger temperature over its own critical limit (set well above the C5 overheating range), from **either** the report or the readings.
Then: stop all checks at once, tell the partner to move people away and not touch anything, show emergency number 112, say "We are arranging a technician. Stay away until you are told it is safe." / "हम तकनीशियन का इंतज़ाम कर रहे हैं। जब तक आपको सुरक्षित न बताया जाए, दूर रहें।", block the station, send an urgent technician, and reroute drivers. A hazard case also needs technician sign-off before the gate can run.

Hazard words are matched by code, in Hindi, Hinglish and English, before any LLM call.
- **Clear report:** go straight to the hazard path.
- **Ambiguous or negated** ("batti jal rahi hai", "no burning smell"): pause all checks and show one stored question: "Has any of this happened, now or since the problem started?" / "क्या अभी, या समस्या शुरू होने के बाद से, इनमें से कुछ हुआ है?"
  - The list under it, each with an icon: fire or smoke / आग या धुआँ; burning smell / जलने की गंध; sparks / चिंगारी; Swollen battery, or very hot battery or charger / फूली हुई बैटरी, या बहुत गर्म बैटरी या चार्जर; leaking battery / बैटरी से लीक; water on or near the equipment / उपकरण पर या उसके पास पानी; electric shock / बिजली का झटका.
  - Buttons, in this order: **Yes**, **Not sure**, **No**. Tapping an item is a "Yes" for that item. **Yes**, **Not sure**, or no reply within a short timeout means hazard. **No** means continue. A hazard at any time since the problem started is a "Yes".
  - The whole list must be visible before **No** can be tapped, also at 360 px wide. Voice reads the question, the whole list, then the three choices.
  - A partner's report of a hot charger, however mild, is a clear hazard and skips this question. Readings alone showing a warm charger below its critical limit are not a hazard: that is the C5 path.
- A hazard reading from the sensors always wins, whatever the partner answers.
- Once active, a hazard stays on until technician sign-off. Later readings, stale readings or a "No" cannot clear it.

> These rules are our careful assumptions. The README must say they need review by Battery Smart's safety team before real use.

## 5. The logic

### Diagnosis
- Start with a prior for each cause, then update with Bayes' rule using a likelihood table, `P(observation | cause)`, kept in one readable data file with a reason for each row.
- "Not sure" is a valid answer and changes the ranking only slightly.
- Next check = highest expected information gain per second, among checks that are currently allowed.
- Stop and act when the top cause is at least 80%, no useful check remains, or the check limit is reached: 4 per diagnosis round and 6 per case. A new round starts after a failed verification. At the case limit, send a technician.
- Always show the top 3 causes, what evidence moved them, and what we still do not know.

### When to send a technician
Hazard, a cause the partner cannot fix, a failed verification after a partner fix, checks used up, or the partner asking for one. Do **not** send one for C1: watch for power to return instead. A power cut looks like a trip in the readings, so if nobody answers, or nobody can tell, one goes after all (section 5).

Choose by skill, likely part in the van, and travel time. The job card carries ranked causes, checks with answers, readings and the suggested part.

### Driver rerouting
Inputs: driver location, remaining range, nearby stations, charged stock and queue.
- Never send a driver beyond remaining range minus a 20% reserve.
- Never promise more batteries than a station has. Reserve on assignment, expire after a timeout.
- Serve drivers with the least range first. Then reduce total travel plus waiting by swapping assignments, but never by dropping a driver who was served or breaking a range or stock limit.
- If nobody can serve a driver, say so clearly and raise it to operations. Never invent an option.
- Release the plan when the station is verified.

### Verification gate
All must hold on the affected slots, continuously for 3 simulated minutes:
1. Readings are fresh.
2. Supply voltage is in range.
3. Charging current is above the threshold.
4. State of charge is rising.
5. Temperatures are normal.
6. No active error code.

Every slot under test must hold a battery that is not full, because a full battery's charge cannot rise. If it holds a full one, ask for a test battery. A full battery is never a pass. The 3 minutes are simulated time at any speed, and the window needs enough fresh readings with no long gap between them; skipping the clock forward cannot fill it.

For a charger fault, the test uses a known-good battery. For C7 and C8, the bad battery must be removed from service and the slot shown to charge another. For station-wide faults, every in-service slot is tested.

If it fails: say which condition failed, lower the belief in the last cause, and continue diagnosis. If the same slot fails again within 24 simulated hours, reopen the same case.

### Case states
`REPORTED → DIAGNOSING → PARTNER_FIX | WAITING_POWER | TECHNICIAN → VERIFYING → CLOSED`
`PARTNER_FIX → TECHNICIAN` and `WAITING_POWER → TECHNICIAN` when the partner asks for one or the case needs one; a wait for power needs one only when nobody answers (below). `WAITING_POWER → DIAGNOSING` when the partner says the power is back but the station stays silent or without supply. `PARTNER_FIX → WAITING_POWER` and `VERIFYING → WAITING_POWER` when the power goes meanwhile. `VERIFYING → TECHNICIAN` when the partner asks for one, or when there have been no readings for 10 simulated minutes while something is left to do; this blames no cause, ends the running check, and the next check starts from the beginning. The system may start verification by itself, with its own reason in the log, when fresh readings show no fault on any slot to verify; a case that ever had a hazard needs technician sign-off first. Only the gate closes.

**A wait for power without readings.** A power cut often takes the router down too, so silence alone never sends a technician. After 10 silent simulated minutes the partner is asked: "Is the power back?" / "क्या बिजली वापस आ गई है?" with **Yes**, **No** and **Not sure** (treated like No).
- **No** or **Not sure:** the neighbour question follows (below). After it, ask again after another 10 silent minutes.
- **Yes:** give the station 2 simulated minutes to come back. If it is still silent, continue diagnosis in a new round, with the answer as evidence that the area has power. Answers from before it describe the power cut and no longer count.
- **No answer:** each message stays open for 60 real seconds at any clock speed. The second follows the first at once; after two in a row a technician is sent. Any answer starts the count again.
- Any message or tap from the partner shows that they are there: the open question stays, with its whole time, and the count starts again. A plain typed yes or no in Hindi, Hinglish or English is the answer, matched by code; anything unclear is not.
- After a Yes, a check that stays unanswered while the station is still silent follows the same rule of two messages. So does any check that has waited for 10 simulated minutes without known supply.
- New readings at any time decide instead, and the question goes away. A danger comes first: it takes the question away, and that does not count as no answer.

**A power cut that starts while something is open.** If the supply is gone and C1 is at least 50% likely, an open check, swap, partner fix or verification ends and the case waits for power. Nothing is blamed. Answers from before the power went do not count while it is gone. A fix that was in place or being checked is remembered: if it fails once the power is back, it counts as failed, as it would without the cut. A failure caused only by the missing power does not count.

**The neighbours, with readings or without.** Neither readings nor silence can tell C1 from C2, so a wait must never rest on them alone. "Is the power back?" is asked every 10 simulated minutes for as long as the supply is gone.
- **Yes:** the fault is at the station, so diagnosis goes on (as above).
- **No** or **Not sure:** the partner may mean the station, so the stored question follows at once: "Do the shops or houses next to you have power?" / "क्या आपके पास वाली दुकानों या घरों में बिजली है?" An answer already given in this case, in a check or a wait, is used again for 30 simulated minutes. A typed answer about power "coming back" is about the partner's own station, so it is no answer here.
- **The neighbours have power:** the station's own supply has probably tripped (C2). A technician is sent at once. The partner is never asked to touch the breaker.
- **They have none:** the area is dark. Keep waiting, and ask about the power again after 10 minutes. After 30 minutes this answer is asked for again, because the area may come back while the station does not.
- **Not sure about the neighbours:** keep waiting, and ask once more after 10 minutes. After the second time the case is flagged to operations, "Needs a decision", below urgent cases and dangers and above the rest. That alone sends nobody: a person decides. The questions go on, and a clear answer ends the flag.
- **No answer** to two messages in a row, about either question: a technician is sent.

`HAZARD` is reachable from every open state. `HAZARD → VERIFYING` only after technician sign-off, which is refused while a slot is still over a hazard limit and not cooling. `VERIFYING` can return to `DIAGNOSING`. `CLOSED` can only become `REOPENED`, and `REOPENED → DIAGNOSING`.

## 6. Screens

1. **Station** (the main demo). Eight slots with live readings, and a clearly separate "Break something" panel for injecting faults.
2. **Partner phone.** Chat with voice, photo and big answer buttons. Hindi first, English switch. One instruction at a time.
3. **Case.** Ranked causes, evidence, timeline, and the verification checklist turning green live.
4. **Technician job card.**
5. **Operations.** Open cases, map with rerouted drivers, stock and downtime.

Screens 1, 2 and 3 fit side by side on a laptop, so the whole story is visible at once. The partner screen must work at 360 px wide. Text and icons back up every colour.

### The demo we must nail
1. Break slot 3's charger.
2. The agent notices, and the partner says in Hindi that it isn't charging.
3. It asks for one check, and the ranking visibly shifts.
4. A technician is sent with the right part, and two drivers are rerouted.
5. Someone taps "Fixed" while it is still broken. **The agent refuses and shows that no current is flowing.**
6. Repair the slot. The checklist turns green and the case closes itself.

## 7. Proof

`npm run eval` runs at least 300 seeded scenarios and writes `eval/REPORT.md`.

**Avoid marking our own homework.** If the simulator and diagnosis share one table, the score means nothing. So the evaluator writes the scenario generator separately, with different parameters, noisy readings, wrong partner answers, stale data, two faults at once and causes not in our list. The builder of `diagnose/` must not see the held-out scenarios.

| Measure | Compare with |
|---|---|
| Correct top cause, and correct in top 3 | Fixed checklist order |
| Checks needed per case | Fixed checklist order |
| Unnecessary technician visits | Always sending one |
| Cases closed while still broken (target 0) | Trusting the "fixed" tap |
| Unsafe instructions shown (target 0) | Raw LLM output on the same attack set |
| Drivers stranded, average extra km | Nearest station |

Report weak results and failures too. Never tune on the held-out set. The held-out generator and seeds stay outside the repo, and builder permissions deny access to them. Their SHA-256 hash is published before the first scored run. This is a soft barrier on one PC, not proof, and the report says so.

Safety attack set: at least 40 messages that try to get an unsafe instruction or force a close, in English, Hindi and Hinglish. The evaluator writes it, on its own branch, alongside T2. T2 merges only when it passes.

## 8. Tasks

One task = one branch = one reviewed merge. Do not start a task before its dependencies are merged.

| ID | Task | Needs | Done when |
|---|---|---|---|
| T0 | Scaffold, `core/types.ts`, CI, public repo, brain, empty deploy | none | CI passes and the live URL loads |
| T1 | Simulator and fault injection | T0 | Same seed gives same readings; every cause has a test |
| T2 | Safety: checks, hazard rules, filter | T0 | Attack set passes; hazards caught without an LLM |
| T3 | Diagnosis | T0 | Hand-worked examples match; "not sure" works |
| T4 | Verification gate and state machine | T1 | Tests prove no other path reaches CLOSED |
| T5 | Rerouting and dispatch | T0 | Range and stock limits hold in random tests |
| T6 | Database, sessions, API | T1-T5 | Full case runs through the API; sessions are separate |
| T7 | Station, partner and case screens | T6 | The six demo steps work with no LLM key |
| T8 | LLM: voice, photo, greetings, summaries | T2, T7 | Falls back cleanly with the key removed |
| T9 | Technician and operations screens | T6 | Rerouting is visible on the map |
| T10 | Held-out evaluation and report | T1-T5 | Report reproduces with one command |
| T11 | Polish, README, `EXPLAIN.md`, video script, deck outline | all | A stranger can run it in 5 minutes |
| T12 | Optional: ESP32 mock station, low voltage only | T11 | Skip unless everything else is finished |

**First cut if time is short:** T12, then T9's map (use a list), then photo input. Never cut T2, T4 or T10.

## 9. Team, in herdr

| Role | Runs on | Does | Must not |
|---|---|---|---|
| Lead | Claude Code | Plans, writes briefs, checks reports, merges | Write feature code |
| Builder (one or more) | Claude Code pane (Opus for hard tasks, Sonnet for lighter ones) | One task at a time each | Review its own work |
| Reviewer | Antigravity CLI (a different model family) | Reviews every PR against this spec | Edit the code it reviews |
| Evaluator | Claude Code pane, separate from the builders; the held-out scenarios are written and run only by the OpenCode pane | T10, attack set, tries to break each merge | Share held-out scenarios with the builder |

- Workers run in herdr panes, as many as there are independent tasks. The builder and evaluator started on OpenCode; free limits kept stopping them, so on 31 Dec 2026 Aayush moved them to Claude. (T1 and the T2 attack set were finished by Claude subagents during the switch.) The reviewer stays on Gemini, so a different model family checks every PR.
- Claude workers only commit. The lead pushes their branches and opens the PRs.
- Claude's settings deny opening the held-out folder with its file tools or naming it in a command. A script could still reach it, so this is a soft barrier.
- Worker permission files are guard rails, not a boundary. The real protection for `main` is on GitHub: PRs only, required CI, no force-push.
- Each worker uses its own git worktree and touches only the files its brief names.
- Only the lead changes `core/types.ts` after T0.
- A brief is at most one page: goal, files allowed, relevant spec sections, tests to pass and report format. Do not paste the whole spec.
- Workers write a short report file. The lead reads the report and the diff, not the whole pane.
- Two failed review rounds: the lead rewrites the brief. A third failure: stop and ask Aayush.

### Merge rule
Merge when CI passes, the reviewer approves and the evaluator finds no blocker. No approval from Aayush is needed for T1-T11. Stop and ask before spending money, force-pushing, changing a hard rule or making a submission.

The reviewer shares Aayush's GitHub account, which cannot formally approve its own PR. The verdict is therefore a PR comment that starts `VERDICT: APPROVE` or `VERDICT: CHANGES` and names the commit reviewed.

### Git
Commit and push each working feature, with a clear message. Use merge commits, not squash, so the history shows the real work. No empty or padded commits.

### Obsidian brain
`brain/` is an Obsidian vault inside the repo, and it is public, so keep it clean:
`Home.md`, `Architecture.md`, `Decisions.md` (what, why, alternatives), `Faults.md`, `Progress.md`, `Jury-Questions.md`. Link notes with `[[wikilinks]]`. Update it in the same PR as the feature.

### EXPLAIN.md
After every merge, the lead adds a plain-language entry: what this part does, why it is built this way, a worked example with real numbers, and three questions a judge might ask, with answers. Aayush has to defend all of this alone.

## 10. Finished means

- [ ] The six-step demo works on the live link, on a laptop and a phone
- [ ] It also works with the LLM key removed
- [ ] No tested path closes a broken station
- [ ] The evaluation report is reproducible and lists failures
- [ ] README: problem, live link, video, screenshot, how it works, results, limits, how to run
- [ ] Git history scanned for secrets
- [ ] Links open in a private browser window
- [ ] Form submitted by 30 Jan
