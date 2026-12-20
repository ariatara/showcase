# Commerce Design

**Status:** Current application design, with deferred behavior explicitly identified.  
**Audience:** Product owners, administrators, and developers.  
**Schema baseline:** Migrations 001-028; the member status column is `members.membership_status`.

## 1. Purpose and scope

Commerce lets an account holder collect event products and membership fees in one
saved cart, review the server-calculated total, and complete one order. Administrators
configure optional checkout fees and discount codes through the **Commerce** page.
That page is only the configuration interface; the commerce subsystem also includes
registration, cart storage, checkout, payment verification, and recovery.

The normal flow is:

```mermaid
flowchart LR
    Event[Select event products] --> Cart[Saved account cart]
    Register[Register a member] --> Inactive[Inactive member plus membership fee]
    Inactive --> Cart
    Cart --> Quote[Review server-calculated total]
    Quote --> Total{Total is zero?}
    Total -->|Yes| Free[Complete free order]
    Total -->|No| PayPal[Approve and capture through PayPal]
    Free --> Confirm[Order confirmation]
    PayPal --> Proof[Verify completed payment]
    Proof --> Confirm
```

**Important current boundary:** A successfully paid membership order does **not**
activate the member. The payment is recorded and its cart item is removed, but
`membership_status` remains `inactive`. Free membership orders also remain inactive.
Automatic activation is deferred; section 12 describes the remaining decisions.

| Capability | Current behavior |
|---|---|
| Event purchases | Member and non-member products can share a cart across multiple events. |
| Non-admin member registration | Creates an inactive profile and one category-priced membership fee together. |
| Admin member registration | Creates an active profile for free and ensures the target account has the Member role. |
| Paid checkout | Implemented through PayPal; available only when payment configuration enables it. |
| Free checkout | Completes locally without PayPal and without a payment fee. |
| Fees and coupons | Configured by administrators and enforced on the server. |
| Payment recovery | Verified webhooks and a separately invoked reconciliation job recover unresolved orders. |
| Membership activation after checkout | Not implemented. Payment confirmation explicitly says the membership remains inactive. |

This document describes behavior, not the current contents of a particular database.
Examples below use illustrative prices rather than live customer records.

## 2. Actors and terminology

| Term | Meaning |
|---|---|
| Account holder / buyer | The signed-in account that owns the cart and order. |
| Member profile | A person in `members`, linked to the account by `account_email`. One account can manage multiple people. |
| Member role | Account-level authorization in `account_roles`, also checked against the authenticated session for member-product purchases. |
| Membership status | Per-person `active` or `inactive` state. It is not the account role or payment status. |
| Member product | An event product for an eligible, active member profile owned by the buyer. |
| Non-member product | An event product bought for the account, without a member-profile recipient. A Member account may buy these too. |
| Membership fee | A registration fee priced from `membership_prices`, attached to exactly one member profile. It is not an event product. |

Guests can browse published events and their public/non-member products but must
sign in to use a saved cart. Member-product access requires both the session's
Member claim and a current Member role in the database. The selected recipient must
belong to the buyer and have an active membership. A product's target category must
match that member unless the target is `NULL` (**None**, meaning unrestricted category).

Administrators manage commerce settings and register members without fees. The
administrator role by itself does not bypass member-product purchase eligibility.

Each order line records the verified checkout role in `product_role`. Role names
are not limited to a fixed list. A role required by a product must be present in
both the JWT and the current account; member products require `Member`. For products
open to any signed-in buyer, checkout retains its preference for `Non-member`,
`Member`, `Volunteer`, then `Administrator`, otherwise using the first matching
custom role from the JWT. With no matching role, these purchases record `NULL`.
Historical rows without a recorded role also retain `NULL`. A role is not a catalog identifier.
For event carts, `product_role` records the verified role at addition, not an
authorization grant; checkout resolves it again against current roles and claims.
Migrated cart rows retain `NULL` because their original claims are unavailable.

## 3. Architecture and responsibilities

