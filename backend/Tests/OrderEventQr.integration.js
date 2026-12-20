import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import Express from "express";
import CookieParser from "cookie-parser";
import JWToken from "jsonwebtoken";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { SECRETS } from "../Configurations/Secrets.js";
import { commerceRouters } from "../Routes/CommerceRoutes.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";
import { OrderService } from "../Utilities/OrderService.js";
import { generateOrderEventQrs, renderEventQr, qrCounts, retryFailed } from "../Utilities/OrderEventQr.js";
import { commerceDatabase, runSql, seedCommerce, mysqlEnabled } from "./CommerceFixtures.js";
import { providerDouble, orderFixture, checkoutInput } from "./OrderFixtures.js";

const event = (db, id, product = 101) => db.query(`INSERT INTO event_order_items
  (order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
  VALUES(?,?,?,?,1,1,2,10,'{"name":"Ticket"}')`, [id, product, product, product]);
const membership = (db, id) => db.query(`INSERT INTO membership_order_items
  (order_id,membership_price_id,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot)
  SELECT ?,id,1,1,1,100,'{"name":"Private membership"}' FROM membership_prices WHERE category='Adult'`, [id]);

async function paid(db, legacy, status = "paid", confirmed = true) {
  const id = randomUUID();
  const columns = legacy ? "commerce_orders" : "product_orders";
  const fields = legacy ? "pricing,expires_at,created_at,status,capture_id" :
    "order_pricing,checkout_expires_at,order_created_at,order_status,payment_id";
  await db.query(`INSERT INTO ${columns}(id,account_id,cart_version,order_subtotal,order_discount,order_fee,order_total,
    idempotency_key,payload_hash,${fields}) VALUES(?,101,1,140,0,0,140,?,'hash',JSON_OBJECT(),NOW(),
    '2020-01-01 00:00:00.123456',?,?)`, [id, id, status, confirmed ? id : null]);
  return id;
}

