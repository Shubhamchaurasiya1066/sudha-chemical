# Product Master API enforcement

The purchase order, sales order, dispatch order, opening balance, and inventory adjustment write routes resolve submitted product names with `resolveActiveProductName` inside their existing PostgreSQL transaction. Canonical names and active approved aliases are matched through `normalizeProductName` and `resolveProductIdentity` from `src/lib/product-master.mjs`; writes store the Product Master canonical display name in the existing `item_name` column.

Create requests reject missing, unknown, inactive, and conflicting product identities. Transaction routes do not create Product Master products or merge identities.

For updates, a submitted product name that is byte-for-byte equal after the route's existing trim behavior to the locked historical value (or its transaction snapshot, where bucket locks must be taken first) is preserved as-is. That allows edits to other fields on unmapped historical records without silently renaming them. A changed product name must resolve to an active Product Master product. This does not backfill Product Master IDs or rewrite historical inventory ledger rows.

Idempotent create requests hash the original submitted payload and claim the request key inside the existing transaction. The winning action resolves the product before its writes; same-key/same-payload replays return the originally stored response without repeating resolution or writes, and a changed payload remains a conflict.
