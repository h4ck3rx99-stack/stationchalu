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
