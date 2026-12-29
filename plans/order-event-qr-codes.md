# One event QR per order in Account > View Orders

## Outcome and agreed scope

Store one stable PNG in MySQL for each paid order, or completed free order, that has at least one `event_order_items` row. Generate it automatically **after settlement commits**, including for existing qualifying orders, regardless of event date. QR failures must not change payment status, trigger another charge, or require the buyer to visit the page. A mixed order gets one QR across all its events; a membership-only order gets none. The QR encodes an opaque token, not a receipt, item list, account identifier, or URL that changes state.

Show **all of the signed-in buyer's orders**, newest first. Show an inline thumbnail that opens full size for eligible rows, and “Preparing QR” while the PNG is being generated. Scanning, public token lookup, staff roles, redemption counters, and check-in are **out of scope**. This supersedes the earlier per-unit ticket proposal. Do not change `product_orders`, the cart, or payment behavior to add QR fields.

## Current state

- `datastore\Schema\BackendSchema.mysql.sql` already separates `event_order_items` from `membership_order_items`; their parent is `product_orders`. Migration `017_split_order_items.mysql.sql` supports legacy installations where the parent is `commerce_orders`. Those layouts also differ in status, currency, and creation timestamp column names.
- `backend\Utilities\OrderService.js` settles confirmed free orders and verified paid captures. In the paid path, `settle()` runs **before** the `paid` update in the same transaction. Use committed header state as the issuance signal, not order creation, a browser return, or a call to `settle()` on its own.
- `backend\Routes\CommerceRoutes.js` has authenticated, owner-scoped detail by order ID, not an order-history list. `frontend\src\Components\AccountAccess\AccountDashboard.jsx` has a **View Orders** label with its destination commented out. `frontend\src\App.jsx` has no corresponding child route. `OrderConfirmation.jsx` renders a single receipt, not a history table.
- No QR encoder or QR storage is present. `backend\Jobs\ReconcilePayments.js` provides a precedent for standalone bounded jobs, but QR generation must not depend on PayPal configuration or run inside payment reconciliation.

## Implementation sequence

### 1. Add QR storage and define eligibility

- Add `order_event_qr_codes` to the fresh schema and add migration `029_order_event_qr_codes.mysql.sql` after `028`. Use `order_id` as the primary key and FK with the parent ID's exact type and collation. Derive the actual parent from the `event_order_items.order_id` FK, as in migration 017. For new queries centralize the small, allowlisted mapping between the two known header layouts; fail explicitly on unknown layouts.
- Store `token_hash BINARY(32)` with a unique index, `qr_png BLOB`, and generation metadata: state, attempt count, next retry, creation/generated timestamps, and a non-sensitive failure code. Pending/retry records have no published PNG or hash. A ready row must contain both. Keep a ready credential immutable across reruns. No image column on either items table.
- Share one eligibility predicate between generation and access: **(`paid` with confirmed payment, or `completed` with payment method `none`) AND `EXISTS` an event order line**. Use `EXISTS`, not an item join that duplicates headers. The token associates with event items through `QR -> order_id -> event_order_items`, never through the combined receipt, which includes memberships.

### 2. Generate after commit and backfill without blocking checkout

- Add a QR service (e.g. `backend\Utilities\OrderEventQr.js`) and a standalone job (`backend\Jobs\GenerateOrderEventQrs.js`) with a package script, a vetted local PNG encoder such as `qrcode`, and the backend lockfile change. No external QR service. Generate 32 cryptographically random bytes; encode a versioned opaque payload such as `evtqr:v1:<base64url-token>`. Store the hash for future indexed lookup and the rendered PNG for redisplay. The PNG itself is sensitive; never log it or its payload.
- Use the same bounded worker for new and historical orders. Discover committed eligible orders missing a QR, insert pending rows idempotently, and process due rows in bounded batches. Traverse history with stable keyset pagination; do not filter out past events or allow one failing order to starve later ones. Rendering can occur outside a database lock.
- Before publishing, recheck current eligibility and state in a short transaction with consistent parent/QR lock ordering. Persist the hash, PNG and ready state together. If another worker already published, discard the candidate without replacing the stored code. An interrupted attempt is retryable; on render/storage errors retain eligibility, log only safe diagnostics, use bounded backoff and provide operator retry. A refunded/reversed order is not served even if its PNG was generated earlier.
- Document and configure a recurring worker invocation in deployment; a manually runnable script alone does not deliver automatic issuance. Provide a bounded backfill invocation and counts for eligible/missing, ready, retrying, and failed. Run discovery again after a restart; never settle, charge, or mutate an order as part of QR generation.

