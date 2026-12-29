import test from "node:test";
import assert from "node:assert/strict";
import { mysqlEnabled } from "./CommerceFixtures.js";
import { orderFixture, checkoutInput } from "./OrderFixtures.js";
import { OrderService } from "../Utilities/OrderService.js";
import { presentOrder } from "../Routes/CommerceRoutes.js";

test("mixed free completion persists immutable lines, consumes typed stock and replays with no PayPal configuration", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t);
  await db.query("UPDATE member_products SET price=0,target=NULL WHERE id=101");
  await store.saveSettings({ version: 1, fee_enabled: true, fee_basis_points: 290, fee_fixed_cents: 100 });
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 3, version: 1 });
  const input = await checkoutInput(store), order = await orders.checkout(101, input, ["Member"]);
  assert.equal(order.status, "completed"); assert.equal(order.payment_method, "none");
  assert.equal((await db.query("SELECT state FROM order_event_qr_codes WHERE order_id=?", [order.id]))[0][0]?.state, "ready");
  assert.equal(Number(order.fee_cents), 0); assert.equal(Number(order.total_cents), 0);
  assert.equal(order.items.length, 2); assert.equal(order.paypal_order_id, null); assert.equal(order.capture_id, null);
  assert.equal(presentOrder(order).paymentMethod, "none");
  assert.equal(order.items.find((line) => line.product_snapshot.product_kind === "non-member").product_snapshot.memberName, null);
  assert.deepEqual((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0], [{ inventory: 3 }]);
  assert.deepEqual((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0], [{ inventory: 2 }]);
  assert.equal((await store.context(101)).pendingOrderId, null);
  const cart = await store.cart(101); assert.equal(cart.cartCount, 0); assert.equal(cart.version, 3);
  const switched = new OrderService(store, { config: {} });
  assert.equal((await switched.checkout(101, input, ["Member"])).id, order.id);
  for (const action of ["capture", "cancel"]) assert.equal((await switched[action](order.id, 101)).status, "completed");
  assert.deepEqual(await switched.reconcile(), []);
  assert.equal(paypal.calls, 0);
  await assert.rejects(orders.checkout(101, { ...input, coupon: "CHANGED" }, ["Member"]), { status: 409 });
  await db.query("UPDATE non_member_products SET name='Changed' WHERE id=101");
  assert.equal((await orders.get(order.id, 101)).items.find((line) => line.product_snapshot.product_kind === "non-member").product_snapshot.name, "Public first");
});

test("concurrent identical free completion succeeds once and returns the same persisted order", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t);
  await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid'");
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 2, version: 0 }, false);
  const input = await checkoutInput(store);
  const results = await Promise.all([orders.checkout(101, input, []), orders.checkout(101, input, [])]);
  assert.equal(results[0].id, results[1].id);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM commerce_orders"))[0][0].count, 1);
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 3);
  assert.equal((await store.cart(101)).version, 2); assert.equal(paypal.calls, 0);
});

test("last public stock is never oversold by simultaneous free and paid checkout", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await orderFixture(t, true);
  await db.query("UPDATE non_member_products SET price=10,inventory=1 WHERE id=101");
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount,max_uses) VALUES('FREE','percent',10000,1)");
  for (const owner of [101, 102]) await store.changeCart(owner, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 0 });
  const inputs = await Promise.all([checkoutInput(store, 101, "FREE"), checkoutInput(store, 102)]);
  const results = await Promise.allSettled([101,102].map((owner, i) => orders.checkout(owner, inputs[i], ["Member"])));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.find((result) => result.status === "rejected").reason.status, 409);
  const winner = results.find((result) => result.status === "fulfilled").value;
  if (winner.payment_method === "paypal") assert.equal((await orders.capture(winner.id, winner.account_id)).status, "paid");
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 0);
});

