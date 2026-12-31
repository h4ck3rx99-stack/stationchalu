# StationChalu

Takes a battery-swapping station from a fault report to a verified fix.

All data in this app is simulated and labelled so. It does not use real Battery Smart data, results or branding.

The safety rules, thresholds and probabilities in this repo are our own careful assumptions. They need review by Battery Smart's safety team before any real-world use.

## Development

Requires Node 24 and npm.

```bash
npm ci
npm run dev
```

Checks:

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
```

`npm start` runs the production build, which refuses to keep sessions in memory by accident. Set `DATABASE_URL`, or `ALLOW_MEMORY_STORAGE=1` on your own computer. The second one is ignored on Vercel.

## Known limits

This is a demo on simulated data. We know about these limits and accept them for now.

| Limit | What a real service would do |
|---|---|
| **The app only works while a screen is open.** If every screen is closed or paused, an unanswered question never sends a technician. | A background job that keeps time for every open case, plus an SMS or a phone call to the partner |
| A danger reported on one device can take up to 10 seconds to appear on another screen that has nothing open | Push messages |
| The server cannot tell the partner's phone from another screen of the same session, and there are no logins | Accounts for partners, technicians and operations |
| A partner who keeps tapping without answering the power question can delay the technician | A total time limit for each question |
| With two faults at once, a hot charger waiting for its vents to be cleared while the power is out gets no reminder. The step stays on the partner's screen. | The same two messages that an open check gets |
| If the partner wrongly says that the neighbours have no power, a tripped station is treated as an area power cut | Compare with nearby stations or the power company's outage data |
| A danger report that could not be sent is kept and sent again, but only in the tab where it was made. Closing that tab loses it. | An app that keeps unsent reports on the phone, and an SMS as a second way |
| If someone resets the demo in one tab while another tab is offline with an unsent "Yes" to the danger question, that old "Yes" starts a danger in the new session. We prefer a false alarm to a lost one. | Accounts and one record for each station |
| A "Yes" to a danger question that a technician has already signed off is only written in the case log. The partner sees the station's status, with no line that explains it. | A short note on the partner's screen |
| An offline "No" to the danger question is not kept, so the question can run out and count as a danger | Keep the "No" with the time the server showed the question |
| Taps in the first second after the danger list opens are ignored without a message. This stops a double tap from choosing an item. | Show that the list is not ready yet |
| After "Needs a decision", operations has no button to record the decision. Staff call the partner, who can ask for a technician on the phone. | A decision button with a reason and a name |
| A technician called that way may arrive for the wrong cause ("area power cut" or "station offline") and may not be able to fix a tripped supply | Let operations choose the skill that is needed |
| At the neighbours question, "yes" or "there is power" always means the neighbours, even if the partner meant their own station. Some other typed answers are not understood, and the buttons are needed. | Better language understanding, checked before use |
| The Hindi was checked by a model, not yet by a person | A review by partners |
