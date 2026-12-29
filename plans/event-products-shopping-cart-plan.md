# Event Products shopping cart plan

## Goal and confirmed scope

Enable signed-in buyers to add Event View products to one persistent cart, see total quantity on the header icon, manage items in a polished drawer/full page, and continue to checkout.

Confirmed with the user:
- Signed-in accounts only; any authenticated account can buy non-member products. Member products still require an exact "Member" entry in the verified JWT account_roles array and the current database Member role.
- Badge counts total quantities, not distinct lines: 2 tickets + 3 meals = 5.
- Provide a full cart page plus a compact drawer opened from the header.
- Member products remain assigned to an owned eligible registered person: auto-select the only eligible person, otherwise require a choice.
- Extend existing checkout data/stock handling for both product types and reuse PayPal.
- Include genuine no-payment completion for zero-total orders. Waive the payment fee when merchandise after discount is zero.
- After Add, update the badge and show an Added message; do not automatically open the drawer.

Source implementation and validation are complete. Application migration 008 was subsequently applied after explicit user approval, verified backup, and restore/rehearsal. No commit, application deployment, or payment-setting change was performed. The prior template plan is preserved in files\previous-event-template-plan.md; the older commerce plans and deferred tasks remain unchanged.

## Pre-implementation baseline and reuse

| Area | Current code | Required extension |
|---|---|---|
| Event Products | EventProducts.jsx shows picture, name, price, date and local count, but no Add action. | Restore authenticated purchase actions without undoing recent spacing/image/typography fixes. |
| Header | NavigationBar.jsx has a cart link but no count; visibility depends on display identity including first_name. | Read verified shared cart state independently of display-name availability. |
| Shared state | CommerceContext is created inside MemberCommerceRoutes.jsx below the header. ShoppingArea.jsx also holds a separate cart copy. | App-level provider and signed-in buyer guard; one accepted snapshot for all surfaces. |
| Cart | CommerceStore.js provides account ownership, versioned mutations, 1-99 quantities and a 50-line maximum. | Keep those protections while supporting typed non-member products and appropriate recipient rules. |
| Schema | Cart/order items and reservations reference only member_products; member_id is mandatory. | Preserve existing rows/foreign keys and add constrained non-member references. |
| Checkout | OrderService.js reserves/snapshots/settles member stock and verifies PayPal. | Carry typed products through every stage, not only cart insertion. |
| Free items | CommerceMoney.js and schema reject zero order totals; enabled fixed fees can make free merchandise payable. | Waive the payment fee for a zero merchandise balance and complete without PayPal. |
| Product editing | MemberProductWrites.js protects reserved stock only for member products. | Extend the same invariant to non-member reservations. |

Read evidence: backend\Utilities\CommerceStore.js, OrderService.js, CommerceMoney.js, MemberProductWrites.js; backend\Middlewares\CommerceAuthorization.js; backend\Routes\CommerceRoutes.js; backend\Services\PayPalClient.js; datastore\Schema\BackendSchema.mysql.sql; frontend\src\Utilities\CommerceApi.js; App.jsx; NavigationBar.jsx; EventProducts.jsx; ShoppingArea.jsx; ShoppingCheckout.jsx; OrderConfirmation.jsx; MemberCommerceRoutes.jsx; Popup.jsx and corresponding existing tests.

## Proposed user experience

**Event products:** Keep five equal display columns and the borderless picture first, with name/price on the same baseline. Put purchase controls in a compact action row below the fields, avoiding narrower display columns. Add to cart uses the current quantity; member assignment uses the existing accessible popup only when more than one eligible person exists. Guests see Sign in to add with a safe return to the event.

**Header badge:** Keep cart -> person/name -> red logout. Overlay a small high-contrast exact quantity badge without shifting the account controls. Hide the badge at zero, not the signed-in cart icon. Announce an accessible count such as "Shopping cart, 5 items". Authentication and count come from the server; a load failure must not masquerade as a zero cart.

