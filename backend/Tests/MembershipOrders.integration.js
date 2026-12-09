import test from "node:test";
import assert from "node:assert/strict";
import { mysqlEnabled } from "./CommerceFixtures.js";
import { orderFixture } from "./OrderFixtures.js";

async function fixture(t, enabled = true, price = 100) {
  const result = await orderFixture(t, enabled);
  const { db, store } = result;
  await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid'");
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('one@example.invalid','Non-member')");
  await db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  await db.query("UPDATE membership_prices SET price=? WHERE category='Adult'", [price]);
  const cart = await store.cart(101, false);
  await db.query(`INSERT INTO commerce_cart_items(cart_id,membership_price_id,member_id,quantity)
    SELECT ?,id,101,1 FROM membership_prices WHERE category='Adult'`, [cart.id]);
  return result;
}

async function checkout(store, orders, coupon = "") {
  const quote = await store.quote(101, coupon, false);
  return orders.checkout(101, { hash: quote.hash, coupon, key: "membership-checkout" }, false);
}

test("membership-only payment settles once without stock or activation and cannot race unpaid removal", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders, paypal } = await fixture(t);
  const order = await checkout(store, orders);
  assert.equal(order.items[0].snapshot.product_kind, "membership");
  assert.equal(order.items[0].snapshot.memberName, "Member One");
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM commerce_reservations"))[0][0].n, 0);
  const cart = await store.cart(101, false);
  const results = await Promise.allSettled([
    orders.capture(order.id, 101, false),
    store.changeCart(101, "remove", { itemId: cart.lines[0].id, version: cart.version }, false),
  ]);
  assert.equal(results[0].status, "fulfilled"); assert.equal(results[0].value.status, "paid");
  assert.equal(results[1].status, "rejected"); assert.equal(results[1].reason.status, 409);
  assert.equal((await orders.capture(order.id, 101, false)).status, "paid");
  assert.equal(paypal.captures, 1);
  assert.equal((await store.cart(101, false)).cartCount, 0);
  assert.equal((await db.query("SELECT membership_status FROM members WHERE id=101"))[0][0].membership_status, "inactive");
  assert.deepEqual((await db.query("SELECT account_role FROM account_roles WHERE account_email='one@example.invalid'"))[0], [{ account_role: "Non-member" }]);
  assert.equal((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0][0].inventory, 5);
});

test("mixed membership coupons discount only events and cancellation permits atomic unpaid removal", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await fixture(t);
  await db.query("UPDATE non_member_products SET price=20 WHERE id=101");
  await db.query("INSERT INTO commerce_coupons(code,kind,amount) VALUES('FULL','percent',10000)");
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 0 }, false);
  const order = await checkout(store, orders, "FULL");
  assert.equal(Number(order.total_cents), 10000); assert.equal(Number(order.discount_cents), 2000);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM commerce_reservations WHERE state='active'"))[0][0].n, 1);
  await orders.cancel(order.id, 101);
  const cart = await store.cart(101, false), fee = cart.lines.find((line) => line.product_kind === "membership");
  await store.changeCart(101, "remove", { itemId: fee.id, version: cart.version }, false);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE id=101"))[0][0].n, 0);
  const history = await orders.get(order.id, 101);
  assert.equal(history.items.find((line) => line.membership_price_id).snapshot.memberName, "Member One");
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 5);
});

test("membership quotes reject changed prices but approved orders retain their price snapshot", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await fixture(t);
  const quote = await store.quote(101, "", false);
  await db.query("UPDATE membership_prices SET price=120 WHERE category='Adult'");
  await assert.rejects(orders.checkout(101, { hash: quote.hash, key: "stale-membership" }, false), { status: 409 });
  const order = await checkout(store, orders);
  await db.query("UPDATE membership_prices SET price=140 WHERE category='Adult'");
  const paid = await orders.capture(order.id, 101, false);
  assert.equal(Number(paid.total_cents), 12000); assert.equal(Number(paid.items[0].unit_cents), 12000);
});

test("configured zero-price memberships complete without PayPal but remain inactive", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders, paypal } = await fixture(t, false, 0);
  const order = await checkout(store, orders);
  assert.equal(order.status, "completed"); assert.equal(order.payment_method, "none"); assert.equal(paypal.calls, 0);
  assert.equal((await db.query("SELECT membership_status FROM members WHERE id=101"))[0][0].membership_status, "inactive");
  assert.equal((await store.cart(101, false)).cartCount, 0);
});

test("membership support does not accept a missing event reservation in a mixed order", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await fixture(t);
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 0 }, false);
  const order = await checkout(store, orders);
  await db.query("DELETE FROM commerce_reservations WHERE order_id=?", [order.id]);
  await assert.rejects(orders.capture(order.id, 101, false), { status: 409 });
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 5);
  assert.equal((await db.query("SELECT membership_status FROM members WHERE id=101"))[0][0].membership_status, "inactive");
});