```mermaid
flowchart TB
    UI[Event pages, registration, cart and checkout] --> Provider[CommerceProvider and CommerceApi]
    Admin[Admin Commerce page] --> API[Express commerce and account routes]
    Provider --> API
    API --> Registration[MemberRegistration controller]
    API --> Store[CommerceStore]
    API --> Orders[OrderService]
    Registration --> Store
    Registration --> Membership[MembershipCommerce]
    Orders --> Store
    Orders --> Membership
    Store --> DB[(MySQL)]
    Registration --> DB
    Membership --> DB
    Orders --> DB
    Orders --> Client[PayPalClient]
    Client <--> PayPal[PayPal APIs]
    PayPal --> Hook[Verified webhook endpoint]
    Hook --> Orders
    Job[ReconcilePayments job] --> Orders
```

| Component | Responsibility |
|---|---|
| `CommerceProvider` | Shares acknowledged cart state, badge count, session identity, CSRF token, pending order, and drawer controls. Refreshes on navigation, focus, and cross-tab invalidation. |
| `CartContents` / `CartDrawer` | Render the same cart in the full page and drawer; support valid quantity changes and removals. |
| `ShoppingCheckout` / `OrderConfirmation` | Review quotes, submit an idempotent checkout request, redirect to PayPal, and display authoritative order status. |
| `CommerceSettings` | Admin UI for the optional payment fee and coupons, not membership pricing or activation. |
| `MemberRegistration` / `MembershipCommerce` | Validate profiles, price memberships, create profile/fee pairs, and safely remove unpaid registrations. |
| `CommerceStore` | Own account carts, validate products and recipients, calculate quotes, and manage fees/coupons. |
| `OrderService` | Persist order snapshots, reserve inventory/coupon use, settle purchases, cancel safely, and reconcile provider results. |
| `PayPalClient` | Make bounded provider requests with stable request IDs and verify order, capture, and webhook evidence. |

The database and backend are authoritative. The browser does not choose the price,
membership status, discount, inventory availability, account ownership, or payment outcome.

## 4. User journeys

### 4.1 Add event products

1. The buyer opens a published event. Only active, complete products are offered.
2. For a member product, the buyer selects an eligible member profile and quantity.
   For a non-member product, no member profile is supplied.
3. The client submits the product kind, product ID, optional member ID, quantity,
   and current cart version. It does not submit an authoritative price.
4. The backend locks the account cart and affected products, verifies access,
   ownership, publication, category eligibility, and available inventory.
5. A new product/recipient combination creates a cart line. Adding the same event
   product for the same recipient again increases its existing quantity.
6. The backend increments the cart version and returns the updated cart. The badge,
   drawer, and cart page use that response rather than assuming the write succeeded.

**Adding to a cart does not reserve inventory or create an order.** Those actions
occur at checkout, so another buyer can use the remaining stock before this buyer pays.

### 4.2 Register a member as a non-admin

1. The **Add Member Details** form requires all applicable fields and valid email
   formatting. **Add Member** stays disabled until the form is valid.
2. The backend verifies the signed-in account, profile fields, age group, and
   membership category. The client cannot set status or override the fee.
3. The backend reads the category's price from `membership_prices`.
4. In one database transaction, it inserts the member with
   `membership_status = 'inactive'`, adds a membership cart line with quantity one,
   and increments the cart version. Either all of these persist or none do.
5. On confirmed success, the existing cart drawer opens without navigating away.
   Editable form fields clear; Account Email remains. Closing the drawer returns
   focus to First Name so another person can be registered.
6. Each additional person receives a distinct member profile and fee line, even
   when several people have the same membership category and price.

A failed or uncertain submission does not clear the form or silently repeat the
registration. If the response could not be confirmed, the user is directed to review
Member List and the cart before retrying, because the transaction may have committed.

### 4.3 Register a member as an administrator

The administrator can register a profile for the target account. The transaction
creates an **active** member, ensures the account's Member role exists, and adds no
membership fee to a cart. It must not replace the administrator's cart with the
target account's cart.

### 4.4 Remove or change an unpaid membership

An inactive membership is not edited in place. To correct its details, the account
holder removes the unpaid registration and registers the person again.

