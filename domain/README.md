# Domain layer

This directory contains the TypeScript market contracts and deterministic
selectors used by the UI. Financial calculations live in the Python service
under `backend/financial_service`.

## Modules

- `market.ts`: normalized market-data types and deterministic option-chain selectors.

## Dependency direction

```text
app/page.tsx  --->  domain/market.ts
      |
      +------> /api/financial-analysis ------> Python financial service
```

The TypeScript UI must not reimplement financial formulas. It sends normalized
market inputs to the Python service and maps the returned values to table rows.

## Adding a strategy

1. Define a pure analyzer in `backend/financial_service/domain.py`.
2. Pass all required market data and assumptions through its arguments.
3. Return numbers and domain state only; do not return JSX or callbacks.
4. Let the UI map the result to labels, colors, filters, and user actions.
5. Expose it through the FastAPI `/analyze` contract and reuse the same analyzer
   when a saved opportunity is recalculated.
