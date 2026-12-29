import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, seedCommerce, mysqlEnabled } from "./CommerceFixtures.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";
import { OrderService } from "../Utilities/OrderService.js";
import { replaceMemberProducts, replaceNonMemberProducts } from "../Utilities/MemberProductWrites.js";
import { providerDouble, orderFixture, checkoutInput } from "./OrderFixtures.js";
import { commerceConfig } from "../Configurations/Commerce.js";
import { presentOrder } from "../Routes/CommerceRoutes.js";

test("development checkout settles a priced order once without PayPal and issues its event QR", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders: normal } = await orderFixture(t);
  const config = commerceConfig({}, { simulatedPayments: true });
  const paypal = providerDouble();
  paypal.config = config;
  const orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  const input = await checkoutInput(store, 101, "", "development-checkout");
  await assert.rejects(normal.checkout(101, { ...input, simulatedPayments: true }, ["Member"]), { status: 503 });
  await assert.rejects(orders.checkout(101, { ...input, hash: "0".repeat(64) }, ["Member"]), { status: 409 });
  const paid = await orders.checkout(101, input, ["Member"]);
  assert.equal(paid.status, "paid");
  assert.equal(paid.order_total, "20.50");
  assert.equal(paid.approval_url, null);
  assert.equal(paid.paypal_order_id, null);
  assert.match(paid.capture_id, /^DEV-/);
  assert.equal(presentOrder(await normal.get(paid.id, 101)).paymentMethod, "development");
  assert.equal((await orders.checkout(101, input, ["Member"])).id, paid.id);
  assert.equal((await store.cart(101)).cartCount, 0);
  assert.equal((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0][0].inventory, 3);
  assert.equal((await db.query("SELECT state FROM order_event_qr_codes WHERE order_id=?", [paid.id]))[0][0]?.state, "ready");
  assert.ok(Buffer.isBuffer(await orders.eventQr(paid.id, 101)));
  await db.query(`UPDATE order_event_qr_codes SET state='failed',token_hash=NULL,qr_png=NULL,generated_at=NULL,
    attempt_count=4,failure_code='render_failed',next_retry_at=NULL WHERE order_id=?`, [paid.id]);
  assert.ok(Buffer.isBuffer(await orders.eventQr(paid.id, 101)));
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 2 });
  const free = await orders.checkout(101, await checkoutInput(store), ["Member"]);
  assert.equal(free.payment_method, "none");
  assert.equal(free.capture_id, null);
  assert.equal(presentOrder(free).paymentMethod, "none");
  assert.equal(paypal.calls, 0);
});

test("development checkout cannot settle a pending PayPal order or accept payment webhooks", { skip: !mysqlEnabled }, async (t) => {
  const { store, orders, paypal } = await orderFixture(t, true);
  const dev = new OrderService(store, { config: commerceConfig({}, { simulatedPayments: true }) });
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const input = await checkoutInput(store);
  const pending = await orders.checkout(101, input, ["Member"]);
  await assert.rejects(dev.checkout(101, input, ["Member"]), { status: 503 });
  await assert.rejects(dev.webhook({ id: "event", event_type: "CHECKOUT.ORDER.APPROVED" }, {}), { status: 403 });
  assert.equal((await orders.get(pending.id, 101)).status, "awaiting_approval");
  assert.equal(paypal.captures, 0);
});

test("checkout persists currency amounts and collects the quoted total", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.saveCoupon({ code: "FIX", kind: "fixed", amount: 123, active: true });
  await store.saveSettings({ version: 1, fee_enabled: true, fee_basis_points: 0, fee_fixed_cents: 30 });
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  const order = await orders.checkout(101, await checkoutInput(store, 101, "FIX"), ["Member"]);
  const [[stored]] = await db.query(`SELECT order_subtotal,order_discount,order_fee,order_total,unit_price,pricing
    FROM commerce_orders o JOIN event_order_items i ON i.order_id=o.id WHERE o.id=?`, [order.id]);
  const { pricing, ...amounts } = stored;
  assert.deepEqual(amounts, { order_subtotal: "20.50", order_discount: "1.23", order_fee: "0.30", order_total: "19.57", unit_price: "10.25" });
  assert.equal(pricing.coupon.amount, "1.23"); assert.equal(pricing.settings.fee_fixed_amount, "0.30");
  assert.equal((await paypal.get(order.paypal_order_id)).purchase_units[0].amount.value, "19.57");
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
});

