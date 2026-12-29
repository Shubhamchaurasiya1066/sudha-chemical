# ERP Audit and Migration Plan

## Completed audit areas

- Reviewed Product Master helpers, inventory locks, purchase, sales, dispatch, opening balance,
  adjustment, and monthly closing APIs.
- Confirmed four-company separation in SCC, SCP, NAG, and NAB.
- Confirmed inventory units are L, KG, MT, and BAG.
- Confirmed CAN and CARBO dispatch handling excludes inventory ledger records.
- Confirmed transaction edits use company, bucket, and source-row locking in the existing routes.
- Confirmed negative physical stock is permitted.
- Confirmed December 2026 is not automatically locked by application code.

## Implementation completed

- Added an additive Product identity migration for purchase orders, sales orders, dispatch orders,
  opening balances, inventory ledger, and monthly closings.
- The migration leaves `product_id` nullable and does not backfill or rewrite historical records.
- Transactional references use `ON DELETE RESTRICT`.
- Added mapped and legacy partial unique indexes for opening balances and monthly closings.
- Added source-level migration safety tests.
- Aligned existing test assertions with the implemented idempotency and pagination behavior.

## Remaining deployment blockers

- The migration has not been executed.
- Live or dedicated-test database schema must be inspected before deployment.
- Existing duplicate opening or closing keys may require manual conflict resolution.
- Existing `product_id` values must not be inferred or backfilled automatically.
- December 2026 remains draft unless a manual lock operation is performed.

## Safe deployment sequence

1. Take a database backup.
2. Run `node src/lib/check-inventory-schema.mjs` against a dedicated read-only connection.
3. Apply `migrations/2026-12-28_smart_product_master.sql`.
4. Apply `migrations/2026-12-28_dispatch_post_idempotency.sql`.
5. Apply `migrations/2026-12-29_inventory_product_identity.sql`.
6. Run application unit tests and lint against the deployed build.
7. Run API integration tests only against a dedicated test database.
8. Verify opening and closing partial unique indexes in PostgreSQL before production traffic.