**Drawer:** Right-side modal on desktop, viewport-fitting on mobile. Include title/count, event-grouped compact lines, pictures, quantity/remove controls, subtotal, View cart and Review checkout. Support Escape, close, trapped/restored focus and background-scroll cleanup. Open only by an explicit user action.

**Full cart page:** "Your shopping cart" with event-grouped lines on the left and a sticky summary below the fixed header on the right; stack on mobile. Each line shows picture, name, audience, member recipient where applicable, unit price, quantity and line total. Reuse the site's dark/neutral palette, restrained orange actions and existing icons. Do not add black frames around product pictures.

**States:** Loading, empty, saved, failed, unavailable-stock and pending-order states are distinct. Invalid lines remain removable. Preserve account carts across logout, but immediately clear all client-visible cart data. Show server-priced merchandise subtotal in the cart; calculate coupon/fee totals at checkout rather than guessing locally.

**Checkout:** Keep current coupon review and routes. Positive totals use Pay with PayPal. Zero totals show the waived fee and Complete free order, followed by Order confirmed / No payment required with a persisted order ID. No browser redirect or client calculation can independently establish completion.

## Architecture and contracts

1. Reuse /account/commerce/context, /cart, /cart/items, /checkout/quote, /checkout and /orders endpoints, plus the existing public/non-public catalog endpoints. Generalize buyer endpoints without weakening Member or administrator gates.
2. Add body: { productKind: "member" | "non-member", productId, memberId?, quantity, version }. PATCH/DELETE use owned line IDs and expected cart versions. Preserve documented compatibility for old member-only requests without productKind; reject unknown kinds.
3. Keep product_id as the existing member-product reference. Add nullable non_member_product_id to cart/order/reservation rows with an exactly-one-product CHECK and real foreign keys. Member lines require member_id; non-member lines prohibit it.
4. Retain member cart-line uniqueness and add unique (cart_id, non_member_product_id). Reservations need a surrogate key because the existing (order_id, product_id) primary key cannot contain NULL; add separate unique order/typed-product constraints and stock indexes.
5. Use (kind,id) in grouping, locks, quote hashes, immutable snapshots, stock settlement and provider SKUs. Equal numeric IDs in different catalogs are never interchangeable.
6. Add a separate authenticated-buyer lookup/server context; retain current-role checks for protected products. A signed-in non-member may use public products without being assigned a fabricated member record.
7. Member ownership/category checks apply consistently at add, quote and pre-capture. NULL target means no category restriction among owned registered members. The current capture predicate does not implement this NULL-target rule; reconcile it during the checkout integration.
8. One persisted cart per account across events. Merge only the same kind/id/recipient and enforce aggregate inventory and the existing 1-99/50-line limits. Adding does not reserve stock; checkout does.
9. Shared context exposes status/error/loading, server eligibility, members, full cart/version/count, refresh/mutation methods, session clearing and drawer control. Reuse the cart already loaded by context on the backend to avoid separate duplicate bootstrap queries.
10. Serialize mutations and accept only current-session, non-stale server snapshots. Refresh on navigation/focus and cross-tab invalidation. No credentials or cart/member contents in cross-tab storage. Conflicts or uncertain writes trigger refresh/review, not blind additive retries.
11. Integer-cent quote arithmetic remains authoritative. A zero merchandise balance after coupons has zero payment fee. Positive balances retain existing configured fee behavior. The server determines the branch from the locked current quote.
12. Free completion is one transaction: revalidate quote/eligibility/stock/coupon; record order and immutable lines; consume stock/coupon usage; reconcile purchased cart quantities; advance cart version. Failures roll back all effects. Account/idempotency-key uniqueness prevents duplicate completion.
13. Add payment_method=none and terminal status=completed for no-payment orders, with total=0 and no PayPal IDs. Historical orders default to payment_method=paypal; provider-backed orders retain total>0. Recognize completed in all pending/final/recovery queries and UI.
14. Free completion works with PayPal unavailable and never calls the provider. Direct capture/cancel/recovery for a completed free order returns its terminal state without provider access. Paid transport/authentication/webhook verification stay unchanged; only typed SKU mapping and positive-total guards are adapted.
15. Preserve pending-order protection and later cart additions: settle/remove only purchased quantities. Never release reservations on uncertain paid outcomes or fake a capture ID for free completion.
16. Scope errors explicitly: 400 invalid input, 401 invalid/missing session, 403 authorization/CSRF, 404 unavailable owned resources, 409 version/stock/eligibility conflicts, and explicit server/provider unavailability. Do not turn failed loading into success-shaped empty data.

