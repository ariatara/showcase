# Paid membership registration plan

## Problem and approach

Extend the existing registration, persistent cart, and checkout in `D:\GITFUN\showcase`. Non-admin registration must save the full member profile as inactive and add one category-priced membership fee atomically. Administrator registration remains free and active. Use the existing transactions, integer-cent money helpers, versioned cart, authorization, PayPal integration, and shared React cart provider; do not build a second cart or invent an event product for membership.

Implemented in the current worktree. Migration 009 has been applied to the configured `showcase` database after a complete backup and restored-copy rehearsal. All original-column fingerprints and sequences were preserved; the existing member remains active. The backup and execution receipt are retained under `files\paid-membership`. The prior completed event-cart plan is preserved in `files\previous-event-shopping-cart-plan.md`. No commit, deployment, real payment, or copy to `D:\GITHUB\uttoron` was performed.

## Confirmed behavior

- Non-admins register only for their own authenticated account. All profile fields must be populated with valid lookup selections and a valid member email before Add Member is enabled; repeat validation on the server.
- Price comes from `membership_prices` by membership category, not age group. Interpret the stored amounts as USD dollars and convert with the existing `cents()` helper: Adult 100 -> 10000 cents, Kid 30 -> 3000, Senior 75 -> 7500, Student/Youth 50 -> 5000. Never accept a client price, status, role, or cart owner.
- Administrator-created members are free, active, and receive the existing Member role assignment; no cart line is created. Current database authority, associated with the verified principal, determines the exemption.
- Existing members migrate to active. Non-admin additions explicitly use inactive and do not grant a new Member role. Preserve roles an account already holds; its inactive people remain ineligible as event-product recipients, even if another person on that account is active.
- Add Member success opens the existing cart drawer for paid registration and updates the shared badge without leaving the registration page. The administrator role-registration screen retains its existing completion navigation.
- After confirmed cart insertion, clear all editable member details, including age group and membership category, while keeping Account Email prefilled. Closing the drawer returns focus to First Name; Add Member stays disabled until the next complete valid entry. Failed or uncertain submissions retain their entered details.
- Display Active/Inactive in Member List, including the administrator list. Preserve the existing 75%-opaque panels, text colors, spacing, and responsive scrolling.
- Each newly registered person has one membership cart item with an implicit quantity of one. Do not display a quantity label or editor for membership fees. Adding another person requires another complete registration. Show their name and category rather than an invented event, inventory count, or product picture.
- Inactive membership details cannot be edited in place. To change an unpaid registration, remove it and register again. Existing active-profile editing remains unchanged.
- Removing an unpaid membership cart line also deletes its inactive member record in the same transaction. The Member List Delete action uses the same cleanup rule, not a bypass that leaves a fee behind.
- Block membership removal/deletion while a linked payment is pending or uncertain, and after successful payment. A conclusively cancelled, expired, or failed unpaid order permits removal again. Preserve immutable historical order snapshots.
- Membership fees are never coupon-discounted. Coupons apply only to event-product subtotals; retain the existing payment-fee calculation on the combined balance after eligible discounts.
- Allow payment through existing checkout, but do not activate the member or grant the Member role when payment completes. Payment confirmation must explicitly say the membership remains inactive. Activation is a later feature.

## Existing implementation and research bindings

