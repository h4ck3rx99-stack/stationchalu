# Architecture
- `core/` is pure TypeScript: simulator, diagnosis, safety, rerouting, dispatch, gate, state machine.
- `lib/` holds the database, LLM and translations. `app/` holds screens and API routes.
- Readings are a pure function of `(seed, events, time)`, so no background process is needed.
- Every action is an event. Case state is rebuilt from events.
- Only the verification gate closes a case.

See [[Decisions]] for reasons and [[Faults]] for the causes.