Removing its fee from the cart, or deleting the eligible unpaid profile from Member
List, removes both the fee and profile in one transaction. Cancelled, expired, or
failed order snapshots are retained without a foreign key to the member profile.
A membership fee cart line included in a pending, paid, completed,
refunded, or reversed order cannot be removed through this unpaid-registration path.

Cancelling an order alone does not delete its member profile or cart items. Once
cancellation is confirmed and payment locks are released, the user can remove the
unpaid registration or retry checkout.

## 5. Cart behavior and persistence

There is one persistent cart per account. Loading commerce context can create an
empty cart, so a row in `commerce_carts` does not necessarily mean a purchase is in
progress. Logout clears visible client state but does not delete saved cart data.

| Rule | Behavior |
|---|---|
| Supported contents | Member products, non-member products, and membership fees may be mixed in one cart. |
| Quantity | Event lines allow 1-99 units. Membership lines always store one and have no quantity label/editor. |
| Cart limit | At most 50 distinct lines; one add request can contain 1-50 distinct selections. |
| Badge count | Sum of quantities, not number of rows. Four event lines with quantity two produce a badge of eight. |
| Display order | Cart lines are sorted by descending cart-line ID before grouping. The group containing the newest line appears first; lines within each group are newest-first. |
| Grouping | Event lines remain grouped by event; membership fees have a Memberships group. This is not a globally interleaved list. |
| Re-adding an existing line | Increases its quantity, not its ID; it does not necessarily move that line to the top. |
| Prices | Cart reads use current catalog/category prices. Cart rows are not locked price quotes. |
| Unavailable items | Remain visible with an explicit issue so the user can remove them; they block checkout. |
| Concurrent changes | A stale cart version returns a conflict and prompts a refresh. Writes are serialized in the shared client provider. |

Newly added membership fees appear at the top when registration opens the drawer.
The full cart and drawer use the same display component. Failed reads remain
distinguishable from an empty cart, and late responses from an old account/session
must not restore that account's cart or badge.

## 6. Pricing, discounts, and payment fees

### 6.1 Sources and units

| Value | Source and unit |
|---|---|
| Event unit price | `member_products.price` or `non_member_products.price`, stored as decimal dollar amounts. |
| Membership price | `membership_prices.price`, a decimal USD amount selected by category. |
| Stored order amounts | Exact decimals in the order currency (currently USD). For example, two units at `12.50` give a subtotal of `25.00`. |
| Percentage | Basis points: 100 basis points = 1%, 10000 = 100%. |
| Fixed coupon/fee | Decimal currency amounts in the database, including in the order's pricing snapshot. |

The checkout API still exchanges integer cents for compatibility. The server uses
integer arithmetic for totals and converts at the database and PayPal boundaries.
Percentage results round to the nearest cent, with half cents rounded up.

### 6.2 Calculation

```text
subtotal       = sum(unit_cents * quantity) for every line
discountable   = sum(unit_cents * quantity) for event-product lines only
discount       = percentage of discountable OR fixed coupon amount
discount       = min(discount, discountable)
net            = subtotal - discount
fee            = enabled AND net > 0
                 ? rounded_percentage(net) + fixed_fee_cents
                 : 0
total          = net + fee
```

Only one coupon is applied per order. It must be active, within its validity dates,
and below its global and per-account usage limits. Both reserved and consumed uses
count toward those limits. Membership fees are never discounted. If a cart contains
membership fees but has no nonzero event-product subtotal, a coupon is rejected
rather than silently ignored.

The optional payment fee applies to the post-discount total, including membership
fees. It is shown separately and is not a claim about PayPal's actual processing
cost. If the net total is zero, the payment fee is waived and PayPal is not used.

**Illustrative mixed-cart example:** An event ticket costs $20, quantity two, and
one membership costs $100. A 10% coupon discounts only the $40 event subtotal by $4.
The net is $136. A configured 3% plus $0.30 payment fee is $4.38, giving a final total
of **$140.38**. The membership itself is still charged at its full $100 price.

## 7. Checkout and order lifecycle

### 7.1 Review, reserve, and pay