| Finding / prior art | Extension and owner |
| --- | --- |
| `backend\Controllers\MemberRegistration.js` validates profiles, locks accounts, and currently inserts a Member role for every registration. | Split trusted admin/free and non-admin/paid creation; retain validation and transactional failures. SF-004. |
| `backend\Utilities\CommerceStore.js` owns cart versions, the 50-line limit, current prices, quote hashes, and account scoping. | Extend these mechanisms for membership lines rather than sending two independent HTTP writes. SF-003. |
| `backend\Utilities\ProductCommerce.js` recognizes only two event-product references; member eligibility does not inspect status. | Add an explicit membership reference and active-recipient invariant; keep inventory operations event-only. SF-002. |
| `backend\Utilities\OrderService.js` assumes every line has event inventory and rejects settlement with no reservations. | Branch membership validation/snapshots/settlement without weakening event reservation checks. SF-005. |
| `backend\Utilities\CommerceMoney.js` currently discounts the entire subtotal. | Calculate coupon discounts against event-only amounts and preserve existing rounding and fees. SF-002/SF-003. |
| `backend\Middlewares\CommerceAuthorization.js` already implements authenticated ownership plus Origin/CSRF checks. | Reuse that protection on member mutations which now affect a financial cart. SF-004. |
| `frontend\src\Components\CommerceProvider.jsx` serializes mutations, rejects stale-session responses, and notifies other tabs. | Integrate registration/deletion with the same mutation coordination instead of a second client cart. SF-007. |
| Cart, checkout, and confirmation infer every non-public line is a member event product. | Add explicit membership rendering on all three surfaces. SF-006. |
| The migration chain ends at 008; fixtures support populated upgrade tests and fresh-schema parity. | Add 009, extend upgrade fixtures, retain historical migrations, and rehearse before application migration. SF-001/SF-008. |

No applicable Anvil design-memory database was found in the repository or checked conventional locations; do not create a global memory database for this task. The README's linked onboarding document is absent, so it is not evidence for this design.

## Contracts and data model

### Storage

1. Add `members.member_status VARCHAR(16) NOT NULL DEFAULT 'active'` with a CHECK restricting it to `active`/`inactive`. Application writes always choose the status explicitly. Do not alter historical member IDs, dates, email uniqueness, lookup foreign keys, or role records.
2. Add nullable `membership_price_id` with a real foreign key to `membership_prices(id)` in cart and order items. Reuse `member_id` for the membership recipient. Exactly one of `product_id`, `non_member_product_id`, or `membership_price_id` is present.
3. Cart membership rows require `member_id`, quantity 1, and no event-product reference. Add unique `(cart_id,membership_price_id,member_id)`. Only the registration transaction can create these rows, and the profile category is immutable while inactive; together these prevent duplicate fees for the same registration.
4. Make `product_version` nullable for membership cart/order lines, while requiring it for event products. Membership quote freshness uses current price, category, recipient status, and cart/line versions, not a fabricated inventory version.
5. Make order-item `event_id` nullable only for memberships. Preserve event IDs and recipient constraints for both existing event-product kinds. Membership order snapshots include the original member ID/name/email/category and charged amount.
6. Preserve restrictive member foreign keys. When removing a membership linked only to conclusively cancelled/expired/failed orders, explicitly detach its nullable order `member_id` under locks before deleting the member; retain its snapshot and price reference. Do not use blanket cascading deletes or `ON DELETE SET NULL` for paid order history.
7. Leave `commerce_reservations` event-only. No membership inventory, synthetic events, zero-stock placeholders, or new membership-order subsystem.

Migration `datastore\Migrations\009_paid_membership_registration.mysql.sql` and the consolidated schema must have identical constraints, indexes, defaults, and seed values. Old event-line values must survive untouched. Extend the README's fresh-install/migration boundary to 009.

### Registration and cart lifecycle