## Approach selection and risk

Three candidate decompositions were evaluated using dependency clarity 25%, testability 25%, risk mitigation 20%, bounded scope 15% and existing-pattern fit 15%:
- Bottom-up storage then services/UI: 0.88; strong integrity but authorization/free-order risks emerge later.
- UI-first local cart then backend adaptation: 0.69; duplicates state and conceals incompatible checkout assumptions.
- Risk-first extension of existing contracts, chosen: 0.95; prove typed products, authorization and free settlement before wiring UI.

Do not build another cart, replace the product tables, remove foreign keys, add Redux or add another payment provider. Reuse existing transactions, request helpers, popups, currency formatting, action icons and tests.

Overall risk is high: buyer authorization, product references, inventory and order completion change together. The tasks below keep tests with their implementation. No multi-agent workflow is required. Split a task and update its dependencies if its implementation grows beyond a bounded unit.

## Completed implementation work breakdown

### 1. Extending mixed-product and free-order storage

ID: `cart-schema`. Risk: high. Dependencies: none.

Add constrained non-member product references to existing cart/order/reservation tables and explicit no-payment order completion. Update all migration fixtures and the consolidated schema.

Owned files:
- `datastore\Migrations\008_event_product_cart.mysql.sql (new)`
- `datastore\Schema\BackendSchema.mysql.sql`
- `backend\Tests\CommerceSchema.integration.js`
- `backend\Tests\CommerceFixtures.js`
- `backend\Tests\Events.integration.js`
- `backend\Tests\NonMemberProducts.integration.js`

Acceptance criteria:
- 1.1 [functional/integration] Fresh installs and upgraded databases support both product kinds and free orders without replacing existing member product, cart, item or order IDs.
- 1.2 [defensive] Preserve populated legacy carts, pending/paid orders, reservations and business values; verify fresh-versus-migrated schema parity.
- 1.3 [defensive] Enforce exactly one product reference. Member cart/order lines require a registered member; non-member lines prohibit a recipient. Retain both product foreign keys and separate unique line constraints.
- 1.4 [defensive] Replace the reservation composite primary key with a surrogate key plus unique order/member-product and order/non-member-product keys. Historical orders default to PayPal; only completed no-payment orders may have zero total.

Tests: Extend CommerceSchema.integration.js with populated pre-008 upgrades, invalid references and colliding product IDs; run existing BackendSchema.integration.js.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 2. Generalizing account-owned carts and eligibility

ID: `cart-domain`. Risk: high. Dependencies: `cart-schema`.

Separate authenticated buyer identity from Member authorization. Centralize trusted product-kind mapping, eligibility and stock access for cart and checkout. Generalize cart reads, merges, availability and reserved-stock editing protection.

Owned files:
- `backend\Utilities\CommerceStore.js`
- `backend\Utilities\ProductCommerce.js (new)`
- `backend\Utilities\MemberProductWrites.js`
- `backend\Tests\Commerce.integration.js`
- `backend\Tests\ProductCommerce.test.js (new)`
- `backend\Tests\MemberProductWrites.test.js`

