import test from "node:test";
import assert from "node:assert/strict";
import { mysqlEnabled, insertCartItem } from "./CommerceFixtures.js";
import { orderFixture, providerDouble } from "./OrderFixtures.js";
import { OrderService } from "../Utilities/OrderService.js";
import { commerceConfig } from "../Configurations/Commerce.js";

async function fixture(t, enabled = true, price = 100) {
  const result = await orderFixture(t, enabled, "current");
  const { db, store } = result;
  await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid'");
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('one@example.invalid','Non-member')");
  await db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  await db.query("UPDATE membership_prices SET price=? WHERE category='Adult'", [price]);
  const cart = await store.cart(101, false);
  const [[membership]] = await db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  await insertCartItem(db, "membership", { cart_id: cart.id, membership_price_id: membership.id, member_id: 101 });
  return result;
}

async function checkout(store, orders, coupon = "") {
  const quote = await store.quote(101, coupon, false);
  return orders.checkout(101, { hash: quote.hash, coupon, key: "membership-checkout" }, []);
}

test("development simulated membership payment activates its member when paid", { skip: !mysqlEnabled }, async (t) => {
  const { db, store } = await fixture(t);
  const paypal = providerDouble();
  paypal.config = commerceConfig({}, { simulatedPayments: true });
  const orders = new OrderService(store, paypal);
  const order = await checkout(store, orders);
  assert.equal(order.status, "paid");
  assert.match(order.capture_id, /^DEV-/);
  assert.equal((await db.query("SELECT membership_status FROM members WHERE id=101"))[0][0].membership_status, "active");
  assert.equal((await store.cart(101, false)).cartCount, 0);
});

test("membership-only payment settles once without stock or activation and cannot race unpaid removal", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders, paypal } = await fixture(t);
  const order = await checkout(store, orders);
  assert.equal(order.items[0].product_snapshot.product_kind, "membership");
  assert.equal(order.items[0].product_snapshot.memberName, "Member One");
  assert.equal("memberId" in order.items[0].product_snapshot, false);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM commerce_reservations"))[0][0].n, 0);
  const cart = await store.cart(101, false);
  const results = await Promise.allSettled([
    orders.capture(order.id, 101, false),
    store.changeCart(101, "remove", { itemId: cart.lines[0].id, version: cart.version }, false),
  ]);
  assert.equal(results[0].status, "fulfilled"); assert.equal(results[0].value.status, "paid");
  assert.equal(results[1].status, "rejected"); assert.equal(results[1].reason.status, 409);
  assert.equal((await orders.capture(order.id, 101, false)).status, "paid");
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM order_event_qr_codes WHERE order_id=?", [order.id]))[0][0].count, 0);
  assert.equal(paypal.captures, 1);
  assert.equal((await store.cart(101, false)).cartCount, 0);
  assert.equal((await db.query("SELECT registration_cart_item_id FROM members WHERE id=101"))[0][0].registration_cart_item_id, null);
  assert.equal((await db.query("SELECT membership_status FROM members WHERE id=101"))[0][0].membership_status, "inactive");
  assert.deepEqual((await db.query("SELECT account_role FROM account_roles WHERE account_email='one@example.invalid'"))[0], [{ account_role: "Non-member" }]);
  assert.equal((await db.query("SELECT inventory FROM member_products WHERE id=101"))[0][0].inventory, 5);
});

test("mixed membership coupons discount only events and cancellation permits atomic unpaid removal", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await fixture(t);
  await db.query("UPDATE non_member_products SET price=20 WHERE id=101");
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount) VALUES('FULL','percent',10000)");
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 0 }, false);
  const order = await checkout(store, orders, "FULL");
  assert.equal(Number(order.total_cents), 10000); assert.equal(Number(order.discount_cents), 2000);
  const [lines] = await db.query(`SELECT order_id,unit_price,cart_item_id FROM event_order_items WHERE order_id=?
    UNION ALL SELECT order_id,unit_price,cart_item_id FROM membership_order_items WHERE order_id=?`, [order.id, order.id]);
  assert.deepEqual(lines.map((item) => [item.order_id, item.unit_price]).sort(), [[order.id, "100.00"], [order.id, "20.00"]]);
  assert.equal(new Set(lines.map((item) => item.cart_item_id)).size, 2);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM commerce_reservations WHERE state='active'"))[0][0].n, 1);
  await orders.cancel(order.id, 101);
  const cart = await store.cart(101, false), fee = cart.lines.find((line) => line.product_kind === "membership");
  await store.changeCart(101, "remove", { itemId: fee.id, version: cart.version }, false);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE id=101"))[0][0].n, 0);
  const history = await orders.get(order.id, 101);
  assert.equal(history.items.find((line) => line.membership_price_id).product_snapshot.memberName, "Member One");
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 5);
});

test("one capture settles both line tables and consumes only the event inventory", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders, paypal } = await fixture(t);
  await db.query("UPDATE non_member_products SET price=5.25 WHERE id=101");
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 2, version: 0 }, false);
  await db.query("UPDATE event_cart_items SET item_version=4");
  await db.query("UPDATE membership_cart_items SET item_version=7");
  const order = await checkout(store, orders);
  const [eventCart] = await db.query("SELECT id,cart_id FROM event_cart_items");
  const [membershipCart] = await db.query("SELECT id,cart_id FROM membership_cart_items");
  assert.equal(eventCart.length, 1); assert.equal(membershipCart.length, 1);
  assert.equal(eventCart[0].cart_id, membershipCart[0].cart_id);
  assert.notEqual(eventCart[0].id, membershipCart[0].id);
  const paid = await orders.capture(order.id, 101, false);
  assert.equal(paid.status, "paid");
  assert.equal(Number(paid.total_cents), 11050);
  assert.deepEqual(paid.items.map((item) => [item.cart_item_id,item.cart_item_version]).sort((a,b) => a[0]-b[0]),
    [[membershipCart[0].id,7],[eventCart[0].id,4]].sort((a,b) => a[0]-b[0]));
  assert.deepEqual(paid.items.map((item) => item.product_snapshot.product_kind).sort(), ["membership", "non-member"]);
  assert.equal((await orders.capture(order.id, 101, false)).id, order.id);
  assert.equal(paypal.captures, 1);
  assert.equal((await store.cart(101, false)).cartCount, 0);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM event_cart_items"))[0][0].n, 0);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM membership_cart_items"))[0][0].n, 0);
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 3);
});

test("membership quotes reject changed prices but approved orders retain their price snapshot", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await fixture(t);
  const quote = await store.quote(101, "", false);
  await db.query("UPDATE membership_prices SET price=120 WHERE category='Adult'");
  await assert.rejects(orders.checkout(101, { hash: quote.hash, key: "stale-membership" }, []), { status: 409 });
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
