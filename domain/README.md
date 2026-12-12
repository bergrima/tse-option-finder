# Domain layer

This directory contains the TypeScript market contracts and deterministic
selectors used by the UI. Covered Call, Bull Call Spread, and Conversion
analysis lives in the Python service under `backend/financial_service`.
Protective Put, Hedged Bull Call Spread, and saved-position calculations
currently live in TypeScript.

## Modules

- `market.ts`: normalized market-data types and deterministic option-chain selectors.

## Dependency direction

```text
app/page.tsx  --->  domain/market.ts
      |
      +------> /api/financial-analysis ------> Python financial service
```

For strategies implemented in Python, the TypeScript UI sends normalized market
inputs to the service and maps the returned values to table rows. Keep shared
fees and assumptions synchronized across the two runtimes.

## Adding a strategy

1. Decide which runtime owns the strategy calculation and define a pure analyzer there.
2. Pass all required market data and assumptions through its arguments.
3. Return numbers and domain state only; do not return JSX or callbacks.
4. Let the UI map the result to labels, colors, filters, and user actions.
5. For Python strategies, expose the analyzer through FastAPI `/analyze`.
   Reuse one analyzer whenever a saved opportunity is recalculated.