Acceptance criteria:
- 2.1 [functional/integration] Any signed-in account can add non-member products; member products require the exact Member claim, current database Member role and an owned eligible person. Merge only the same product kind/id/recipient.
- 2.2 [defensive] Keep quantities 1-99 and the existing 50-line bound; enforce combined quantities and aggregate stock across recipients. Stale cart versions return 409 and roll back.
- 2.3 [defensive] Use (kind,id) throughout stock aggregation and deterministic product locking; overlapping member/non-member IDs cannot collide. Protect non-member reserved inventory in admin edits too.
- 2.4 [defensive] Reject missing, draft, retired, unpublished and ineligible products; preserve unrestricted NULL targets. Keep invalid lines removable and do not leak protected active-cart product details after Member authorization is lost.

Tests: Extend Commerce.integration.js for mixed carts, ownership, category/role changes, same numeric IDs, merge/limit boundaries and stock conflicts; cover shared eligibility and reserved-stock edits.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 3. Exposing signed-in buyer cart contracts

ID: `cart-api`. Risk: high. Dependencies: `cart-domain`.

Reuse current routes, verified JWT principal, account/email checks and Origin/CSRF protection. Generalize buyer endpoints while retaining the separate Member catalog and administrator gates.

Owned files:
- `backend\Middlewares\CommerceAuthorization.js`
- `backend\Routes\CommerceRoutes.js`
- `backend\Tests\CommerceAccess.integration.js`

Acceptance criteria:
- 3.1 [functional/integration] Context returns normalized cart, quantity count, version, buyer eligibility and owned eligible members. Add accepts typed identity and quantity; update/remove operate on owned cart line IDs.
- 3.2 [defensive] Never accept client-provided account identity, role, price or total. Unknown product kinds and inconsistent recipients are errors; document omitted-kind compatibility for existing member-only requests.
- 3.3 [defensive] Missing/invalid/expired tokens return 401; forbidden membership or CSRF/Origin failures return 403; missing owned resources return 404; concurrent changes return 409.
- 3.4 [defensive] Keep anonymous non-member catalog reads, exact Member JWT array/current-role checks for protected products, and admin-only settings. Prevent cross-account line/order access.

Tests: Extend CommerceAccess.integration.js with guest/non-member/member/admin matrices, forged kind/recipient, stale roles, CSRF, ownership and mixed/free checkout entry.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 4. Calculating free-order totals and fee waivers

ID: `cart-pricing`. Risk: medium. Dependencies: none.

Retain integer-cent calculations and coupon rules. Allow zero totals and waive the payment fee when merchandise after discount is zero; preserve existing fee rules for positive balances.

Owned files:
- `backend\Utilities\CommerceMoney.js`
- `backend\Tests\CommerceMoney.test.js`

Acceptance criteria:
- 4.1 [functional/integration] Free products or a valid full discount produce zero total and zero fee. Mixed carts with a positive remaining merchandise balance retain the configured fees.
- 4.2 [defensive] Keep precision, rounding, discount caps and bounded integer arithmetic; reject malformed and negative inputs.
- 4.3 [defensive] Compute free-versus-paid status on the server from current prices/settings/coupons; a client-supplied zero cannot bypass payment.
- 4.4 [defensive] Preserve a positive-total boundary at the PayPal handoff, even though shared pricing now permits zero.

Tests: Extend CommerceMoney.test.js for zero prices, 100% discounts, fixed-fee waiver, positive mixed totals, rounding and invalid boundaries.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 5. Completing free orders and extending paid checkout

ID: `cart-orders`. Risk: high. Dependencies: `cart-domain`, `cart-pricing`.

Carry typed products through quote hashes, immutable order snapshots, reservations, capture eligibility, stock settlement and cart reconciliation. Reuse the PayPal adapter; change only necessary SKU serialization and positive-total guards. Add atomic no-payment completion.

Owned files:
- `backend\Utilities\OrderService.js`
- `backend\Services\PayPalClient.js`
- `backend\Tests\Orders.integration.js`
- `backend\Tests\OrderFixtures.js (new)`
- `backend\Tests\FreeOrders.integration.js (new)`
- `backend\Tests\PayPalClient.test.js`