- Preserve `POST /account/registerMember` and its `Status`/`Result` envelope. Successful responses add `member_status` and an authoritative cart snapshot for non-admin registrations; existing `Result.id` remains. Administrator responses do not substitute the target account's cart into the administrator's session.
- Reuse authenticated middleware and server-side role/ownership checks. Keep registration/update/delete input allowlists; reject supplied status/price/role/identity overrides. Apply the existing Origin/CSRF policy to financial member writes and adapt both account and admin callers.
- Under one database transaction: validate the profile and lookups; verify/lock the account; lock/create the account cart; resolve and validate the category price; enforce the 50-line bound; insert the inactive member and its quantity-one fee; increment cart version; load the authoritative cart; commit. Any insert, pricing, or snapshot failure rolls back both records and the version change. There is no client-side compensation window.
- Do not start a second transaction or use a different connection inside registration/cart helpers. Extract shared membership-specific helpers into `backend\Utilities\MembershipCommerce.js`, accepting the caller's connection.
- Keep duplicate-email uniqueness. Concurrent duplicate submissions produce one persisted member/fee and an explicit conflict for the other; do not silently merge or automatically replay an uncertain POST. The client refreshes authoritative state after uncertain writes and tells the user to review before retrying.
- Registration is an additive operation under the cart lock, not a stale full-cart replacement. Existing update/remove endpoints retain expected cart versions. Member-list deletion of an inactive registration also carries the current cart version and returns the resulting cart.
- Generic cart Add rejects `productKind: membership`; only registration can introduce it. Quantity updates for memberships are rejected with an explicit explanation. Remove validates owner, version, inactive status, and linked order states before deleting the cart line and profile together.
- Serialize affected account/cart, order, member, and price access consistently with checkout. Recheck order state after acquiring locks so removal and capture cannot race. Locks must use a documented common ordering; translate deadlock/lock-timeout conflicts to 409 rather than blindly replaying writes.
- Deny profile edits for inactive rows, including direct API calls and the legacy administrator edit endpoint. For unpaid rows explain remove-and-re-add; pending/paid rows explain that details cannot currently be changed. Do not repair unrelated legacy admin editing behavior.
- Return explicit errors using existing conventions: invalid input 400, invalid authentication 401, forbidden/CSRF 403, missing owned resource 404, stale/duplicate/pending-payment conflict 409, unavailable data/provider 5xx. Missing or invalid category pricing is an error, never a zero/default fee.

### Eligibility, pricing, and checkout

- Filter inactive people out of commerce recipient selection. `eligibleMember` and `requireRecipient` require active status, ownership, the current database Member role, and the verified Member claim; apply this at add, quote, and pre-capture. Keep the existing unrestricted NULL-target rule.
- A membership cart line is accessible to its authenticated owner without a Member role. Validate that its member remains inactive, owned, and in the category referenced by the fee. Current category prices are authoritative until checkout creates an immutable order snapshot; price changes invalidate quotes rather than silently changing an approved charge.
- Keep the money API's four totals. `subtotal` includes all lines. Percent/fixed discounts are computed and capped against event subtotal only. Fee is computed on total subtotal minus eligible discount using existing rounding/waiver rules. A coupon on a membership-only cart is rejected as not applicable and does not reserve or consume a coupon use.
- Example: $100 membership plus $20 event item with a 100% coupon yields $20 discount, $100 remaining balance, plus the configured fee; it must not become a free order. Existing event-only coupon behavior is unchanged.
- Quote hashes include the membership price reference, member identity/status/category, quantity, current cents, and cart/line versions. Request bodies cannot choose discount eligibility or override prices. Provider payloads retain original legacy SKU serialization and use a distinct typed membership key for new membership items.
- Reserve inventory only for event lines; require complete matching active event reservations when event lines exist. A membership-only order legitimately has none. Do not make zero reservations a general success path for broken event orders.
- Before capture, revalidate owned inactive membership references separately from event-product eligibility. Retain the snapshot price for an already-created provider order, existing provider proof checks, durable idempotency, and reconciliation behavior.
- On verified successful settlement: consume event stock/coupon usage where applicable, remove purchased cart quantities, advance the cart version, and retain every membership profile with status inactive and roles unchanged. Settlement must not call the unpaid-removal cleanup helper.
- Cancellation/expiry leaves the fee and inactive profile available for retry or removal. Pending/unknown outcomes retain both. Paid/refunded/reversed memberships are not deleted by ordinary unpaid cleanup. Repeated capture/webhook handling must not double-settle.
- A deliberately configured zero category price may use the existing no-payment completion path; invalid/missing/negative prices cannot. Even zero-price completion does not activate membership. Do not enable payments, change credentials, or bypass the existing PayPal release gate.

### Frontend

