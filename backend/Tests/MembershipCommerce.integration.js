import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, seedCommerce, mysqlEnabled } from "./CommerceFixtures.js";
import { membershipPrice, requireMembership, removeUnpaidMembership } from "../Utilities/MembershipCommerce.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";

async function fixture(t) {
  const { db, connect } = await commerceDatabase(t); await seedCommerce(db);
  await db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  const account = { id: 101, account_email: "one@example.invalid" };
  const price = await membershipPrice(db, "Adult");
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(1,101)");
  await db.query("INSERT INTO commerce_cart_items(id,cart_id,membership_price_id,member_id,quantity) VALUES(1,1,?,101,1)", [price.id]);
  return { db, store: new CommerceStore(connect), account, line: { id: 1, cart_id: 1, member_id: 101, membership_price_id: price.id } };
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
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM commerce_cart_items WHERE id=1"))[0][0].n, 1);
  await assert.rejects(store.transaction((connection) => removeUnpaidMembership(connection, { ...account, id: 102 }, line)), { status: 404 });
  await store.transaction((connection) => removeUnpaidMembership(connection, account, line));
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE id=101"))[0][0].n, 0);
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
  const { db, store, account, line } = await fixture(t);
  await db.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,subtotal_cents,discount_cents,fee_cents,total_cents,pricing,idempotency_key,payload_hash,expires_at)
    VALUES('membership-order',101,0,'awaiting_approval',10000,0,0,10000,'{}','membership-order','hash',NOW())`);
  await db.query(`INSERT INTO commerce_order_items(order_id,membership_price_id,member_id,cart_item_id,cart_item_version,quantity,unit_cents,snapshot)
    VALUES('membership-order',?,101,1,1,1,10000,'{"memberName":"Original person"}')`, [line.membership_price_id]);
  for (const status of ["awaiting_approval","payment_pending","paid","refunded","reversed"]) {
    await db.query("UPDATE commerce_orders SET status=? WHERE id='membership-order'", [status]);
    await assert.rejects(store.transaction((connection) => removeUnpaidMembership(connection, account, line)), { status: 409 });
  }
  await db.query("UPDATE commerce_orders SET status='cancelled' WHERE id='membership-order'");
  await store.transaction((connection) => removeUnpaidMembership(connection, account, line));
  const [[item]] = await db.query("SELECT member_id,snapshot FROM commerce_order_items WHERE order_id='membership-order'");
  assert.equal(item.member_id, null); assert.equal(item.snapshot.memberName, "Original person");
});