```mermaid
sequenceDiagram
    actor Buyer
    participant UI as Checkout UI
    participant API as CommerceStore / OrderService
    participant DB as MySQL
    participant PP as PayPal
    Buyer->>UI: Review checkout and optional coupon
    UI->>API: POST checkout/quote
    API->>DB: Validate cart, current prices, access, stock, coupon and fee
    API-->>UI: Authoritative amounts and quote hash
    Buyer->>UI: Confirm order
    UI->>API: POST checkout with hash, coupon and request key
    API->>DB: Revalidate quote; persist order and item snapshots
    API->>DB: Reserve event stock and coupon usage in the same transaction
    alt Total is zero
        API->>DB: Settle locally; mark completed with payment_method none
        API-->>UI: Confirmed free order
    else Total is positive and paid purchasing is enabled
        API->>PP: Create provider order with stable request ID
        PP-->>API: Provider order ID and approval URL
        API->>DB: Persist awaiting_approval state
        API-->>UI: Redirect information
        Buyer->>PP: Approve payment
        PP-->>UI: Return to application
        UI->>API: Request capture/status reconciliation
        API->>PP: Read, verify and capture approved order
        PP-->>API: Capture evidence
        API->>DB: Verify settlement invariants, consume holds and record paid
        API-->>UI: Authoritative confirmation
    end
```

A quote does not create an order or reserve stock. Checkout recalculates it, and any
changed cart, price, eligibility, coupon, or fee can invalidate its hash. The buyer
must review the new total rather than silently paying a changed amount.

The browser retains a checkout request key for the account and quote. The database
enforces uniqueness on account plus key. Repeating the same request returns the
existing order; reusing the key for different details is rejected. One unresolved
order per account blocks starting another checkout.

Database transactions commit before provider network calls. Provider create/capture
requests use stable IDs derived from the local order, so an uncertain network result
does not justify creating a second payment.

### 7.2 Settlement

For a paid order, success requires server-verified PayPal evidence matching the
local order, merchant, USD currency, exact amount, and completed capture. Visiting
the return URL or receiving an approval is not by itself proof of payment.

Successful settlement atomically:

1. Verifies the expected event-product inventory reservations.
2. Decrements event inventory, increments product versions, and consumes reservations.
3. Consumes any reserved coupon usage.
4. Removes purchased cart quantities. Additional quantities/items added after the
   order was created remain in the cart.
5. Increments the cart version and, for paid checkout, records the verified capture
   and `paid` status. Replaying the same capture does not settle twice.

Memberships require no inventory reservation. Their profile and paid order snapshot
remain after the cart line is removed. **Settlement does not update membership status
or grant a new Member role for paid registration.**

For a zero-total order, the same local inventory/coupon/cart settlement happens in
the order-creation transaction. Its status is `completed`, payment method is `none`,
and there are no PayPal order or capture IDs.

### 7.3 Order states

| State | Meaning |
|---|---|
| `creating_payment` | Local order and holds exist; PayPal creation is being established or recovered. |
| `awaiting_approval` | Provider order is known; buyer approval/capture remains outstanding. |
| `collection_pending` | Capture has started; do not release holds or create another payment. |
| `payment_pending` | Provider result is pending or uncertain; await verified resolution. |
| `reconciliation_required` | Automated processing cannot safely proceed without further reconciliation. |
| `paid` | Verified completed PayPal capture and local settlement. |
| `completed` | Successfully settled zero-total order without a payment provider. |
| `cancelled` | Safely cancelled; inventory/coupon holds released, cart retained. |
| `expired` | Safely expired after checking provider state; holds released, cart retained. |
| `failed` | Definitive payment denial/failure handled by the service; holds released. |
| `refunded` / `reversed` | Verified provider adjustment recorded against the original capture. These do not automatically restock products or change memberships. |

Orders receive a 30-minute expiry timestamp, but time passing does not itself delete
them or release stock. Expiry handling checks the provider first. Payment creation
has a conservative five-hour retry window; outside it, uncertain creation requires
reconciliation rather than a blind new request.

## 8. Database design

### 8.1 Commerce tables