- Add Member stays disabled while loading/busy, while options or session are unavailable, for whitespace-only required fields, invalid email, or invalid category/age selection. Use the same trimmed email rule as the backend plus native form validity. Keep current valid defaults and admin account-prefill behavior; the disabled prefilled Account Email is not an extra editable field.
- Extend the provider's guarded write coordination for member registration/deletion, including CSRF, generation checks, accepted cart snapshots, error refresh, and cross-tab notification. Navigate only after acknowledged registration; never open a false-success cart after a rejected write. If a committed write has an uncertain response, expose that uncertainty instead of automatically submitting again.
- Pass the server result through the existing form `onSuccess` callback. Paid registration opens the cart drawer without navigation; admin registration retains existing navigation. Do not open both the drawer and full page.
- Member List displays a textual Status column; do not rely on color alone. Inactive Edit is disabled/explained. Unpaid Delete removes both records through the shared backend lifecycle; pending/paid deletion is unavailable with explanatory text. Preserve existing active-member deletion protections and styling.
- Group membership fees under Memberships in drawer/full cart. Show one item per member with their name, category, price, and removal action where allowed; omit quantity labels, editors, and per-unit wording. Suppress event-only picture/date/inventory controls. Guard any quantity-input ref effects when no input is rendered.
- Checkout/order confirmation label membership fees explicitly, explain their coupon exclusion, and show that payment completion does not yet activate them. Existing event-product rendering, mixed carts, fees, payment redirects, and free-event checkout remain intact.

## Approach selection and risk

Weights: dependency clarity 25%, testability 25%, early risk mitigation 20%, bounded-context fit 15%, existing-pattern alignment 15%.

| Candidate | Dependency | Testability | Risk | Fit | Pattern | Weighted |
| --- | --- | --- | --- | --- | --- | --- |
| A: storage-first, then CRUD, then cart/checkout | .95 | .85 | .65 | .85 | .90 | .8425 |
| B: UI/API-first, then persistence and payment | .70 | .75 | .55 | .80 | .75 | .705 |
| C: contract/risk-first storage and lifecycle, then existing services/UI | .95 | .90 | .95 | .85 | .95 | .9225 |

Choose C. Define atomic creation/removal, eligibility, and settlement contracts before wiring the form. Reject a browser POST-to-cart followed by POST-to-members: failures can strand a charge and cannot be made atomic. Reject a synthetic event product: it introduces invalid inventory/reservation behavior. Extract only membership-specific helpers; keep the existing store, money code, checkout, and provider as the authorities.

Overall risk: high, because member authorization, transactional deletion, mixed checkout, and a live database migration meet at this boundary. No multi-agent workflow is needed.

## Implementation units and acceptance criteria

Each repository file has one owner below. Tests stay with their behavior. Estimated complexity describes scope, not elapsed time. Split any unit that grows beyond a bounded change rather than omitting required behavior.

### SF-001: Schema and upgrade parity

Risk high; complexity moderate; no dependencies.

Own: `datastore\Migrations\009_paid_membership_registration.mysql.sql` (new), `datastore\Schema\BackendSchema.mysql.sql`, `backend\Tests\CommerceFixtures.js`, `backend\Tests\CommerceSchema.integration.js`, `backend\Tests\Events.integration.js`, `backend\Tests\NonMemberProducts.integration.js`, `README.md`.

- Functional: fresh and upgraded schemas support active/inactive members and exactly one of three cart/order line kinds.
- Defensive: populated pre-009 upgrades preserve all existing member/account/role/cart/order/reservation values and IDs; existing members become active.
- Defensive: CHECKs/FKs reject mixed references, invalid status, membership quantities other than one, and missing event references for event lines.
- Defensive: membership historical snapshots survive controlled unpaid-member deletion; paid references remain protected by service rules and restrictive FKs.
- Integration: fresh-versus-all-migrations parity passes, including indexes, defaults, checks, and seed data. Extend fixture migration chains without rewriting 001-008.

### SF-002: Membership lifecycle primitives, eligibility, and money

Risk high; complexity complex; dependency SF-001.

Own: `backend\Utilities\MembershipCommerce.js` (new), `backend\Utilities\ProductCommerce.js`, `backend\Utilities\CommerceMoney.js`, `backend\Tests\MembershipCommerce.integration.js` (new), `backend\Tests\ProductCommerce.test.js`, `backend\Tests\CommerceMoney.test.js`.