Acceptance criteria:
- 5.1 [functional/integration] Checkout returns either the existing positive-total PayPal order or a persisted completed free order. A repeated account/idempotency-key/payload returns the same order.
- 5.2 [defensive] Complete free orders in one transaction: validate quote/eligibility/stock/coupon, record order and snapshots, consume stock/coupon usage, reconcile purchased quantities and advance cart version. Rollback and replay cannot partially consume or duplicate anything.
- 5.3 [defensive] Free completion works without configured/enabled PayPal and makes no provider calls. All terminal-state, pending-order, capture/cancel and reconciliation paths recognize completed free orders.
- 5.4 [defensive] Preserve paid proof, reservation release and pending-order protection; deterministic typed stock handling prevents ID collisions/overselling and preserves later cart additions. Reject conflicting idempotency payloads.
- 5.5 [defensive] Use the same owned-member/category/NULL-target rule at add, quote and pre-capture. The current capture predicate differs for NULL targets and must be corrected as part of this integration.

Tests: Existing Orders.integration.js plus FreeOrders.integration.js cover both catalogs, paid regressions, duplicate/concurrent free completion, disabled PayPal, coupon limits, rollback and stock contention. Provider tests verify typed SKUs and zero-total rejection.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 6. Sharing account-scoped cart state

ID: `cart-state`. Risk: high. Dependencies: `cart-api`.

Lift CommerceContext above navigation/routes and replace duplicate page-local cart state with one provider and a signed-in buyer guard. Reuse commerceRequest and safe login-return validation; keep public Event View usable for guests and during loading/errors.

Owned files:
- `frontend\src\Components\CommerceProvider.jsx (new)`
- `frontend\src\Utilities\CartState.js (new)`
- `frontend\src\Utilities\CartState.test.js (new)`
- `frontend\src\Utilities\CommerceApi.js`
- `frontend\src\Components\RouteManagement\MemberCommerceRoutes.jsx (rename to AccountCommerceRoutes.jsx)`

Acceptance criteria:
- 6.1 [functional/integration] Expose session/loading/error state, server eligibility, members, full cart/version/count, refresh, add/update/remove, session clearing and drawer controls. Every surface consumes the same accepted server snapshot.
- 6.2 [defensive] Serialize mutations and suppress duplicate clicks; show success only after acknowledgment. Refresh after stale versions or uncertain outcomes without blindly replaying an add.
- 6.3 [defensive] Discard old-account/request-generation responses and stale versions. Clear visible cart/drawer on successful logout, expiry and account switching; failed logout retains the session.
- 6.4 [defensive] No token means no protected fetch/cart UI. Server authentication, not first_name or decoded role hints, determines access. Refresh on navigation/focus and invalidate other tabs without persisting credentials or cart data.

Tests: CartState.test.js exercises generation/version races, authoritative counts, session clearing and failure transitions; final browser integration covers login/logout, refresh and cross-surface synchronization.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 7. Adding Event Products purchase actions

ID: `cart-event-actions`. Risk: medium. Dependencies: `cart-state`.

Keep the current five equal display columns, borderless first picture and aligned name/price. Add a compact action row beneath them. Extract the current picture rendering for reuse in cart surfaces.

Owned files:
- `frontend\src\Components\UserAccess\EventProducts.jsx`
- `frontend\css\EventProducts.module.css`
- `frontend\src\Components\ProductPicture.jsx (new)`
- `frontend\css\ProductPicture.module.css (new)`
- `frontend\Tests\EventProducts.spec.js`

Acceptance criteria:
- 7.1 [functional/integration] Add selected quantity for either eligible audience. Auto-select the only eligible registered person; use the existing Popup pattern for multiple choices. Show Added and update the badge without automatically opening the drawer.
- 7.2 [defensive] Keep Member tab gating unchanged; no eligible person yields a clear registration/eligibility message, and another account's person is never accepted.
- 7.3 [defensive] Guests can view public products and follow Sign in to add with a validated return URL, but get no guest cart or automatic purchase replay.
- 7.4 [defensive] Validate integer quantity/availability, disable duplicate/in-flight actions, surface stock/version errors and retain selections on failure. Preserve keyboard tabs, missing-image feedback and responsive alignment.