| Table | What it stores | When it is used |
|---|---|---|
| `commerce_carts` | One account-owned cart and its version. | Context/cart loading and every acknowledged cart mutation or settlement. |
| `event_cart_items` | Product and event IDs, recorded product role, quantity, cart-line revision (`item_version`), and catalog revision (`product_version`). | Event cart changes and settlement cleanup. |
| `membership_cart_items` | Membership price, buyer account (must match the cart owner), fixed quantity, and line version. Each registered person's `members.registration_cart_item_id` identifies their fee. | Registration, unpaid membership removal, and settlement cleanup. |
| `commerce_settings` | Singleton row `id = 1`: fee settings, version, and shared cart-line ID counter. | Admin fee editing, checkout quotes, and transactional ID allocation across both cart tables. |
| `commerce_coupons` | Unique code, discount type/value, active state, validity dates, limits, version. | Admin coupon management and coupon validation. |
| `commerce_orders` | Buyer, status, payment method, monetary totals, pricing configuration snapshot, idempotency/provider IDs, and timestamps. | Checkout creation, confirmation, capture, cancellation, webhooks, and recovery. |
| `event_order_items` | Event, product, cart line, quantity, unit price, and purchase snapshot. | Event purchases from any eligible catalog; only event lines reserve stock. |
| `membership_order_items` | Membership price, cart line, fixed quantity of one, unit price, and purchase snapshot. | Membership fee purchases; unsettled fees keep their original cart lines locked. |
| `commerce_reservations` | Event-product quantities held per order; state `active`, `consumed`, or `released`. | Checkout protects stock from concurrent buyers; settlement/cancellation resolves the hold. |
| `commerce_coupon_redemptions` | Coupon usage per order/account; state `reserved`, `consumed`, or `released`. | Checkout protects usage limits; settlement consumes, safe cancellation releases. |
| `commerce_payment_events` | Provider event ID, optional local order, event type, processed flag, and receipt time. | Verified webhook handling, retry tracking, and duplicate detection. |

Supporting tables are `accounts`, `account_roles`, `members`, `membership_prices`,
`membership_categories`, `events`, `member_products`, and `non_member_products`.
Membership fee prices do not belong in `commerce_settings`; category membership
prices remain in `membership_prices`.

### 8.2 Relationships and typed lines

An account owns one cart and many historical orders. A cart owns many cart items;
an order owns item snapshots, event-stock reservations, and optionally one coupon
redemption. Payment events may reference an order, but verified uncorrelated events
can also be recorded with no local order ID.

A mixed checkout writes both item types in the same transaction, with the same
`order_id` referencing `product_orders` (`commerce_orders` on legacy installs).
Payment, receipts, and settlement use the combined set of lines.

Cart and checkout queries join `event_cart_items` directly to its parent cart for
the recipient in `event_line_state`. An explicit JSON `null` identifies a public
ticket; a missing or invalid recipient stops checkout. The cart service validates
new lines and merges duplicate additions under the cart lock. The member deletion
service checks event-cart references before removing a profile. These are
application checks, not triggers on event cart, member, or catalog writes.

Checkout locks the buyer's cart, revalidates the quote, and copies each line's
`(id, item_version)` into `(cart_item_id, cart_item_version)` on its order item.
The application leaves that snapshot unchanged when the cart is edited or
settled. There is no foreign key to the mutable cart row, and no trigger prevents
direct SQL from writing a different revision or modifying the snapshot.

Each cart/order line has one writable product reference:

| Line kind | Non-NULL product reference | Cart member reference | Quantity | Event/product version |
|---|---|---|---|---|
| Member event product | `product_id` | Required, owned and active when eligibility is checked. | 1-99 | Required. |
| Non-member event product | `non_member_product_id` on cart lines; `product_id` on order lines | NULL. | 1-99 | Required. |
| Membership fee | `membership_price_id` | Required on the cart. | Exactly 1 | Not stored on membership order items. |

Other writable product-reference columns on the cart must be NULL. On event order lines, `product_id`
is not a foreign key to a particular catalog. Checkout validates the product against
its source catalog and records its kind in the snapshot. A member-product ID and a
non-member-product ID may have the same number; they are different products. Code uses typed identities such as
`member:10`, `non-member:10`, and `membership:3`, not a bare product ID.