- Functional: reusable same-connection membership pricing/removal helpers, typed line identity, active-recipient checks, and event-only coupon arithmetic.
- Defensive: enforce owned inactive recipients, real matching price/category references, bounded safe integer amounts, and quantity one; no synthetic product/version/price fallbacks.
- Defensive: unpaid removal checks all linked orders under locks, preserves cancelled snapshots, and refuses pending/paid/refunded/reversed references.
- Defensive: 100% and oversized fixed coupons cannot reduce membership fees; membership-only coupons do not consume usage; original event-only rounding and fee behavior is preserved.
- Integration: all helpers participate in the caller's transaction; failures roll back profile/line/history detachment and release connections/locks through existing wrappers.

### SF-003: Membership-aware cart and quote

Risk high; complexity moderate; dependencies SF-001, SF-002.

Own: `backend\Utilities\CommerceStore.js`, `backend\Tests\Commerce.integration.js`.

- Functional: load membership-only and mixed carts, correct counts/subtotals, explicit membership metadata, and current server prices.
- Defensive: generic Add cannot forge memberships; quantity edits cannot multiply fees; foreign/stale removal fails without changing profiles or cart versions.
- Defensive: inactive people never appear as eligible recipients or pass member-event cart/quote checks, including accounts already holding Member roles.
- Defensive: preserve 50-line/99-event-quantity bounds, typed numeric-ID separation, existing unavailable-line behavior, and server quote invalidation on price/status/category changes.
- Integration: remove uses SF-002 cleanup; quote bypasses inventory only for membership lines and rejects membership-only coupon use before redemption reservation.

### SF-004: Atomic registration and member API integration

Risk high; complexity complex; dependencies SF-002, SF-003.

Own: `backend\Controllers\MemberRegistration.js`, `backend\Controllers\AccountAccess.js`, `backend\Controllers\AdminAccess.js`, `backend\Routes\AccountRoutes.js`, `backend\index.js`, `backend\Tests\MemberRegistration.integration.js`, `backend\Tests\MembershipAccess.integration.js` (new).

- Functional: one trusted non-admin registration creates an inactive full profile and quantity-one category fee; admin registration is active/free with existing role assignment.
- Defensive: rollback both records and role/version effects on duplicate email, missing price, invalid profile/lookup, full cart, or any database failure; concurrent duplicates produce one pair.
- Defensive: verify principal/current roles/ownership, reject forged status/price, and reuse Origin/CSRF protection on financial member mutations. Preserve admin cross-account registration, never cross-account cart exposure.
- Defensive: all inactive-profile edit paths reject changes. Member List deletion uses the same cart-version/payment-state guards as cart removal; direct deletion cannot strand a fee or erase a paid member.
- Integration: expose member status and server-derived edit/delete availability to the account list/read endpoint. Inject shared commerce dependencies through the account router/application wiring without nested transactions. Keep active-profile and admin role-registration behavior compatible.

### SF-005: Membership order snapshots and settlement

Risk high; complexity complex; dependencies SF-002, SF-003.

Own: `backend\Utilities\OrderService.js`, `backend\Tests\MembershipOrders.integration.js` (new), `backend\Tests\PayPalClient.test.js`.

- Functional: membership-only and mixed orders are payable through existing checkout and produce immutable membership snapshots/provider line items.
- Defensive: membership-only settlement works without reservations, but missing/mismatched event reservations still fail; no membership path mutates stock.
- Defensive: successful/replayed capture and webhook settlement retain inactive profiles and roles; purchased lines disappear exactly once without running unpaid cleanup.
- Defensive: quote changes, owner changes, pending payment, concurrent removal/capture, and cancellation/reconciliation follow the existing proof/idempotency guarantees. Unknown payment outcomes never release membership records.
- Integration: legacy paid/free event orders and PayPal payloads remain compatible. Configured zero-price memberships can complete without PayPal but stay inactive; coupons cannot create that zero price.

### SF-006: Membership cart, checkout, and confirmation UI

Risk medium; complexity moderate; dependencies SF-003, SF-005.