Tests: Extend EventProducts.spec.js for both audiences, sole/multiple/no eligible people, guest login return, free prices, rejected/duplicate adds and all three event templates.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 8. Building the full cart page and drawer

ID: `cart-surfaces`. Risk: medium. Dependencies: `cart-state`, `cart-event-actions`.

Rename the visible page to Your shopping cart. Share event-grouped lines, quantity/remove actions and summary between page and drawer; reuse pictures, currency formatting and ActionLabel icons. Use the existing Popup/native-dialog accessibility pattern with scoped drawer styling.

Owned files:
- `frontend\src\Components\UserAccess\ShoppingArea.jsx`
- `frontend\src\Components\UserAccess\CartContents.jsx (new)`
- `frontend\src\Components\UserAccess\CartDrawer.jsx (new)`
- `frontend\css\ShoppingCart.module.css (new)`
- `frontend\Tests\MemberCommerce.spec.js`

Acceptance criteria:
- 8.1 [functional/integration] Show picture, name, audience, applicable recipient, unit price, quantity and line total; display a desktop side summary that stacks on mobile. The drawer includes View cart and Review checkout.
- 8.2 [defensive] Invalid prices display unavailable, not a misleading zero. Flag retired/ineligible/stock-conflicted lines and keep Remove usable; do not invent discounts or fees before checkout.
- 8.3 [defensive] Provide distinct loading, empty, failure/retry and pending-order states; persist edits through the provider so every surface and badge stays synchronized.
- 8.4 [defensive] Provide labelled modal semantics, Escape/close, focus trap/restoration and scroll cleanup. Long names, many lines and mobile widths must not hide essential controls.

Tests: Extend MemberCommerce.spec.js for mixed groups, quantities/removal, totals, invalid/empty/error states and responsive screenshots; final integration covers drawer keyboard/focus behavior.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 9. Presenting mixed and free checkout

ID: `cart-checkout-ui`. Risk: medium. Dependencies: `cart-orders`, `cart-state`.

Keep coupon review, routes and recovery. Render non-member lines without invented member names. Use Complete free order for server-quoted zero totals and Pay with PayPal for positive totals; use the buyer route guard.

Owned files:
- `frontend\src\Components\UserAccess\ShoppingCheckout.jsx`
- `frontend\src\Components\UserAccess\OrderConfirmation.jsx`
- `frontend\Tests\FreeCheckout.spec.js (new)`

Acceptance criteria:
- 9.1 [functional/integration] Free completion displays Order confirmed / No payment required and the persisted order ID; both paid/free outcomes refresh the shared cart.
- 9.2 [defensive] Infer success only from the stored server order, not redirect parameters or client arithmetic. Quote changes require explicit review.
- 9.3 [defensive] Reuse idempotency keys for duplicate/retried completion and show failed/pending outcomes; do not remove quantities locally before server completion.
- 9.4 [defensive] Retain PayPal configuration/enabled gates for positive totals. Free orders work without PayPal and never display resume/capture actions; order refresh remains account-owned.

Tests: FreeCheckout.spec.js covers free/mixed/full-discount orders, unavailable PayPal, stale quote, failed/replayed completion and reload; keep existing paid browser lifecycle coverage.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

### 10. Wiring the badge and complete shopping experience

ID: `cart-header-integration`. Risk: high. Dependencies: `cart-event-actions`, `cart-surfaces`, `cart-checkout-ui`.

Mount the provider and one drawer at app level; connect cart activation and successful logout. Update browser fixtures for buyer context and typed mixed lines while preserving public/editor scenarios.

Owned files:
- `frontend\src\App.jsx`
- `frontend\src\Components\UserAccess\NavigationBar.jsx`
- `frontend\css\NavigationBar.module.css`
- `frontend\Tests\NavigationIdentity.spec.js`
- `frontend\Tests\CommerceFixtures.js`
- `frontend\Tests\GalleryFixtures.js`
- `frontend\Tests\EventShoppingCart.spec.js (new)`
- `frontend\Tests\MemberRegistration.spec.js (only if its shared-header context fixture requires adaptation)`