Cart prices and descriptions are loaded from live reference tables. Order items
store `unit_price` in the order currency and `product_snapshot` with names, event details, and applicable recipient
details. The order item has no `member_id` or `account_id`: its buyer is the parent
order's `account_id`. Before starting collection, checkout revalidates any required
recipient on the original cart line for that account. If the line has been removed,
the buyer must cancel and start a new checkout. Therefore, **a cart item is an intention to buy; an order item is the
persisted record of a specific checkout.**

## 9. API and page contracts

| Interface | Responsibility / important input |
|---|---|
| `GET /user/events/:event_url/non-member-products` | Public published-event catalog, with pagination. |
| `GET /account/commerce/events/:event_url/products` | Member catalog, protected by member access. |
| `GET /account/commerce/context` | Account identity, eligible recipients, cart, CSRF token, payment availability, and unresolved order ID. |
| `GET /account/commerce/cart` | Reload the authoritative account cart. |
| `POST /account/commerce/cart/items` | Add event selections using `version` and product kind/ID, quantity, and applicable member ID. Membership fees come through registration, not this endpoint. |
| `PATCH /account/commerce/cart/items/:id` | Change an event line's quantity using `version` and `quantity`. |
| `DELETE /account/commerce/cart/items/:id` | Remove a line using `version`; applies membership cleanup rules when needed. |
| `POST /account/registerMember` | Validated profile fields only; returns member ID, `membership_status`, and the updated cart for paid registration. |
| `DELETE /account/members/:id` | For unpaid inactive members, requires `cartVersion` and removes profile/fee together. |
| `POST /account/commerce/checkout/quote` | Optional coupon; returns validated cart, amounts, and quote hash. |
| `POST /account/commerce/checkout` | Quote `hash`, applied `coupon`, and idempotency `key`; returns the existing or newly created order. |
| `GET /account/commerce/orders/:id` | Owner-scoped order status and item snapshots. |
| `POST /account/commerce/orders/:id/capture` | Verify/capture or recover the existing payment; not permission to create a second payment. |
| `POST /account/commerce/orders/:id/cancel` | Cancel only after provider state makes release safe. |
| `GET/PUT /auth/commerce/settings` | Administrator fee configuration; PUT includes the settings version. |
| `GET/POST /auth/commerce/coupons`, `PUT /auth/commerce/coupons/:id` | Administrator coupon management; updates include the coupon version. |
| `POST /payments/paypal/webhook` | Provider-signature-verified payment notifications. |

The main pages are `/shoppingArea`, `/shoppingCheckout`, and
`/adminDashboard/commerce`. PayPal returns to
`/shoppingCheckout?order=<id>&action=return` or `action=cancel`; the page then asks
the backend to verify the outcome rather than trusting the query string.

Successful responses use `{ Status: true, Result: ... }`. Failures use
`{ Status: false, Error: ... }`, sometimes with `Result.orderId` so the client can
resume an unresolved checkout. Validation/authentication/ownership/conflict errors
remain distinct from unavailable provider or server errors.

## 10. Consistency, authorization, and failure handling

| Situation or invariant | Required behavior in the current design |
|---|---|
| Profile creation or cart insertion fails | Roll back the entire non-admin registration transaction. |
| Client loses a registration response | Preserve input, refresh state, and request review before another submission; registration is not automatically retried. |
| Cart, coupon, fee, or quote changed | Reject stale versions/hashes and require another review. |
| Two buyers compete for the last stock or coupon use | Product/coupon locking and active reservations prevent both checkouts from claiming it. |
| New checkout is submitted twice | Return the order associated with the same account/request key, or reject a mismatched payload. |
| PayPal timeout or ambiguous result | Retain the order and holds; recover the same provider operation rather than assume failure or charge again. |
| Capture and cancellation race | Once capture may be in progress, cancellation cannot release stock prematurely. |
| Completed payment arrives through more than one path | Capture-ID checks and transactional settlement prevent a second inventory/cart deduction. |
| Webhook is duplicated | Verify the notification, then use its stored event ID/processed flag to avoid repeated processing. |
| Eligibility changes | Revalidate before starting capture; verified completed payment is still reconciled after capture has begun. |
| Account/session changes | Abort or ignore stale client requests and clear visible prior-account state; retain each account's database cart. |
| Database or pricing is unavailable | Show an error, not an empty cart, zero price, or successful confirmation. |

