# Architecture
- `core/` is pure TypeScript: simulator, diagnosis, safety, rerouting, dispatch, gate, state machine.
- `lib/` holds the database, LLM and translations. `app/` holds screens and API routes.
- Readings are a pure function of `(seed, events, time)`, so no background process is needed.
- Every action is an event. Case state is rebuilt from events.
- Only the verification gate closes a case.
- `core/types.ts` holds the shared contracts and one `THRESHOLDS` table. Only the lead changes it.
- Stations are read through `TelemetrySource`, so real data can replace the simulator.
- `SimClock` rebuilds from events. The server supplies the time; the speed setting changes only simulated time.

See [[Decisions]] for reasons and [[Faults]] for the causes.