test("collection does not substitute another cart line for the original recipient", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  const ticket = { productId: 101, memberId: 101, quantity: 1 };
  const cart = await store.changeCart(101, "add", { ...ticket, version: 0 });
  const order = await orders.checkout(101, await checkoutInput(store), ["Member"]);
  const empty = await store.changeCart(101, "remove", { itemId: cart.lines[0].id, version: cart.version });
  await store.changeCart(101, "add", { ...ticket, version: empty.version });
  await assert.rejects(orders.capture(order.id, 101), { status: 409 });
  assert.equal(paypal.captures, 0);
  assert.equal((await orders.cancel(order.id, 101)).status, "cancelled");
});

test("missing public cart details stop payment collection", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t, true);
  await db.query("UPDATE non_member_products SET price=5 WHERE id=101");
  const cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 0 });
  const order = await orders.checkout(101, await checkoutInput(store), ["Member"]);
  await db.query("UPDATE commerce_carts SET event_line_state=JSON_REMOVE(event_line_state,?) WHERE id=?", [`$."${cart.lines[0].id}"`,cart.id]);
  await assert.rejects(orders.capture(order.id, 101), { status: 409, message: /details are missing/ });
  assert.equal(paypal.captures, 0);
});

test("checkout holds stock once, verifies capture once and preserves later cart additions", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  const quote = await store.quote(101);
  const input = { hash: quote.hash, coupon: "", key: "checkout-key-1" };
  const order = await orders.checkout(101, input, ["Member"]);
  assert.equal((await orders.checkout(101, input, ["Member"])).id, order.id);
  await assert.rejects(orders.checkout(101, { ...input, coupon: "OTHER" }, ["Member"]), { status: 409 });
  await assert.rejects(orders.get(order.id, 102), { status: 404 });
  assert.equal((await store.catalog(101, "first")).products[0].available, 3);
  await store.changeCart(101, "add", { productId: 102, memberId: 101, quantity: 1, version: 1 });
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 2 });
  const paid = await orders.capture(order.id, 101);
  assert.equal(paid.status, "paid");
  assert.equal((await db.query("SELECT state FROM order_event_qr_codes WHERE order_id=?", [order.id]))[0][0]?.state, "ready");
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
  assert.equal(paypal.captures, 1);
  const [[stock]] = await db.query("SELECT inventory,version FROM member_products WHERE id=101");
  assert.equal(stock.inventory, 3); assert.equal(stock.version, 2);
  const remaining = await store.cart(101);
  assert.equal(remaining.lines.length, 2);
  assert.equal(remaining.lines.find((line) => line.product_id === 101).quantity, 1);
  assert.equal(remaining.lines.find((line) => line.product_id === 102).quantity, 1);
  await assert.rejects(db.query("DELETE FROM events WHERE id=101"));
});

for (const feeOnly of [false, true]) test(`free products support ${feeOnly ? "waived-fee free" : "mixed paid"} checkout with correct inventory and amounts`, { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  await db.query("UPDATE member_products SET price=0 WHERE id=101");
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  assert.equal((await store.cart(101)).lines[0].unit_cents, 0);
  assert.equal((await store.quote(101)).amounts.total, 0);
  if (feeOnly) await store.saveSettings({ version: 1, fee_enabled: true, fee_basis_points: 0, fee_fixed_cents: 100 });
  else await store.changeCart(101, "add", { productId: 102, memberId: 101, quantity: 1, version: 1 });
  const quote = await store.quote(101);
  const order = await orders.checkout(101, { hash: quote.hash, coupon: "", key: "free-product" }, ["Member"]);
  assert.equal(Number(order.subtotal_cents), feeOnly ? 0 : 2000);
  assert.equal(Number(order.total_cents), feeOnly ? 0 : 2000);
  const [[line]] = await db.query("SELECT unit_price FROM event_order_items WHERE order_id=? AND product_id=101", [order.id]);
  assert.equal(line.unit_price, "0.00");
  assert.equal((await orders.capture(order.id, 101)).status, feeOnly ? "completed" : "paid");
  assert.equal((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0][0].inventory, 3);
  assert.equal((await store.cart(101)).lines.length, 0);
});

