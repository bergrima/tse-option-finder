# Code quality and maintainability review

Reviewed against `789ca5a` on 2026-12-15. The cleanup is applied in the working tree; this document distinguishes removed code from intentionally retained behavior.

## Scope and evidence

- Traced 110 TypeScript/JavaScript source and test files from 19 application, framework, extension, configuration and CLI entrypoints. After cleanup, the import graph contains no unreachable production modules. Framework routes and manifest-injected extension scripts were treated as entrypoints, not mistaken for unused files.
- Checked Python service imports, FastAPI route registrations, financial models, shared fees and tests. Every market-data proxy route has an active frontend caller. D1/R2 bindings are unset; there are no database queries to remove.
- Checked named exports, local identifiers, UI callsites, stylesheet class consumers, package imports, CSS imports, framework peer dependencies, command files, packaging allowlists and workflow entrypoints.
- Static reachability is evidence, not proof about arbitrary external consumers. Removed files were internal and unreferenced by the repository. No saved-position records or browser storage entries were deleted.

## Findings and completed changes

| Finding and location | Change | Estimated impact | Deletion/refactor risk and mitigation |
| --- | --- | --- | --- |
| Abandoned `scripts/windows-launch-preflight.mjs` | Deleted the 76-line script. The maintained bootstrap/updater already performs ownership, lock and readiness checks. | Low runtime impact; removes a misleading second launch path. | Low: no command, source, workflow or documentation caller remains. External users directly invoking this undocumented script must use `Start.cmd`. |
| Unused `useTableColumnFilters` and `FilterableColumn` in `components/strategy-table-ui.tsx` | Deleted both and their unused imports. The active tables use `useSymbolColumnFilters`. | Removes an alternate, untested filtering implementation. | Low: no callsites. Active filter parsing, summaries and symbol isolation remain. |
| Internally used functions unnecessarily exported | Made `ColumnFilterInput` and `strategyPayoffAt` private to their modules. | Smaller module interfaces; reduces accidental coupling. | Low: both functions remain in use; no outside imports existed. Test-facing domain exports were retained. |
| Duplicate call/put column label objects | Removed the identical `callChainColumnLabels` alias. All chain/Long Call tables use one label map. | One place to maintain labels, with identical displayed text. | Low: compared the previous label values; no financial or sorting change. |
| Four implementations of table panning | Consolidated into `components/table-horizontal-controls.tsx`. | Removes repeated DOM scrolling and accessibility markup. | Low: retained 350px steps for existing compact controls and viewport-relative steps for the main tables; retained refs, IDs and responsive classes. |
| Three extension-connection lifecycle effects | Consolidated into `hooks/use-rivas-connection.ts`. | One mount/unmount-safe connection implementation. | Medium: Conversion must check collateral capabilities. Its `true` flag is retained. Live quote verification, clipboard fallback, collateral selection and final order handling remain separate. |
| Duplicate Persian/Arabic numeric normalization | Added shared helpers in `lib/format.ts`; position forms, Protective Put and grouped strategy inputs use them. | One parser/normalizer to maintain. | Medium: preserves signed values, grouping, decimal separators, empty-string-to-zero and invalid-input-to-NaN semantics. Protective Put retains its own nonfinite-to-zero fallback. Added regression tests. |
| Duplicate asset-kind unions and position-label aliases | Financial API and quote route reference the market contract; position validation/labels use `POSITION_STRATEGIES` directly. | Prevents type/label drift. | Low: the saved-position asset subset still deliberately excludes commodity ETFs. Persisted strategy keys are unchanged. |
| Repeated underlying-quote API requests across callers | Added a bounded, keyed cache using the existing server response-cache implementation. Same-symbol concurrent callers share one three-source snapshot for 500ms. | Up to three upstream requests per duplicate caller are avoided within the cache window. No benefit is claimed for isolated one-second polls. | Medium: keys isolate symbols, cache is bounded to 100 keys, failed responses are not cached, and cached timestamps remain unchanged. Live limits and instrument thresholds are still fetched for each new snapshot. Added endpoint and eviction tests. |
| Oversized main-page presentation code | Extracted `StrategiesView` and table controls into focused components. | Reduces main-page responsibilities without moving financial logic. | Low: strategy selection callbacks and existing presentation styles remain. |
| Orphan opportunity-report snapshot pipeline in `app/page.tsx` | Removed the `MarkedOpportunity` snapshot type, five payload builders, shadow-cache reads/writes and unnecessary memo dependencies. Mark persistence is now a focused hook plus pure storage helpers. | Removes dead serialization and an unconsumed second representation of starred opportunities. | Medium: active starred-ID keys and change events are preserved. Old snapshot storage is left untouched for recovery; positions are untouched. Added preservation tests. |
| Obsolete report/control CSS | Removed 45 unused rules, plus residual dead report selectors, for retired report screens, sort-priority controls and unused decorations. | About 185 stylesheet lines removed; less styling debt. | Low/medium: inspected class consumers before removal. Dynamic payoff/moneyness classes, active marked rows, dark-mode groups and generic browser-print styling remain. |
| Unused shadcn CLI dependency | Removed `shadcn`, its unused CSS import and lockfile entries. No supplied custom variants, accordion animations or scroll-fade utilities are used by the app. | 259 installed packages pruned; package records in the lockfile drop from 679 to 416. Remaining versions were not upgraded. | Medium: generated UI components remain. Base UI, Tailwind, class utilities and framework peers remain. Typecheck, lint, dependency installation and production builds validate the removal. |
| Abandoned `components.json` | Deleted generator-only configuration and its packaging allowlist/test entries after removing the unused CLI. | Removes disconnected tooling configuration. | Low runtime risk: future use of the shadcn generator would require reinitializing its configuration. |
| Stale README printing claim and duplicate Python import | Updated the description to the active starred-row behavior; consolidated FastAPI imports. | Documentation accuracy and minor source simplification. | Low: no endpoint or browser-print behavior removed. |
| Reused packaging stages could retain deleted source files | Added source-snapshot synchronization: absent working-tree files are skipped, and formerly tracked staging files are removed before copying the current source. | Prevents removed code from reappearing in a packaged build and avoids ENOENT on uncommitted source deletions. | Medium: cleanup is nonrecursive, all target paths are validated inside the generated staging directory before mutation, and runtime caches/settings are not part of the old source index. Added cache-preservation and traversal tests. |