test("free coupon global and per-account limits serialize and reject reuse without side effects", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t);
  await db.query("UPDATE non_member_products SET price=10");
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount,max_uses,per_account) VALUES('ONEFREE','fixed',10.00,1,1)");
  for (const owner of [101, 102]) await store.changeCart(owner, "add", { productKind: "non-member", productId: owner, quantity: 1, version: 0 });
  const inputs = await Promise.all([101,102].map((owner) => checkoutInput(store, owner, "ONEFREE")));
  const results = await Promise.allSettled([101,102].map((owner, i) => orders.checkout(owner, inputs[i], ["Member"])));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.find((result) => result.status === "rejected").reason.status, 409);
  const winner = results.find((result) => result.status === "fulfilled").value;
  assert.equal(winner.status, "completed");
  const cart = await store.cart(winner.account_id);
  await store.changeCart(winner.account_id, "add", { productKind: "non-member", productId: winner.account_id, quantity: 1, version: cart.version });
  await db.query("UPDATE commerce_coupons SET max_uses=NULL");
  await assert.rejects(store.quote(winner.account_id, "ONEFREE"), { status: 409 });
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM commerce_coupon_redemptions WHERE state='consumed'"))[0][0].count, 1);
  assert.equal(paypal.calls, 0);
});

test("a settlement failure rolls back order, stock, reservations, coupon and cart before safe retry", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t);
  await db.query("UPDATE non_member_products SET price=10 WHERE id=101");
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount,max_uses) VALUES('ROLLBACK','percent',10000,1)");
  const cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 2, version: 0 });
  const input = await checkoutInput(store, 101, "ROLLBACK");
  await db.query("CREATE TRIGGER fail_free_settlement BEFORE UPDATE ON commerce_coupon_redemptions FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Injected settlement failure'");
  await assert.rejects(orders.checkout(101, input, ["Member"]), /Injected settlement failure/);
  for (const table of ["commerce_orders", "event_order_items", "membership_order_items", "commerce_reservations", "commerce_coupon_redemptions"]) {
    assert.equal((await db.query(`SELECT COUNT(*) AS count FROM ${table}`))[0][0].count, 0, table);
  }
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 5);
  assert.deepEqual(await store.cart(101), cart);
  await db.query("DROP TRIGGER fail_free_settlement");
  assert.equal((await orders.checkout(101, input, ["Member"])).status, "completed"); assert.equal(paypal.calls, 0);
});

test("stale free quote, membership and malicious client total cannot bypass locked current pricing", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, paypal, orders } = await orderFixture(t);
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 0 });
  const input = await checkoutInput(store);
  await db.query("UPDATE non_member_products SET price=10,version=version+1 WHERE id=101");
  await assert.rejects(orders.checkout(101, { ...input, total: 0 }, ["Member"]), { status: 409 });
  await assert.rejects(orders.checkout(101, { ...await checkoutInput(store), total: 0 }, ["Member"]), { status: 503 });
  await db.query("UPDATE member_products SET price=0 WHERE id=101");
  await store.changeCart(102, "add", { productId: 101, memberId: 102, quantity: 1, version: 0 });
  const memberInput = await checkoutInput(store, 102);
  await assert.rejects(orders.checkout(102, memberInput, []), { status: 403 });
  await db.query("UPDATE members SET membership_category='Senior' WHERE id=102");
  await assert.rejects(orders.checkout(102, memberInput, ["Member"]), { status: 409 });
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM commerce_orders"))[0][0].count, 0);
  assert.equal(paypal.calls, 0);
});

test("an unresolved paid checkout blocks a new free order until safe cancellation", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await orderFixture(t, true);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const paid = await orders.checkout(101, await checkoutInput(store), ["Member"]);
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount) VALUES('FREE','percent',10000)");
  const input = await checkoutInput(store, 101, "FREE", "new-free-checkout");
  await assert.rejects(orders.checkout(101, input, ["Member"]), { status: 409, orderId: paid.id });
  await orders.cancel(paid.id, 101);
  const free = await orders.checkout(101, await checkoutInput(store, 101, "FREE", "new-free-checkout"), ["Member"]);
  assert.equal(free.status, "completed");
});
