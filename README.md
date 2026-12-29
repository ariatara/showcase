# Showcase

For the current architecture, contributor workflow, verified setup path, and known
limitations, see [New Contributor Onboarding Design](docs/contributor-onboarding-design.md).

For registration fees, carts, checkout, payments, and their database relationships,
see [Commerce Design](docs/commerce-design.md).

Steps for running the project locally on development box:

1. Installations:

   i. MySQL server
   ii. MySQL client (DBSchema or similar)
   iii. Node.js
   iv. Express.js

2. Clone the repository https://github.com/ariatara/showcase.git.

3. Open the MySQL client and create a database named "showcase" (can be anything but will need less changes in the steps below).

4. Open the SQL Editor window (this may vary with the MySQL client you are using) and paste the script from showcase\datastore\Schema\BackendSchema.mysql.sql

5. Select the Run Script option (this may vary with the MySQL client you are using) which will create and pre-populate some of the tables.

   The schema includes migrations 001-033. Do not run those migrations after a fresh installation. For an existing database, back up first, rehearse on a restored copy, and apply only missing migrations in order. Pause checkout and reconciliation for 011; stop application writers for 012-028 and deploy the updated backend before resuming them. Migration 012 converts stored cent amounts to decimal order-currency units. Migrations 013-014 consolidate event product IDs on order lines and preserve the recorded role as `product_role`, without guessing roles for historical purchases.

   Migration 015 renames `snapshot` to `product_snapshot` on the legacy `commerce_order_items` table without rewriting its JSON. For a database installed from the 014 consolidated schema, run `ALTER TABLE showcase.order_items RENAME COLUMN snapshot TO product_snapshot;` instead.

   Select the target database (`USE showcase;`) before running migration 016. It drops the order line's `member_id` and its foreign key from either table layout. The buyer remains on the parent order; cart recipient references are unchanged.

   With the same database selected, migration 017 renames the item table to `event_order_items` and moves membership fee lines into `membership_order_items`. Both tables keep the original `order_id`, line IDs, prices, and snapshots. A mixed cart still checks out as one order with one payment.

   Migration 018 splits cart lines into `event_cart_items` and `membership_cart_items`. Both remain attached to the same cart and share its version and checkout. Select the target database first.

   Migration 019 aligns event cart references with event order lines: both use `product_id` and `event_id`. Generated catalog references retain separate member and public product foreign keys. A product moved to another event must be added again to refresh its cart line.

   Migration 020 removes `cart_item_ids`, transferring its high-water mark to `last_cart_item_id` on the existing settings row. Both cart tables must allocate IDs through the shared transactional counter, including any external writers; do not insert arbitrary IDs or reset the counter.

   Migration 021 keeps seven event-item columns and records the verified role at addition; checkout revalidates the role. Migrated cart roles remain NULL because their original claims are unavailable.

   Migration 022 copies each line's recipient and revision to `event_line_state` on its cart, verifies the copy, then drops `event_cart_item_details`. Use the cart service for writes: it locks the parent and maintains the state entry and event item in one transaction. Run the migration using a MySQL client that supports `DELIMITER` and an account permitted to create views and triggers.

   Migration 023 replaces `membership_cart_items.member_id` with the parent cart's `account_id`. The registered person's profile points to its fee via `members.registration_cart_item_id` until the line is removed or settled. If a legacy profile has multiple outstanding fee lines, the migration stops before changing the schema; reconcile those lines before retrying.

   Migration 024 moves each event line's existing revision from cart JSON to `event_cart_items.item_version`, leaving the recipient in the JSON. New lines start at 1. Quantity changes increment `item_version`; `product_version` tracks the catalog product separately. Missing or invalid line state stops the migration before it changes the table.

   Migration 025 enforces the cart revision on new event and membership order lines. MySQL rejects an insert unless `(cart_item_id, cart_item_version)` matches `(id, item_version)` in the buyer's corresponding cart table. Once inserted, the reference cannot be updated. The migration does not rewrite existing orders or require historical cart rows to still exist.

   Migration 026 removes `event_cart_lines` without changing cart data. Apply **one** `026_remove_event_cart_lines.mysql.sql`: the file in `datastore\Migrations` for `commerce_carts`, or the one in `datastore\Migrations\consolidated` for `order_carts`. Each checks the cart foreign key before replacing the triggers. Keep writers and reconciliation stopped until the updated backend is deployed.

   Migration 027 drops the event-cart insert trigger and the three triggers that guarded deletion of its member and catalog references. Use the cart service to validate recipients and products and merge duplicate additions. Direct SQL writes bypass those application checks. The order-version and unpaid-registration triggers are unchanged.

   Migration 028 drops the remaining five triggers and the `order_source_carts` invoker view on either layout. It does not change table data or foreign keys. Checkout still records the buyer's cart-line revisions, and the member API protects linked fees. Direct SQL writes no longer enforce those rules.

   Migration 029 creates `order_event_qr_codes` using the order parent referenced by `event_order_items`. Migration 030 versions the QR payload and queues existing token-only codes for regeneration. The QR payload includes the order ID, buyer name and email, and event/product/date/quantity details; long payloads use DEFLATE in the `evtqr:v2z:` format. Deploy the schema first, then the backend and [recurring QR worker](#event-qr-worker), then View Orders.

   Migration 031 adds persistent editable main-menu storage and seeds the current menu once. Apply it before deploying the editable main menu to an existing database; both the public menu and the administrator editor require these tables. Fresh installations already include the same schema and defaults.

   Migration 032 adds optional links to published CMS pages on top-level menu items without modifying existing menu entries. Apply it before deploying the updated main menu.

   Migration 033 allows a NULL password for Google-only accounts and adds Google identities and short-lived challenges. Existing passwords and roles are preserved. Apply it before enabling [Sign in with Google](#sign-in-with-google).

   Member Product Target **None** means no membership-category restriction; it is stored as NULL, not as a category. Member access and account ownership are still required. Products missing name, type, price, inventory, or date remain drafts and are not shown in Event View.

6. Update the database connection details in showcase/backend/Utilities/Datastore.js (if database name is showcase update "user:" and "password:", else update "database" also)

7. In showcase/backend run "npm install" at the terminal. This will install all the dependencies for the backend service in node_modules folder.

8. In showcase/backend run "npm start" at the terminal. This should bring up the backend service. You should see the following lines:
   Server is running.
   Database connection successful

   To test paid checkout without PayPal, use `npm run dev` **instead of** `npm start` in `backend`
   with a local development database. Choose **Complete test order** in checkout. No money is charged,
   but the order is saved, inventory is consumed, and purchased items leave the cart. The confirmation
   page generates the order's event QR on demand.
   Restart with `npm start` for normal PayPal checkout.

9. In showcase/frontend run "npm install" at the terminal. This will install all the dependencies for the frontend service in node_modules folder.

10. In showcase/frontend run "npm run dev" at the terminal. This should bring up the frontend service. You should see similar to following lines:
    ➜ Local: http://localhost:5173/
    ➜ Network: use --host to expose
    ➜ press h + enter to show help

11. Go to the Local URL in the above step in a browser. The browser should display the login page.

12. Select the button: "Don't have an account? Sign up here."

13. Enter the details and create your first account. After the account is created successfully you will be sent to the login page.

14. Enter your login details and you will be sent to the Account Dashboard page.

15. Register a member by selecting the Register Member option on the left vertical navigation bar.

16. Complete the member details and a valid email address. Non-administrators add an inactive member and its category-priced fee to the cart together; administrators register active members for free. Membership fees cannot be discounted. Payment does not yet activate a membership. Remove an unpaid membership to change its details; pending or paid registrations cannot be removed. The Member List displays each member's status.

17. Select the Logout option on the left vertical navigation bar.

18. Again select the button: "Don't have an account? Sign up here."

19. Enter another details and create your second account. After the account is created successfully you will be sent to the login page.

20. Open the SQL Editor window (this may vary with the MySQL client you are using) and paste the following script:
    INSERT INTO showcase.account_roles
    (account_email, account_role) VALUES ("<Enter the email address of the second account>", "Administrator");

21. Select the Run Script option (this may vary with the MySQL client you are using) which will give the second account the "Administrator" role.

22. Enter your login details of the second account and you will be sent to the Administrator Dashboard page.

23. Play around with the options available. Please enter issues in Github as you find them.

24. Many of the buttons are work to be done.

25. Do not remove anything from .gitignore file if you need to edit it.

## Sign in with Google

Google sign-in is **off by default**. Deploy the schema first (on a database at 032, run
`datastore/Migrations/033_google_login.mysql.sql` once), install the locked backend packages
with `npm ci`, then deploy the server and frontend.

1. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), configure Branding
   (name, support and contact emails, homepage, privacy policy and authorized domains) and
   choose an External audience for a public site. Add test users while the app is in Testing.
   Create a **Web application** OAuth client per environment. In **Authorized JavaScript origins**,
   add the exact frontend origin, e.g. `http://localhost:5173` for local development and your
   actual HTTPS site origin for production. Use no paths. This is a Google Identity Services
   popup with a JavaScript callback, not a redirect or Gmail API integration. No client secret,
   mailbox access, refresh tokens or One Tap setup is needed.
2. Set the following in the backend environment (or local `backend/.env`) and restart the server:

   ```dotenv
   COMMERCE_APP_ORIGIN=http://localhost:5173
   GOOGLE_CLIENT_ID=replace-with-your-web-client-id.apps.googleusercontent.com
   GOOGLE_LOGIN_ENABLED=true
   GOOGLE_SIGNUP_ENABLED=true
   ```

   Use the same hostname for frontend and API so the existing login cookie works. Do not
   mix localhost and 127.0.0.1. The default API is `http://localhost:3000`. For staging or
   production set `VITE_API_ORIGIN` at frontend build time to the HTTPS API origin on the
   same host, and set `COMMERCE_APP_ORIGIN` to the exact HTTPS frontend origin (no trailing
   slash). Keep the API origin and frontend origins consistent across all instances.
   The API returns only the enable flag on `GET /user/google/config`; the button receives
   the public client ID and a five-minute nonce from the challenge endpoint.
3. If applicable, allow the [GIS script, frames, styles and connections in CSP](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid).
   For popup compatibility without FedCM, use `Cross-Origin-Opener-Policy: same-origin-allow-popups`.
   Share MySQL across API instances. The Google POST limit is 30 requests per minute per IP
   per process; configure appropriate client IP forwarding and a shared limit at the edge
   when using proxies or multiple instances. Never log request bodies, tokens or cookies.
4. In staging, use a real Google test account to check popup cancellation, new signup,
   logout, returning login and checkout return. Gmail and verified Google Workspace users
   can confirm their names and agreement to register as a **Non-member**, without a site
   password. Existing password users must sign in and go to **Account Settings**, confirm
   their password and choose the matching verified Google email. Verify their account,
   orders, cart and roles stay unchanged. Administrators must use password login; do not
   promote a Google-only account without a password sign-in method. Verify Google-only
   accounts cannot use password reset. Finish Google branding and publishing requirements
   before enabling production.

To pause registration, set `GOOGLE_SIGNUP_ENABLED=false` and restart. Leave
`GOOGLE_LOGIN_ENABLED=true` for linked users. Turning off login prevents Google-only users
from signing in until it is restored. Do not drop the identity table during rollback.

Automated checks: run `npm test` in each project, `npm run test:e2e -- GoogleLogin.spec.js`
in the frontend, and `node --test Tests/GoogleLogin.integration.js` in the backend with
`EVENT_TEST_MYSQL=1` and the `MYSQL_TEST_*` connection settings for a disposable test server.
The browser and integration tests simulate Google; they do not replace the staging popup check.

## Event QR worker

New settled event orders generate their QR before checkout returns. The recurring worker fills in
historical orders and retries generation or storage failures. Previously issued token-only codes are
requeued by migration 030 and regenerate with the detail payload.

After rehearsing migrations 029 and 030 on a restored copy, install the backend dependencies with `npm ci`.
On the backend host, adjust `User`, `WorkingDirectory` and the Node path in `backend/Jobs/showcase-order-qr.service`
for the deployment. Install it and `showcase-order-qr.timer` in `/etc/systemd/system/`, run
`systemctl daemon-reload` and `systemctl enable --now showcase-order-qr.timer`, and verify it with
`systemctl list-timers showcase-order-qr.timer`. The timer runs a bounded job at boot and a minute after
each run. On other hosts schedule `npm run orders:qr -- run 50` every minute from `backend`.
Use the same database as the app. No PayPal configuration, checkout callback or buyer visit is required.

From `backend`, use `npm run orders:qr -- run 100 10` for up to ten batches of 100 historical or new
orders, and repeat as needed. Discovery starts again on every invocation; stopping mid-run is safe.
Monitor exit status and `npm run orders:qr -- counts` (eligible, missing, pending, ready, retrying, failed).
Backfill is complete when ready equals eligible and the backlog is empty. Failures retry after 1, 2, 4
and 8 minutes, then stop. After fixing the cause, `npm run orders:qr -- retry 50` requeues up to 50
eligible failures for the next run. Ready rows are never regenerated.

Treat the PNG as a credential. Only its random token's SHA-256 digest is indexed. Refunds and reversals
prevent subsequent downloads but cannot recall existing copies. Any future redemption must recheck current
eligibility and use only the order's event lines.