Acceptance criteria:
- 10.1 [functional/integration] The header displays exact summed persisted quantities across events, hides the badge at zero, and opens the drawer. No token or rejected authentication hides the cart.
- 10.2 [defensive] Counts update only from acknowledged snapshots; 2+3 produces 5, not two lines. Account switches, expiry and old responses cannot restore another account's count.
- 10.3 [defensive] Keep failures distinct from an empty cart; preserve full accessible counts through the 50x99 maximum and keep controls usable on small screens.
- 10.4 [defensive] Preserve cart-before-name, existing 24px cart-to-person and 16px name-to-logout gaps, borderless pictures, equal product columns and aligned typography.

Tests: EventShoppingCart.spec.js covers Event View -> Add -> badge -> drawer -> cart -> checkout -> confirmation, errors and races. Extend NavigationIdentity.spec.js for counts/layout/logout at mobile/tablet/desktop sizes and run affected registration/header tests.

Failure rule: do not skip this task or substitute client-only/false-success behavior; dependent contracts remain incomplete until it passes.

## Execution order and research bindings

File ownership and the dependency graph were checked programmatically for duplicate owners, missing IDs and cycles. Validated waves:
1. `cart-schema`, `cart-pricing`
2. `cart-domain`
3. `cart-api`, `cart-orders`
4. `cart-state`
5. `cart-event-actions`, `cart-checkout-ui`
6. `cart-surfaces`
7. `cart-header-integration`

Execute sequentially if desired; the graph expresses prerequisites, not a requirement for agents or parallelism. Files shared by multiple user surfaces have one owner: app/header wiring and browser fixture changes belong to the integration task.

Research bindings:
- Existing persisted carts and version checks -> cart-schema, cart-domain.
- Verified principal/CSRF and exact Member claim/current role -> cart-api, cart-domain.
- Reservations, order snapshots, coupon use and recovery -> cart-orders, cart-pricing.
- Existing public product layout and popup behavior -> cart-event-actions, cart-surfaces.
- Header identity/logout and route-local context -> cart-state, cart-header-integration.
- Existing database parity and browser commerce suites -> each task's targeted tests.

Five failure modes addressed:
1. Colliding IDs between catalogs: explicit foreign keys and typed keys in every product/stock/payment mapping.
2. Generalized buyer access bypasses Member restrictions: separate gates, server-created buyer context and stale-role/direct-API coverage.
3. Badge/page/drawer disagree or leak another account: one versioned snapshot, session generations and explicit invalidation.
4. Free checkout duplicates or partially loses stock/coupon/cart data: atomic transaction, durable idempotency and concurrency/rollback tests.
5. Mixed/free support breaks existing paid orders: preserved legacy identities, populated migrations and paid reservation/capture/recovery regressions.

Resource bounds remain 50 cart lines, 99 units per line and existing bounded catalog/member queries. Release database connections, browser listeners/channels and aborted requests using existing patterns. No new unbounded polling or dependencies.

## Validation and release boundary

Use existing tools. Write focused tests with each implementation unit; broaden only for touched cross-cutting commerce and identity paths.

- Node: backend CommerceMoney.test.js, ProductCommerce.test.js, MemberProductWrites.test.js and PayPalClient.test.js; frontend CartState.test.js and existing CommerceApi.test.js.
- Disposable MySQL: CommerceSchema.integration.js, BackendSchema.integration.js, Commerce.integration.js, CommerceAccess.integration.js, Orders.integration.js, FreeOrders.integration.js and affected member/non-member editing suites.
- Playwright: EventProducts.spec.js, MemberCommerce.spec.js, NavigationIdentity.spec.js, EventShoppingCart.spec.js, FreeCheckout.spec.js and affected registration/header cases.
- Scoped existing ESLint, frontend production build and git diff --check.
- Check geometry/screenshots and keyboard behavior at 390, 768, 1280 and 1440 pixels, including long names, portrait/missing images, maximum counts and slow/failed requests.
- Prove 2+3 -> badge 5, mixed product kinds with identical numeric IDs, multiple events/recipients, account switching, expired/stale roles, stale responses, stock races, free completion without PayPal and existing positive paid recovery.
- Migration parity must include fresh, pre-001 and current upgrades plus populated carts/orders/reservations. Preserve historical migrations.