## High-risk removals deliberately rejected

| Candidate | Why it remains | Risk if deleted |
| --- | --- | --- |
| Saved-position migrations, legacy entry modes and restore validation | Existing users can have older position records and backups. These paths are exercised by ledger/position tests. | Loss of access to saved financial data or incorrect valuation. |
| Bull-call response reconciliation in `lib/financial-api.ts` | The Python service can be deployed separately through `FINANCIAL_API_URL`; the frontend has explicit tests for older responses. | Incorrect maximum loss/return when an independently deployed backend is older. |
| FastAPI market proxies and frontend fallback | All six proxy paths have callers; local Python and direct TSETMC access are distinct failure paths. | Breaks market data when one transport is unavailable. |
| Rivas extension scripts, order validation and collateral-specific code | Manifest-driven entrypoints and financial safeguards; ordinary import counts are insufficient to establish deadness. | Wrong symbol, side, quantity or collateral preparation. |
| React/RSC plugins, `react-server-dom-webpack`, Wrangler and Cloudflare packages | Framework peers, build tools or supported hosting entrypoints, despite few direct app imports. | Build, rendering or hosted deployment failure. |
| All five remaining `components/ui` modules | Button, Badge, Input, NativeSelect and Table have active application consumers. | Removes visible controls. No whole unused UI component module remains to delete. |
| Separate client and server response caches | Browser cancellation/consumer isolation differs from server response-body coalescing. | A forced generic abstraction could cancel shared requests or lose response bodies. |
| The remaining large financial views and `lib/positions.ts` | These contain live strategy orchestration, forms and settlement rules, not abandoned features. This pass removes proven dead branches and extracts low-risk shared presentation/state. | A broad rewrite of financial behavior needs a separately scoped migration and parity review. |

## Validation

- TypeScript checking and lint passed.
- All 72 frontend/Node tests passed, including updater rollback/interruption, extension/order safeguards, financial calculations and the new cache/storage/parser regressions.
- After the packaging synchronization fix, all six portable-preparation tests passed, including the additional source-deletion/cache-preservation regression.
- All 29 Python tests passed.
- Local production build passed after synchronizing the lockfile from cached packages.
- Cloudflare hosting build also passed.
- Restarted the managed local production app; the dashboard and financial API proxy both returned HTTP 200.
- An isolated browser loaded the option chain and extracted strategy menu, rendered Covered Call results, and verified mark/unmark behavior. The test mark was undone. No broker order was submitted. A verification screenshot is saved locally at `outputs/maintenance-review.jpg`.

## Remaining structural debt

`app/page.tsx` is reduced from 3,327 to 3,016 lines, but still owns three substantial financial views. The next refactor should move each view and its typed column definitions together, with shared table infrastructure as a separate module. Likewise, `positions-monitor.tsx` can be split by editor, history, chart and polling responsibilities. These are active features; deleting them is not a safe debt reduction. Keep stored-position migrations and settlement parity tests as gates for those moves.

This is a repository-wide review with targeted safe removals, not a claim that static analysis proves the absence of all future dead code or financial bugs.