for (const layout of ["fresh", "product migration", "commerce migration"]) {
  test(`${layout}: historical mixed order has one stable QR for only its event lines`, { skip: !mysqlEnabled }, async (t) => {
    const legacy = layout === "commerce migration";
    const { db, connect } = await commerceDatabase(t, legacy ? "current" : false);
    await seedCommerce(db);
    const store = new CommerceStore(connect), orders = new OrderService(store, providerDouble());
    const id = await paid(db, legacy), fee = await paid(db, legacy);
    await event(db, id); await event(db, id, 102); await membership(db, id); await membership(db, fee);
    if (layout === "product migration") {
      const [[row]] = await db.query("SELECT DATABASE() AS db");
      await db.query("DROP TABLE order_event_qr_codes");
      await runSql(db, "../../datastore/Migrations/029_order_event_qr_codes.mysql.sql", row.db);
      await runSql(db, "../../datastore/Migrations/030_order_event_qr_details.mysql.sql", row.db);
    }
    assert.equal((await qrCounts(store)).missing, 1);
    await assert.rejects(orders.eventQr(id, 101), { status: 409 });
    await assert.rejects(orders.eventQr(fee, 101), { status: 404 });
    await assert.rejects(db.query("INSERT INTO order_event_qr_codes(order_id,state) VALUES(?,'ready')", [id]),
      { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    await Promise.all([generateOrderEventQrs(store), generateOrderEventQrs(store)]);
    const png = await orders.eventQr(id, 101);
    const { data, width, height } = PNG.sync.read(png);
    const decoded = jsQR(new Uint8ClampedArray(data), width, height).data;
    assert.ok(decoded.startsWith("evtqr:v2:"));
    const payload = JSON.parse(decoded.slice("evtqr:v2:".length));
    assert.equal(payload.version, 2);
    assert.equal(payload.orderId, id);
    assert.deepEqual(payload.buyer, { name: "Test One", email: "one@example.invalid" });
    assert.deepEqual(payload.events, [
      { name: "First", products: [{ name: "Ticket", eventDate: "2026-04-01", quantity: 2 }] },
      { name: "Second", products: [{ name: "Ticket", eventDate: "2026-04-02", quantity: 2 }] },
    ]);
    const hash = createHash("sha256").update(Buffer.from(payload.token, "base64url")).digest();
    const [lines] = await db.query(`SELECT event_id,product_quantity FROM order_event_qr_codes q
      JOIN event_order_items i USING(order_id) WHERE token_hash=? ORDER BY event_id`, [hash]);
    assert.deepEqual(lines, [{ event_id: 101, product_quantity: 2 }, { event_id: 102, product_quantity: 2 }]);
    await generateOrderEventQrs(store);
    const [saved] = await db.query("SELECT * FROM order_event_qr_codes");
    assert.equal(saved.length, 1);
    assert.ok(saved[0].qr_png.equals(png) && saved[0].token_hash.equals(hash));
    const { orders: rows } = await orders.list(101);
    assert.equal(rows.find((row) => row.id === id).eventQr, "ready");
    assert.deepEqual(rows.find((row) => row.id === id).eventNames, ["First", "Second"]);
    assert.equal(rows.find((row) => row.id === fee).eventQr, "ineligible");
    assert.deepEqual(rows.find((row) => row.id === fee).eventNames, []);
    assert.equal(rows[0].total, 14000);
    assert.equal(rows[0].currency, "USD");
  });
}

test("migration 030 requeues token-only QR codes for detail regeneration", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await orderFixture(t);
  const id = await paid(db, true);
  await event(db, id);
  await db.query("ALTER TABLE order_event_qr_codes DROP COLUMN payload_version");
  await db.query(`INSERT INTO order_event_qr_codes(order_id,token_hash,qr_png,state,attempt_count,next_retry_at,generated_at)
    VALUES(?,?,?,'ready',3,NULL,NOW(6))`, [id, Buffer.alloc(32, 1), Buffer.from([1])]);
  const [[database]] = await db.query("SELECT DATABASE() AS name");
  await runSql(db, "../../datastore/Migrations/030_order_event_qr_details.mysql.sql", database.name);
  const [[row]] = await db.query(`SELECT state,payload_version,token_hash,qr_png,attempt_count,next_retry_at,generated_at
    FROM order_event_qr_codes WHERE order_id=?`, [id]);
  assert.equal(row.state, "pending");
  assert.equal(row.payload_version, 1);
  assert.equal(row.token_hash, null);
  assert.equal(row.qr_png, null);
  assert.equal(row.attempt_count, 0);
  assert.ok(row.next_retry_at);
  assert.equal(row.generated_at, null);
});

test("only committed capture qualifies and bounded backfill resumes pending work without charging", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders, paypal } = await orderFixture(t, true);
  await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  const order = await orders.checkout(101, await checkoutInput(store), ["Member"]);
  await db.beginTransaction();
  try {
    await db.query("UPDATE commerce_orders SET status='paid',capture_id=? WHERE id=?", [order.id, order.id]);
    assert.equal((await generateOrderEventQrs(store)).published, 0);
  } finally { await db.rollback(); }
  assert.equal((await orders.capture(order.id, 101)).status, "paid");
  const calls = paypal.calls;
  await db.query("INSERT INTO order_event_qr_codes(order_id) VALUES(?)", [order.id]);
  for (let i = 0; i < 3; i++) await event(db, await paid(db, true));
  assert.equal((await generateOrderEventQrs(store, { limit: 1, batches: 2 })).published, 2);
  assert.equal((await qrCounts(store)).missing, 1);
  await generateOrderEventQrs(store);
  assert.equal((await qrCounts(store)).ready, 4);
  assert.equal(paypal.calls, calls);
  assert.equal(paypal.captures, 1);
});

test("failed rendering backs off, does not starve later free orders and supports operator retry", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders, paypal } = await orderFixture(t);
  for (const productId of [101, 102]) {
    const cart = await store.cart(101);
    await store.changeCart(101, "add", { productKind: "non-member", productId, quantity: 1, version: cart.version });
    await orders.checkout(101, await checkoutInput(store, 101, "", `free-event-${productId}`), ["Member"]);
  }
  const [before] = await db.query("SELECT * FROM commerce_orders ORDER BY id");
  const fail = async () => { throw new Error("private failure details"); };
  await generateOrderEventQrs(store, { limit: 1, render: fail });
  await generateOrderEventQrs(store, { limit: 1 });
  assert.deepEqual(await qrCounts(store), { eligible: 2, missing: 0, pending: 0, ready: 1, retrying: 1, failed: 0 });
  const [[failed]] = await db.query("SELECT * FROM order_event_qr_codes WHERE state='retry'");
  assert.equal(failed.qr_png, null); assert.equal(failed.token_hash, null);
  assert.equal(failed.failure_code, "render_failed");
  for (let i = 1; i < 5; i++) {
    await db.query("UPDATE order_event_qr_codes SET next_retry_at=NOW(6) WHERE state='retry'");
    await generateOrderEventQrs(store, { render: fail });
  }
  assert.equal((await qrCounts(store)).failed, 1);
  await assert.rejects(orders.eventQr(failed.order_id, 101), { status: 503 });
  assert.equal((await orders.list(101)).orders.find((row) => row.id === failed.order_id).eventQr, "failed");
  await retryFailed(store, 1);
  await generateOrderEventQrs(store);
  assert.equal((await qrCounts(store)).ready, 2);
  assert.deepEqual((await db.query("SELECT * FROM commerce_orders ORDER BY id"))[0], before);
  assert.equal(paypal.calls, 0);
});