### 3. Add buyer-scoped history and image APIs

- Extend `backend\Routes\CommerceRoutes.js` and the order read service with `GET /account/commerce/orders?cursor=...&limit=...`. Use authenticated `request.principal.id` as the owner. Return a bounded, newest-first page ordered by creation timestamp and ID, a next cursor, and summary fields: order ID, creation date, status, amount/currency, QR display state. Include orders of every status, including membership-only. Do not include PNG bytes, tokens, token hashes, or membership details in the QR metadata.
- Add `GET /account/commerce/orders/:id/event-qr.png`. Return the stored bytes as `image/png` with `Cache-Control: private, no-store` only when owned, currently eligible, and ready. Reject unauthenticated access; use the same not-found response for absent, other-owner, or ineligible orders. Reads never generate, redeem, or mutate a QR. A temporary generation failure is distinguishable from an ineligible order; do not show “Preparing” indefinitely after a terminal generation error.
- Read eligibility and bytes consistently when serving the image. A refund or reversal hides the image on subsequent reads; an image already downloaded cannot be recalled. A future redemption feature must revalidate current state, not trust possession of a PNG.

### 4. Build the View Orders table

- Enable the existing dashboard link and add the `viewOrders` child route in `frontend\src\App.jsx`. Implement `frontend\src\Components\AccountAccess\ViewOrders.jsx` using the account-page style and existing credentialed commerce requests. The dashboard email must never authorize the query. Do not display another user's page under a misleading URL, even for an administrator. Verify the buyer-only history is reachable by eligible purchasing accounts without widening permissions on other account-management pages.
- Show order ID, date, status, total/currency, and **Event QR**. Ready: lazy-load an owner-authenticated PNG thumbnail with an accessible label; activating it opens the same PNG full size in a keyboard-accessible dialog. Use the existing backend URL builder for image requests; do not put bearer tokens in URLs or browser storage. Preparing: show the agreed label and refresh visible pending rows with bounded polling or a refresh action. Ineligible: show an em dash or “Not applicable.” Failed: show a clear unavailable/error state.
- Handle empty history, pagination, expired sessions, image/list failures, and small screens. Clear images and pending requests on account change or logout. Do not add a camera, redemption button, or public lookup page.

### 5. Verify and roll out

| Case | Acceptance criterion |
|---|---|
| Pure event, mixed, and multi-event purchases | Exactly one stored, decodable PNG per eligible order, even with multiple quantities/events. A decoded token maps to precisely the order's event lines; no membership, buyer, or payment information is encoded. |
| Membership only or unsettled/invalid order | Listed, but no usable QR. Cover pending, failed, cancelled, expired, refunded, and reversed states as well as successful paid and completed-free orders. |
| Retry, concurrency and backfill | Rendering failure does not alter a settled order. Worker retries, restarts, overlapping workers, and rerunning backfill leave one ready row with identical image bytes and token hash. An older eligible order is covered even if the buyer never logs in. |
| Ownership and status changes | Anonymous and cross-account requests cannot retrieve another buyer's history/image. A refund before publication prevents exposure; a refund after publication suppresses future reads. |
| Schema and user experience | Exercise migration 029 on both supported parent layouts and on a fresh install in private MySQL. Check stable pagination, thumbnail/full-size behavior, pending-to-ready refresh, and account switching in browser tests. |

Roll out schema first, then the backend/worker and the View Orders UI. Rehearse on a copy, monitor the generation backlog, and compare the number of distinct eligible orders with ready QR rows before considering backfill complete. Validation should use backend unit tests, targeted MySQL integration tests (`backend\Tests`), and frontend Playwright coverage (`frontend\Tests`). No live database changes are part of this plan.