Own: `frontend\src\Components\UserAccess\CartContents.jsx`, `frontend\src\Components\UserAccess\ShoppingCheckout.jsx`, `frontend\src\Components\UserAccess\OrderConfirmation.jsx`, `frontend\css\ShoppingCart.module.css`, `frontend\Tests\MemberCommerce.spec.js`, `frontend\Tests\CommerceFixtures.js`.

- Functional: one membership item per person with grouping/name/category/price and no quantity display appears correctly in drawer, full cart, quote, and confirmation; internal quantity remains one.
- Defensive: never show fabricated event/image/inventory or expose a membership quantity editor; absent-input refs cannot crash rendering.
- Defensive: server failures/unavailable prices stay visible, removal respects pending states, and no local deletion is treated as committed success.
- Defensive: coupons clearly exclude memberships; successful payment does not imply activation. Keyboard actions, mixed carts, long names, and narrow-screen layout remain usable.
- Integration: preserve existing event controls and shared summary/fee calculations; do not add another cart provider or change drawer accessibility.

### SF-007: Registration validation, shared state, and Member List

Risk high; complexity complex; dependencies SF-004, SF-006.

Own: `frontend\src\Components\AccountAccess\MemberRegistrationForm.jsx`, `frontend\src\Components\AccountAccess\RegisterMember.jsx`, `frontend\src\Components\AccountAccess\AccountMembers.jsx`, `frontend\src\Components\AdminAccess\Members.jsx`, `frontend\src\Components\CommerceProvider.jsx`, `frontend\Tests\MemberRegistration.spec.js`.

- Functional: disabled-until-valid Add Member, paid-success cart drawer opening without navigation, authoritative badge refresh, and Active/Inactive columns.
- Defensive: invalid/whitespace/overlong fields, invalid email, missing options/session, and duplicate clicks cannot submit; server validation remains authoritative.
- Defensive: registration/deletion shares provider serialization/session-generation and cross-tab guards. Late responses cannot restore another account's data; uncertain outcomes trigger explicit review, not automatic additive retry.
- Defensive: inactive editing is unavailable; unpaid delete removes both records and refreshes the badge; pending/paid deletes are blocked and explained. Failed writes retain entered data.
- Integration: preserve administrator prefill/free-registration navigation, active-profile editing/deletion protections, recent layout/opacity/colors, and accessible status/action labels.

### SF-008: Integrated verification and requested database migration

Risk high; complexity moderate; dependencies SF-001 through SF-007.

Own no repository application files. Persist migration backup/rehearsal receipt under this session's `files` directory, outside Git. Retain the backup for recovery.

- Functional: complete the registration -> cart -> mixed quote -> payment-confirmation flow with the member still inactive, and remove/re-register an unpaid profile.
- Defensive: run database behavior tests only against uniquely named disposable databases. Use provider doubles for paid lifecycle tests; do not make real charges or claim live PayPal validation.
- Defensive: before changing `showcase`, verify the configured target and pending schema, capture a complete local backup, restore it to a uniquely named disposable database, and rehearse migration 009 with schema/data checks.
- Defensive: arrange a bounded write-free migration window without killing unrelated/shared processes; if this cannot be established safely, stop at the application-migration step and report the blocker. MySQL DDL is not one rollbackable transaction; do not claim otherwise or auto-drop/recreate the application database on failure.
- Integration: apply only missing migration 009 after successful rehearsal; verify original-column data fingerprints, existing IDs/role/cart/order values, active defaults, constraints, and parity with the rehearsed result. Do not insert test accounts, members, orders, or payments into the application database.
- Cleanup: remove only specifically named disposable databases and temporary execution helpers created for this task. Keep the verified backup and compact receipt; make no commit, deployment, destination-repo copy, or payment-configuration change.

## Dependency order and failure handling

1. SF-001.
2. SF-002.
3. SF-003.
4. SF-004 and SF-005 (independent file ownership; sequential execution is fine).
5. SF-006.
6. SF-007.
7. SF-008.

Critical path: SF-001 -> SF-002 -> SF-003 -> SF-005 -> SF-006 -> SF-007 -> SF-008. No task is skippable. A failing unit blocks dependent work; fix or split it rather than shipping partial consistency or silently downgrading the request. No delegation/workflow requirement is implied by these waves.