test("publication rechecks refunds and a storage failure can recover after restart", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await orderFixture(t);
  const id = await paid(db, true);
  await event(db, id);
  await generateOrderEventQrs(store, { render: async (details) => {
    await db.query("UPDATE commerce_orders SET status='refunded' WHERE id=?", [id]);
    return renderEventQr(details);
  } });
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM order_event_qr_codes WHERE qr_png IS NOT NULL"))[0][0].n, 0);
  await assert.rejects(orders.eventQr(id, 101), { status: 404 });
  const other = await paid(db, true);
  await event(db, other);
  await generateOrderEventQrs(store, { render: async () => ({ hash: Buffer.alloc(32), png: Buffer.alloc(65536) }) });
  const [[row]] = await db.query("SELECT failure_code FROM order_event_qr_codes WHERE order_id=?", [other]);
  assert.equal(row.failure_code, "storage_failed");
  await db.query("UPDATE order_event_qr_codes SET next_retry_at=NOW(6) WHERE order_id=?", [other]);
  await generateOrderEventQrs(store);
  assert.ok(Buffer.isBuffer(await orders.eventQr(other, 101)));
});

test("buyer APIs page by exact timestamps and ID and hide ineligible, reversed and other-owner images", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, orders } = await orderFixture(t);
  const statuses = ["paid", "payment_pending", "failed", "cancelled", "expired", "refunded", "reversed", "paid"];
  const ids = [];
  for (const status of statuses) {
    const id = await paid(db, true, status, !ids.length);
    await event(db, id);
    ids.push(id);
  }
  await db.query("UPDATE commerce_orders SET created_at='2020-01-01 00:00:00.123457' WHERE id=?", [ids[0]]);
  await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid'");
  const app = Express();
  app.use(CookieParser(), commerceRouters(store, orders, { enabled: false }).member);
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (suffix, id = 101) => {
    const token = id && JWToken.sign({ id, account_email: id === 101 ? "one@example.invalid" : "two@example.invalid",
      account_roles: id === 101 ? [] : ["Administrator"] }, SECRETS.SITEKEY);
    return fetch(`http://127.0.0.1:${server.address().port}/orders${suffix}`, { headers: { Cookie: `loginToken=${token || ""}` } });
  };
  const image = `/${ids[0]}/event-qr.png`;
  for (const suffix of ["", image]) assert.equal((await request(suffix, 0)).status, 401);
  assert.equal((await request("?cursor=invalid")).status, 400);
  assert.deepEqual((await (await request("?account_id=101", 102)).json()).Result.orders, []);
  assert.equal((await request(image)).status, 409);
  assert.equal((await qrCounts(store)).missing, 1);
  await generateOrderEventQrs(store);
  const rows = [];
  let cursor;
  do {
    const page = (await (await request(`?limit=2${cursor ? `&cursor=${cursor}` : ""}`)).json()).Result;
    rows.push(...page.orders); cursor = page.next;
  } while (cursor && rows.length <= ids.length);
  assert.deepEqual(rows.map((row) => row.id), [ids[0], ...ids.slice(1).sort().reverse()]);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["createdAt", "currency", "eventNames", "eventQr", "id", "status", "total"]);
  assert.equal(rows[0].eventQr, "ready");
  assert.ok(rows.slice(1).every((row) => row.eventQr === "ineligible"));
  const response = await request(image);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(await orders.eventQr(ids[0], 101)));
  const missing = await request(`/${randomUUID()}/event-qr.png`);
  assert.equal(missing.status, 404);
  const body = await missing.json();
  for (const result of [await request(image, 102), await request(`/${ids[1]}/event-qr.png`)]) {
    assert.equal(result.status, 404); assert.deepEqual(await result.json(), body);
  }
  for (const status of ["refunded", "reversed"]) {
    await db.query("UPDATE commerce_orders SET status=? WHERE id=?", [status, ids[0]]);
    assert.equal((await request(image)).status, 404);
    assert.equal((await orders.list(101)).orders[0].eventQr, "ineligible");
  }
});