test("partial edits protect reserved inventory and block capture until the product is complete", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  const quote = await store.quote(101);
  const order = await orders.checkout(101, { hash: quote.hash, coupon: "", key: "partial-product" }, ["Member"]);
  const draft = { productId: 101, version: 1, productName: "Draft ticket", productType: "Ticket", productTarget: "Adult", eventDate: "2026-04-01" };
  await assert.rejects(replaceMemberProducts(db, "first", [draft], 1, { allowPartial: true }), /reserved units/);
  const saved = await replaceMemberProducts(db, "first", [{ ...draft, productInventory: 5 }], 1, { allowPartial: true });
  await assert.rejects(orders.capture(order.id, 101), /eligibility changed/);
  assert.equal(paypal.captures, 0);
  await replaceMemberProducts(db, "first", [{ ...saved.products[0], productPrice: "10.25" }], saved.version, { allowPartial: true });
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
  assert.equal(paypal.captures, 1);
  const [[stock]] = await db.query("SELECT inventory FROM member_products WHERE id=101");
  assert.equal(stock.inventory, 3);
});

test("coupon reservations enforce global limits concurrently and release once on cancellation", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), orders = new OrderService(store, providerDouble());
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount,max_uses,per_account) VALUES('ONLYONE','fixed',1.00,1,1)");
  for (const id of [101, 102]) await store.changeCart(id, "add", { productId: id, memberId: id, quantity: 1, version: 0 });
  const quotes = await Promise.all([101, 102].map((id) => store.quote(id, "ONLYONE")));
  const results = await Promise.allSettled([101, 102].map((id, i) => orders.checkout(id, { hash: quotes[i].hash, coupon: "ONLYONE", key: `coupon-${id}` }, ["Member"])));
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  const order = results.find((item) => item.status === "fulfilled").value;
  await orders.cancel(order.id, order.account_id); await orders.cancel(order.id, order.account_id);
  const [[usage]] = await db.query("SELECT COUNT(*) AS count FROM commerce_coupon_redemptions WHERE state='reserved'");
  assert.equal(usage.count, 0);
  assert.notEqual((await store.quote(order.account_id, "ONLYONE")).hash, quotes[order.account_id === 101 ? 0 : 1].hash);
});

for (const upgrade of ["pre008", "current"]) test(`in-flight capture defeats cancellation and honors frozen eligibility after capture starts (${upgrade})`, { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, upgrade); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  const quote = await store.quote(101), order = await orders.checkout(101, { hash: quote.hash, coupon: "", key: "capture-race" }, ["Member"]);
  await assert.rejects(replaceMemberProducts(db, "first", [{ productId: 101, version: 1, productName: "First ticket", productType: "Ticket",
    productTarget: "Adult", productPrice: "10.25", productInventory: 1, eventDate: "2026-04-01" }], 1), { status: 409 });
  let ready, resume;
  const started = new Promise((resolve) => { ready = resolve; }), gate = new Promise((resolve) => { resume = resolve; });
  const capture = paypal.capture.bind(paypal);
  paypal.capture = async (value) => { ready(); await gate; return capture(value); };
  const paying = orders.capture(order.id, 101);
  await started;
  try {
    assert.equal((await orders.get(order.id, 101)).status, "collection_pending");
    await assert.rejects(orders.cancel(order.id, 101), { status: 409 });
    await db.query("UPDATE events SET published=FALSE WHERE id=101");
    await db.query("UPDATE members SET membership_category='Senior' WHERE id=101");
  } finally { resume(); }
  assert.equal((await paying).status, "paid");
  const [[stock]] = await db.query("SELECT inventory FROM member_products WHERE id=101");
  assert.equal(stock.inventory, 3);
});

test("verified approval recovers a lost create response, deduplicates and records refunds without restocking", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const quote = await store.quote(101), order = await orders.reserve(101, { hash: quote.hash, coupon: "", key: "webhook-return" }, ["Member"]);
  await paypal.create(order);
  const event = { id: "EVENT-1", event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: order.id } };
  await assert.rejects(orders.webhook(event, { signature: "forged" }), { status: 400 });
  await orders.webhook(event, { signature: "valid" });
  assert.equal((await orders.get(order.id, 101)).status, "paid");
  assert.deepEqual(await orders.webhook(event, { signature: "valid" }), { duplicate: true });
  assert.equal(paypal.captures, 1);
  await orders.webhook({ id: "EVENT-2", event_type: "PAYMENT.CAPTURE.REFUNDED", resource: {
    id: "REFUND-1", supplementary_data: { related_ids: { order_id: order.id, capture_id: order.id } },
  } }, { signature: "valid" });
  assert.equal((await orders.get(order.id, 101)).status, "refunded");
  assert.equal((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0][0].inventory, 4);
});