## Design attacks and mitigations

1. Payment makes an inactive member eligible through the existing Member role insertion: explicit non-admin no-role branch plus active-status checks at selection/add/quote/capture, with an already-Member account regression.
2. Removal races capture and deletes a paid person: shared transactional cleanup, cart/order locks, rechecked payment states, restrictive FKs, and concurrent lifecycle tests. Successful settlement never uses cleanup.
3. A coupon makes membership free or a membership-only order fails because stock reservations are empty: event-only discount base and explicit non-inventory order branches, with mixed/only-membership regressions.
4. Schema/API accepts membership but cart joins or UI silently drop it: three-kind constraints, explicit left-join/branch handling, and end-to-end rendering/count/status tests across all surfaces.
5. New form and member-delete writes race the existing cart provider or bypass CSRF: one guarded provider write path, same-connection backend helpers, complete route wiring, and account-switch/uncertain-response tests. Each shared file has a single owner above.

## Validation and release checks

Use the repository's existing runners, not the root package's placeholder test script. No dependency installation unless a validation command actually reports missing dependencies.

- Backend unit selectors: `node --test Tests\CommerceMoney.test.js Tests\ProductCommerce.test.js Tests\PayPalClient.test.js` from `backend`.
- Disposable MySQL: `node Tests\RunCommerceMySQL.js BackendSchema.integration.js CommerceSchema.integration.js MembershipCommerce.integration.js Commerce.integration.js MemberRegistration.integration.js MembershipAccess.integration.js Orders.integration.js MembershipOrders.integration.js FreeOrders.integration.js CommerceAccess.integration.js` from `backend`. Run updated fixture owners' event/non-member suites as needed for their changed migration chains.
- Browser selectors: `npm run test:e2e -- Tests\MemberRegistration.spec.js Tests\MemberCommerce.spec.js Tests\EventShoppingCart.spec.js Tests\FreeCheckout.spec.js` from `frontend`; retain existing paid/free-event regressions and cover affected registration/header interactions at narrow and desktop widths.
- Scoped existing ESLint on changed frontend files, relevant existing frontend utility tests, `npm run build`, and `git diff --check`.
- Focused cases: all categories and email/bounds; admin/non-admin/foreign/stale roles; one pair under double submit; insert/line/price failures rolling back; 50-line limit; inactive eligibility with/without existing Member role; fixed/percent coupon isolation; mixed IDs; cancel/remove/re-register; pending/paid deletion guards; zero-inventory membership checkout; replayed settlement with status unchanged; stale quotes; old-session responses; fresh/populated upgrade parity.
- Do not claim real paid transactions without the separately configured PayPal sandbox/webhook proof. That existing external gate remains unchanged and is not a reason to block local implementation or disposable verification.

## Approval boundary

## Execution outcome

All eight implementation units are complete. New membership behavior and affected registration/cart browser checks pass, as do backend units, disposable MySQL integration, frontend utility tests, changed-file ESLint, the production build, and whitespace/syntax checks. The full browser run exposed one unrelated pre-existing Festive template test expecting no cart controls; the identical failure was reproduced with changed application modules served from HEAD and left untouched. A legacy active-member action fixture was updated to include member status and its complete suite now passes.

Migration 009 was rehearsed on a restored uniquely named database and verified using 32 write-blocking probes across all three DDL statements. Application occurred under the same exclusive table-lock strategy only after the live schema, data fingerprints, sequences, migration hash, and backup hash still matched the rehearsal. The resulting schema matched the rehearsed result. The disposable rehearsal database was removed; the backup and `files\paid-membership\migration-009-receipt.json` remain available for recovery.

### Original approval boundary

The requested feature, including backup/rehearsal and application migration, is ready for approval. Scope and behavior choices above were confirmed. Approval authorizes implementation in `D:\GITFUN\showcase` and controlled application of migration 009 to its configured `showcase` database; it does not authorize activation logic, real payments, commits, deployment, unrelated fixes, or syncing the other repository.