Authenticated mutations require an allowed `Origin` and the session-bound
`X-Commerce-CSRF` token. Backend ownership/role checks are authoritative even if the
frontend hides or disables a control. Webhooks use PayPal signature verification
instead of browser authentication. Provider approval URLs are restricted to approved
HTTPS PayPal hosts.

Database work uses InnoDB transactions, UTC session time, `READ COMMITTED`, and
explicit row locks. Deadlocks/lock timeouts become actionable conflicts. Foreign
recipient details are redacted when a cart line is no longer owned by its buyer.

## 11. Administration, operations, and design trade-offs

### 11.1 Admin Commerce page

The page allows an administrator to enable/disable the buyer-facing payment fee,
set its basis-point and fixed-cent components, and create/edit coupons. Coupons can
be enabled/disabled, bounded by local-time inputs converted to UTC, and limited
globally or per account. Blank usage limits mean unlimited.

This page does not configure PayPal credentials, set category membership prices,
activate memberships, or initiate refunds.

### 11.2 Payment configuration and recovery

Paid purchases require configured `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`,
`PAYPAL_MERCHANT_ID`, and `PAYPAL_WEBHOOK_ID`, a supported `PAYPAL_MODE`, and
`COMMERCE_PAYMENTS_ENABLED=true`. `COMMERCE_APP_ORIGIN` controls the browser origin
and return URLs; live mode requires HTTPS. Credentials belong in protected runtime
configuration, never in this document or source examples.

Disabling new paid purchases does not prevent carts/quotes or valid zero-total
checkout. Already-created orders still require reconciliation; removing their
original provider configuration prevents safe recovery. The order records a
provider-configuration fingerprint to prevent recovery through a different merchant.

The webhook endpoint must be configured with PayPal. Separately, run or schedule
the existing recovery command from `backend`:

```powershell
npm run payments:reconcile -- 20
```

The job processes a bounded batch and reports unresolved results. It is not started
automatically by the API server. Provider polling/recovery must not be replaced by
manually marking orders paid or blindly releasing old reservations.

Fresh databases use `datastore\Schema\BackendSchema.mysql.sql`, which includes
migrations through 028. Existing databases apply only missing migrations in order
after a verified backup and restored-copy rehearsal. Migration 009 introduced
`member_status`; migration 010 renamed it to `membership_status` without changing
stored values. Database qualifiers must match the deployment (`showcase` here;
separately maintained `uttoron` copies retain their own database name).

### 11.3 Why these choices matter

| Decision | Alternative avoided / consequence |
|---|---|
| Database-owned cart | A browser-only cart would not provide the same persistence, ownership enforcement, or cross-tab consistency. |
| Shared cart for all three line kinds | Separate carts/checkouts would duplicate totals and payment handling; typed references keep the shared flow unambiguous. |
| Integer-cent arithmetic | Avoids floating-point discrepancies between quotes, persisted totals, and provider amounts. |
| Live cart references plus order snapshots | Preserves current catalog behavior without rewriting historical purchases. |
| Local order/holds before provider calls | Makes uncertain external results recoverable without holding an open database transaction across network requests. |
| Explicit pending/uncertain states | Prefer retaining a hold for reconciliation over falsely claiming success or making stock available while payment may complete. |
| Payment and membership status kept separate | Prevents claiming an activation feature that is intentionally deferred. |

## 12. Deferred membership activation

The requested future outcome is to set the purchased member's
`membership_status = 'active'` after successful payment. No such write exists in the
current settlement flow, and this document does not implement it.

A future design must bind activation to the membership lines in the verified order,
not to every member on the buyer's account. It must be idempotent across browser
returns, retries, webhooks, and reconciliation, and recover correctly if activation
fails after provider capture.