test("recovery expires only definitively unpaid orders and keeps aged ambiguous creation reserved", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  let quote = await store.quote(101), order = await orders.checkout(101, { hash: quote.hash, coupon: "", key: "expire-order" }, ["Member"]);
  await db.query("UPDATE commerce_orders SET expires_at=DATE_SUB(NOW(),INTERVAL 1 HOUR) WHERE id=?", [order.id]);
  await orders.reconcile();
  assert.equal((await orders.get(order.id, 101)).status, "expired");
  quote = await store.quote(101); order = await orders.reserve(101, { hash: quote.hash, coupon: "", key: "ambiguous-order" }, ["Member"]);
  await db.query("UPDATE commerce_orders SET created_at=DATE_SUB(NOW(),INTERVAL 7 HOUR) WHERE id=?", [order.id]);
  await orders.reconcile();
  assert.equal((await orders.get(order.id, 101)).status, "reconciliation_required");
  assert.equal((await store.catalog(101, "first")).products[0].available, 4);
});

test("delayed verified capture completion survives an already-recorded provider refund", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const quote = await store.quote(101), order = await orders.checkout(101, { hash: quote.hash, coupon: "", key: "late-completion" }, ["Member"]);
  const completed = await paypal.capture(order);
  const get = paypal.get.bind(paypal);
  paypal.get = async (id) => {
    const result = await get(id);
    result.purchase_units[0].payments.captures[0].status = "REFUNDED";
    return result;
  };
  await orders.webhook({ id: "DELAYED-COMPLETION", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: {
    ...completed.purchase_units[0].payments.captures[0], supplementary_data: { related_ids: { order_id: order.id } },
  } }, { signature: "valid" });
  assert.equal((await orders.get(order.id, 101)).status, "refunded");
  assert.equal((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0][0].inventory, 4);
});

test("a changed fee quote is rejected before any reservation or provider order", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), orders = new OrderService(store, providerDouble());
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const quote = await store.quote(101);
  await store.saveSettings({ version: 1, fee_enabled: true, fee_basis_points: 200, fee_fixed_cents: 30 });
  await assert.rejects(orders.checkout(101, { hash: quote.hash, coupon: "", key: "old-fee-quote" }, ["Member"]), { status: 409 });
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM commerce_orders"))[0][0].count, 0);
  assert.equal((await store.catalog(101, "first")).products[0].available, 5);
});

test("concurrent cross-account checkout cannot oversell or overuse a coupon", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), orders = new OrderService(store, providerDouble());
  for (const id of [101, 102]) await store.changeCart(id, "add", { productId: 101, memberId: id, quantity: 4, version: 0 });
  const quotes = await Promise.all([101, 102].map((id) => store.quote(id)));
  const results = await Promise.allSettled([101, 102].map((id, index) => orders.checkout(id, { hash: quotes[index].hash, coupon: "", key: `request-${id}` }, ["Member"])));
  assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
  const order = results.find((item) => item.status === "fulfilled").value;
  assert.equal((await orders.cancel(order.id, order.account_id)).status, "cancelled");
  assert.equal((await store.catalog(101, "first")).products[0].available, 5);
  await assert.rejects(orders.capture(order.id, order.account_id), { status: 409 });
});

test("ambiguous capture retains holds and later provider proof reconciles without another charge", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const quote = await store.quote(101);
  const order = await orders.checkout(101, { hash: quote.hash, coupon: "", key: "lost-response" }, ["Member"]);
  const capture = paypal.capture.bind(paypal);
  paypal.capture = async (value) => { await capture(value); throw new Error("Lost provider response"); };
  await assert.rejects(orders.capture(order.id, 101), /Lost/);
  assert.equal((await store.catalog(101, "first")).products[0].available, 4);
  assert.equal((await orders.cancel(order.id, 101)).status, "paid");
  assert.equal(paypal.captures, 1);
});