Do not test against application records. MySQL DDL is not one rollbackable transaction: applying migration 008 to the application database is a separate controlled operation requiring a verified backup and rehearsal. This plan does not authorize applying it.

Existing commerce-paypal-adapter and templates-commerce-integration todos remain externally blocked pending real sandbox credentials/accounts and registered HTTPS webhook proof. They do not block implementation or isolated validation of the free-order flow. Do not claim real paid transactions or enable live payments without that separate release gate.

Out of scope: new providers, tax/shipping, refunds UI, guest checkout, bulk cart clearing, order emails/ticket fulfillment, the deferred Minimal template, unrelated dashboard redesign, commits and deployment.

## Implementation result

All ten implementation tasks are complete. The implementation includes mixed-product cart persistence, member eligibility, shared session-scoped state, quantity badges, Event Products actions, an accessible responsive drawer/full page, and paid/free checkout.

Validation completed:
- 57 backend unit tests and 68 disposable-MySQL integration tests passed, including fresh/upgrade parity, populated legacy preservation, ownership, typed product collisions, stock concurrency, rollback and paid recovery.
- 9 targeted frontend unit tests and 76 affected browser cases passed across scoped runs. The final 31-case cart/checkout run covers the compact layout, malformed context, cross-tab account replacement, late responses, expiry, free completion and paid recovery.
- Scoped ESLint, production build and whitespace checks passed. Cart screenshots and keyboard behavior were checked at 390, 768, 1280 and 1440 pixels. Scoped layout rules prevent the site's global section spacing from expanding cart rows.
- An actual HTTP check against a disposable database confirmed a mixed 2 + 3 cart count of 5, a persisted completed/none order, zero provider calls, and a reconciled cart count of 0.

Migration 008 and the consolidated schema are provided. After explicit follow-up authorization, migration 008 was applied to the application database with a verified backup and rehearsal; all existing data was preserved. The separate PayPal sandbox/webhook release gate remains unchanged.

## Runtime follow-up: event products loading (resolved)

The running application database previously had the pre-008 commerce schema. Public catalog requests returned HTTP 500 with ER_BAD_FIELD_ERROR for commerce_reservations.non_member_product_id. The shared cart context also required the new columns, preventing the Member tab from appearing.

The user subsequently approved backup, rehearsal, and schema update. A full local backup was restored to a uniquely named disposable database, verified against all 21 original tables, and migrated successfully. The same four ALTER statements were then applied to showcase under database-scoped table locks. Original-column fingerprints, existing identity counters, schema parity with the rehearsal, and new constraints were verified. The rehearsal database and temporary execution helper were removed.

Post-migration verification: the running public catalog returned HTTP 200 with one non-member product, and the member catalog service returned one member product. Verification made no application-data writes. Existing account, member, product, cart, order and payment-setting values were preserved.

Backup (outside Git, restricted local permissions):
`C:\Users\arijitt\.copilot\session-state\397ad355-eb05-4a43-a9d0-57fb91fc609c\files\database-backup-008-20261130032808_ca1f002c\showcase-before-008.sql`

The adjacent `receipt.json` records the backup/migration hashes, restored-data verification, applied statements, preserved-table fingerprints and catalog results. The backup is retained for recovery; do not delete it as temporary output.

## Approval state

Scope and behavior choices were confirmed. Recommended defaults are to hide the badge at zero, retain account carts across logout, preserve current quantity/line bounds and put purchase actions below the existing five display columns.

Approved and implemented. The machine-readable design companion is files\event-shopping-cart-plan.json in the session workspace. This plan is the human-editable source of truth.