Before implementing it, resolve:

- Whether zero-total membership orders activate the profile too.
- How/when the account receives the Member role and refreshes its session claim.
- Whether membership has a start date, expiry, or renewal policy.
- Whether refunds/reversals deactivate a profile, and how that affects existing event purchases.
- How an operator repairs a paid-but-inactive membership without charging again.

These are future business decisions, not silently assumed current behavior.

## 13. Behavioral acceptance checks and code map

The important behavior to preserve is observable at the API/database/browser level:

| Scenario | Expected result | Relevant existing test suites |
|---|---|---|
| Valid non-admin registration | One inactive member plus one correctly priced fee; drawer opens and form clears only after acknowledgement. | `MemberRegistration.integration.js`, `MemberRegistration.spec.js` |
| Registration failure or uncertain response | No partially committed profile/fee pair; unconfirmed browser input is retained. | `MemberRegistration.integration.js`, `MemberRegistration.spec.js` |
| Admin registration | Active profile and Member role without a fee. | `MemberRegistration.integration.js`, `MemberRegistration.spec.js` |
| Membership quantity/removal | Quantity stays one; unpaid removal deletes profile and fee; pending/paid removal is blocked. | `MembershipCommerce.integration.js`, `MembershipAccess.integration.js`, `MemberCommerce.spec.js` |
| Mixed cart and concurrent changes | Distinct typed products/recipients, consistent badge/totals, and stale-version rejection. | `Commerce.integration.js`, `EventShoppingCart.spec.js` |
| Coupons and fees | Memberships excluded from discount; integer rounding, usage limits, and zero-total fee waiver. | `CommerceMoney.test.js`, `Orders.integration.js`, `FreeOrders.integration.js` |
| Checkout retry and payment recovery | No duplicate order/charge/settlement; uncertain results retain holds. | `Orders.integration.js`, `PayPalClient.test.js` |
| Membership checkout succeeds | Payment/order succeeds, but membership remains inactive until activation is implemented. | `MembershipOrders.integration.js`, `MemberCommerce.spec.js` |
| Fresh install and upgrades | Equivalent schema; rename preserves profiles, links, values, and sequences. | `BackendSchema.integration.js`, `CommerceSchema.integration.js` |

Backend suites are under `backend\Tests`; browser suites are under `frontend\Tests`.
MySQL integration tests explicitly opt in and use uniquely named disposable databases.

Primary implementation references:

| Area | Files |
|---|---|
| API wiring and access | `backend\index.js`, `backend\Routes\CommerceRoutes.js`, `backend\Middlewares\CommerceAuthorization.js` |
| Cart, prices, totals, and eligibility | `backend\Utilities\CommerceStore.js`, `backend\Utilities\CommerceMoney.js`, `backend\Utilities\ProductCommerce.js` |
| Registration and unpaid cleanup | `backend\Controllers\MemberRegistration.js`, `backend\Utilities\MembershipCommerce.js` |
| Orders, settlement, and provider proof | `backend\Utilities\OrderService.js`, `backend\Services\PayPalClient.js` |
| Runtime configuration and recovery | `backend\Configurations\Commerce.js`, `backend\Jobs\ReconcilePayments.js` |
| Shared frontend state | `frontend\src\Components\CommerceProvider.jsx`, `frontend\src\Utilities\CommerceApi.js`, `frontend\src\Utilities\CartState.js` |
| Cart and checkout screens | `frontend\src\Components\UserAccess\CartContents.jsx`, `CartDrawer.jsx`, `ShoppingCheckout.jsx`, `OrderConfirmation.jsx` in the same directory |
| Registration and member status UI | `frontend\src\Components\AccountAccess\MemberRegistrationForm.jsx`, `RegisterMember.jsx`, `AccountMembers.jsx` in the same directory |
| Admin configuration | `frontend\src\Components\AdminAccess\CommerceSettings.jsx` |
| Schema and migration history | `datastore\Schema\BackendSchema.mysql.sql`, `datastore\Migrations\009_paid_membership_registration.mysql.sql`, `datastore\Migrations\010_membership_status.mysql.sql` |
