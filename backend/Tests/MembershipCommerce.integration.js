import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, seedCommerce, mysqlEnabled, insertCartItem } from "./CommerceFixtures.js";
import { membershipPrice, requireMembership, removeUnpaidMembership } from "../Utilities/MembershipCommerce.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";

async function fixture(t, upgrade = "current") {
  const { db, connect } = await commerceDatabase(t, upgrade); await seedCommerce(db);
  await db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  const account = { id: 101, account_email: "one@example.invalid" };
  const price = await membershipPrice(db, "Adult");
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(1,101)");
  const id = await insertCartItem(db, "membership", { cart_id: 1, membership_price_id: price.id, member_id: 101 });
  return { db, store: new CommerceStore(connect), account, line: { id, cart_id: 1, member_id: 101, membership_price_id: price.id } };
}

test("membership pricing requires a real nonnegative category price and converts dollars to cents", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await fixture(t);
  assert.equal((await membershipPrice(db, "Adult")).unit_cents, 10000);
  assert.equal((await membershipPrice(db, "Kid")).unit_cents, 3000);
  await assert.rejects(membershipPrice(db, "Missing"), { status: 409 });
  await db.query("UPDATE membership_prices SET price=-1 WHERE category='Adult'");
  await assert.rejects(membershipPrice(db, "Adult"), { status: 409 });
});

test("membership fees require owned inactive profiles and matching price categories", { skip: !mysqlEnabled }, async (t) => {
  const { db, account, line } = await fixture(t);
  assert.equal((await requireMembership(db, account, line)).member.id, 101);
  await assert.rejects(requireMembership(db, { ...account, account_email: "two@example.invalid" }, line), { status: 409 });
  await db.query("UPDATE members SET membership_category='Senior' WHERE id=101");
  await assert.rejects(requireMembership(db, account, line), { status: 409 });
  await db.query("UPDATE members SET membership_category='Adult',membership_status='active' WHERE id=101");
  await assert.rejects(requireMembership(db, account, line), { status: 409 });
});

test("unpaid removal participates in its caller transaction and rejects another owner", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, account, line } = await fixture(t);
  await assert.rejects(store.transaction(async (connection) => {
    await removeUnpaidMembership(connection, account, line);
    throw new Error("rollback probe");
  }), /rollback probe/);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE id=101"))[0][0].n, 1);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM membership_cart_items WHERE id=1"))[0][0].n, 1);
  await assert.rejects(store.transaction((connection) => removeUnpaidMembership(connection, { ...account, id: 102 }, line)), { status: 404 });
  await store.transaction((connection) => removeUnpaidMembership(connection, account, line));
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE id=101"))[0][0].n, 0);
});

test("unpaid removal keeps the fee and profile if another event cart references the member", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, account, line } = await fixture(t);
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(2,102)");
  await insertCartItem(db, "event", { cart_id: 2, product_id: 101, member_id: line.member_id, product_version: 1 });
  await assert.rejects(store.transaction((c) => removeUnpaidMembership(c, account, line)), { status: 409, message: /linked to a cart/ });
  assert.deepEqual((await db.query("SELECT registration_cart_item_id FROM members WHERE id=?", [line.member_id]))[0],
    [{ registration_cart_item_id: line.id }]);
});

test("membership lines store their cart owner and distinguish two same-price registrations", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, account, line } = await fixture(t);
  const [columns] = await db.query("SHOW COLUMNS FROM membership_cart_items");
  assert.equal(columns.some(({ Field }) => Field === "member_id"), false);
  assert.equal(columns.find(({ Field }) => Field === "account_id").Null, "NO");
  await db.query(`INSERT INTO members(id,account_email,first_name,last_name,age_group,member_email,membership_category,membership_status)
    VALUES(103,'one@example.invalid','Another','Member','18-45','another@example.invalid','Adult','inactive')`);
  const second = await insertCartItem(db, "membership", { cart_id: line.cart_id, membership_price_id: line.membership_price_id, member_id: 103 });
  assert.deepEqual((await db.query("SELECT id,account_id FROM membership_cart_items ORDER BY id"))[0],
    [{ id: line.id, account_id: account.id }, { id: second, account_id: account.id }]);
  await assert.rejects(db.query("UPDATE membership_cart_items SET account_id=102 WHERE id=?", [second]), { code: "ER_NO_REFERENCED_ROW_2" });
  await assert.rejects(store.transaction((c) => removeUnpaidMembership(c, account, { ...line, member_id: 103 })), { status: 409 });
  await store.changeCart(account.id, "remove", { itemId: line.id, version: 0 });
  assert.deepEqual((await store.cart(account.id)).lines.map((item) => [item.id,item.member_id]), [[second,103]]);
});

test("a transferred profile cannot expose its personal details through the former membership cart", { skip: !mysqlEnabled }, async (t) => {
  const { db, store } = await fixture(t);
  await db.query("UPDATE members SET account_email='two@example.invalid' WHERE id=101");
  const [line] = (await store.cart(101)).lines;
  assert.match(line.issue, /no longer available/);
  for (const field of ["first_name", "last_name", "member_email", "membership_category"]) assert.equal(line[field], null, field);
  await assert.rejects(store.quote(101), { status: 409 });
});

test("pending and paid references block cleanup but cancelled history retains its snapshot", { skip: !mysqlEnabled }, async (t) => {
  const { db, store, account, line } = await fixture(t, "current");
  await db.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,order_subtotal,order_discount,order_fee,order_total,pricing,idempotency_key,payload_hash,expires_at)
    VALUES('membership-order',101,0,'awaiting_approval',100,0,0,100,'{}','membership-order','hash',NOW())`);
  await db.query(`INSERT INTO membership_order_items(order_id,membership_price_id,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot)
    VALUES('membership-order',?,1,1,1,100,'{"memberName":"Original person"}')`, [line.membership_price_id]);
  for (const status of ["awaiting_approval","payment_pending","paid","refunded","reversed"]) {
    await db.query("UPDATE commerce_orders SET status=? WHERE id='membership-order'", [status]);
    await assert.rejects(store.transaction((connection) => removeUnpaidMembership(connection, account, line)), { status: 409 });
  }
  await db.query("UPDATE commerce_orders SET status='cancelled' WHERE id='membership-order'");
  await store.transaction((connection) => removeUnpaidMembership(connection, account, line));
  const [[item]] = await db.query("SELECT product_snapshot FROM membership_order_items WHERE order_id='membership-order'");
  assert.equal(item.product_snapshot.memberName, "Original person");
});