test("an in-flight order cannot be recreated or captured under another provider configuration", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const quote = await store.quote(101);
  const order = await orders.reserve(101, { hash: quote.hash, coupon: "", key: "provider-change" }, ["Member"]);
  for (const change of [{ merchantId: "OTHER" }, { mode: "live" }, { clientId: "other-application" }]) {
    const switched = new OrderService(store, { ...paypal, config: { ...paypal.config, ...change } });
    await assert.rejects(switched.createPayment(order), { status: 503 });
  }
  await orders.createPayment(order);
  const switched = new OrderService(store, { ...paypal, config: { ...paypal.config, merchantId: "OTHER" } });
  await assert.rejects(switched.capture(order.id, 101), { status: 503 });
  await assert.rejects(switched.cancel(order.id, 101), { status: 503 });
  assert.equal((await store.catalog(101, "first")).products[0].available, 4);
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
});

test("recovery finishes its current order and stops its batch on shutdown", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), paypal = providerDouble(), orders = new OrderService(store, paypal);
  for (const owner of [101, 102]) {
    await store.changeCart(owner, "add", { productId: 101, memberId: owner, quantity: 1, version: 0 });
    const quote = await store.quote(owner);
    await orders.checkout(owner, { hash: quote.hash, coupon: "", key: `shutdown-${owner}` }, ["Member"]);
  }
  await db.query("UPDATE commerce_orders SET expires_at=DATE_SUB(NOW(),INTERVAL 1 HOUR)");
  const controller = new AbortController(), get = paypal.get.bind(paypal);
  paypal.get = async (id) => { controller.abort(); return get(id); };
  const results = await orders.reconcile(20, { signal: controller.signal });
  assert.equal(results.length, 1);
  assert.equal(results[0].status, "expired");
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM commerce_orders WHERE status='awaiting_approval'"))[0][0].count, 1);
  assert.equal((await store.catalog(101, "first")).products[0].available, 4);
});

test("paid mixed orders reserve overlapping IDs independently, protect public edits and retain later additions", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t, true);
  await db.query("UPDATE member_products SET target=NULL WHERE id=101");
  await db.query("UPDATE non_member_products SET price=2.25 WHERE id=101");
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  let cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 3, version: 1 });
  const order = await orders.checkout(101, await checkoutInput(store), ["Member"]);
  assert.equal(Number(order.total_cents), 2725); assert.equal(order.payment_method, "paypal");
  assert.equal((await store.nonMemberCatalog("first")).products[0].available, 2);
  assert.equal((await store.catalog(101, "first")).products[0].available, 3);
  const product = { productId: 101, version: 1, productName: "Public first", productType: "Ticket", productPrice: "2.25", productInventory: 2, eventDate: "2026-04-01" };
  await assert.rejects(replaceNonMemberProducts(db, "first", [product], 1), /reserved units/);
  await assert.rejects(replaceNonMemberProducts(db, "first", [{ ...product, productInventory: null }], 1, { allowPartial: true }), /reserved units/);
  cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: cart.version });
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
  assert.equal(paypal.captures, 1);
  assert.equal((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0][0].inventory, 3);
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 2);
  cart = await store.cart(101); assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0].non_member_product_id, 101); assert.equal(cart.lines[0].quantity, 1);
});

test("pre-capture member eligibility uses exact claims, current role, owned recipient and unrestricted NULL target", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t, true, "current");
  await db.query("UPDATE member_products SET target=NULL WHERE id=101");
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const order = await orders.checkout(101, await checkoutInput(store), ["Member"]);
  await assert.rejects(orders.capture(order.id, 101, false), { status: 403 });
  await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid'");
  await assert.rejects(orders.capture(order.id, 101), { status: 403 });
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('one@example.invalid','Member')");
  await db.query("UPDATE members SET account_email='two@example.invalid' WHERE id=101");
  await assert.rejects(orders.capture(order.id, 101), { status: 409 });
  assert.equal((await store.cart(101)).lines[0].first_name, null);
  await db.query("UPDATE members SET account_email='one@example.invalid',membership_category='Senior' WHERE id=101");
  assert.equal(paypal.captures, 0);
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
  assert.equal(paypal.captures, 1);
});
