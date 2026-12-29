import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, insertCartItem, mysqlEnabled, runSql, seedCommerce } from "./CommerceFixtures.js";
import { providerDouble } from "./OrderFixtures.js";
import { CommerceStore, eventCartRows, hash } from "../Utilities/CommerceStore.js";
import { OrderService } from "../Utilities/OrderService.js";

test("fresh cart schema needs no identity registry or item type columns", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t);
  assert.equal((await db.query("SHOW TABLES LIKE 'cart_item_ids'"))[0].length, 0);
  for (const table of ["event_cart_items", "membership_cart_items"]) {
    assert.equal((await db.query(`SHOW COLUMNS FROM ${table} LIKE 'item_type'`))[0].length, 0);
  }
});

test("event cart items expose only the requested columns", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t);
  const [columns] = await db.query("SHOW COLUMNS FROM event_cart_items");
  assert.equal((await db.query("SHOW TABLES LIKE 'event_cart_lines'"))[0].length, 0);
  assert.equal((await db.query("SHOW TABLES LIKE 'event_cart_item_details'"))[0].length, 0);
  assert.deepEqual(columns.map((column) => column.Field),
    ["id", "cart_id", "product_id", "product_role", "event_id", "product_quantity", "item_version", "product_version"]);
  assert.deepEqual(columns.map(({ Type, Null, Key }) => [Type, Null, Key]),
    [["int","NO","PRI"],["int","NO","MUL"],["int","NO","MUL"],["varchar(64)","YES",""],
      ["int","NO","MUL"],["int","NO",""],["int","NO",""],["int","NO",""]]);
  assert.equal(columns.find(({ Field }) => Field === "item_version").Default, "1");
});

async function assertNoTriggersOrInvokerViews(db) {
  const [objects] = await db.query(`SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
    UNION ALL SELECT TABLE_NAME FROM information_schema.VIEWS WHERE TABLE_SCHEMA=DATABASE() AND SECURITY_TYPE='INVOKER'`);
  assert.deepEqual(objects, []);
}

for (const upgrade of [false, "current"]) test(`028 leaves no triggers or invoker views (${upgrade || "fresh"})`, { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t, upgrade);
  await assertNoTriggersOrInvokerViews(db);
});

test("018 preserves a mixed pending order and its cart identities through capture", { skip: !mysqlEnabled }, async (t) => {
  const paypal = providerDouble();
  const id = "11111111-1111-4111-8111-111111111111";
  await paypal.create({ id, total_cents: 10500 });
  const { db, connect } = await commerceDatabase(t, "pre018", async (legacy) => {
    await seedCommerce(legacy);
    await legacy.query("UPDATE members SET membership_status='inactive' WHERE id=101");
    await legacy.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Guest','Ticket',5,5,'first','2026-04-01')");
    const [[price]] = await legacy.query("SELECT id FROM membership_prices WHERE category='Adult'");
    await legacy.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
    await legacy.query(`INSERT INTO commerce_cart_items(id,cart_id,non_member_product_id,quantity,version,product_version)
      VALUES(51,42,101,1,3,1)`);
    await legacy.query(`INSERT INTO commerce_cart_items(id,cart_id,membership_price_id,member_id,quantity,version)
      VALUES(52,42,?,101,1,4)`, [price.id]);
    await legacy.query("ALTER TABLE commerce_cart_items AUTO_INCREMENT=900");
    const providerKey = hash([paypal.config.mode, paypal.config.merchantId, paypal.config.clientId]);
    await legacy.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,order_subtotal,order_discount,order_fee,order_total,
      pricing,idempotency_key,payload_hash,paypal_order_id,expires_at)
      VALUES(?,101,7,'awaiting_approval',105,0,0,105,?,'pending-mixed','hash',?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 DAY))`,
      [id, JSON.stringify({ providerKey }), id]);
    await legacy.query(`INSERT INTO event_order_items(order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
      VALUES(?,101,101,51,3,1,1,5,'{"name":"Guest","product_kind":"non-member"}')`, [id]);
    await legacy.query(`INSERT INTO membership_order_items(order_id,membership_price_id,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot)
      VALUES(?,?,52,4,1,100,'{"name":"Adult membership","product_kind":"membership"}')`, [id, price.id]);
    await legacy.query("INSERT INTO commerce_reservations(order_id,non_member_product_id,quantity) VALUES(?,101,1)", [id]);
    await legacy.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,order_subtotal,order_discount,order_fee,order_total,
      pricing,idempotency_key,payload_hash,expires_at) VALUES('history',101,1,'cancelled',5,0,0,5,'{}','history','hash',NOW())`);
    await legacy.query(`INSERT INTO event_order_items(order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
      VALUES('history',101,101,1001,1,1,1,5,'{"product_kind":"non-member"}')`);
  });
  const store = new CommerceStore(connect), orders = new OrderService(store, paypal);
  assert.equal((await db.query("SHOW TABLES LIKE 'event_cart_lines'"))[0].length, 0);
  const cart = await store.cart(101);
  assert.equal(cart.version, 7);
  assert.deepEqual(cart.lines.map((line) => [line.id, line.version, line.quantity]).sort((a, b) => a[0] - b[0]), [[51,3,1],[52,4,1]]);
  assert.equal(cart.lines.find((line) => line.id === 52).removable, false);
  await assert.rejects(store.changeCart(101, "remove", { itemId: 52, version: 7 }), { status: 409 });
  assert.equal((await orders.capture(id, 101)).status, "paid");
  assert.equal((await store.cart(101)).lines.length, 0);
  assert.deepEqual((await db.query("SELECT event_line_state FROM commerce_carts WHERE id=42"))[0][0].event_line_state, {});
  assert.equal((await db.query("SELECT inventory FROM non_member_products WHERE id=101"))[0][0].inventory, 4);
  const newLine = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: 8 });
  assert.ok(newLine.lines[0].id > 1001);
});

test("018 migrates the consolidated layout and protects the shared identity type", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t); await seedCommerce(db);
  const [freshEventColumns] = await db.query("SHOW COLUMNS FROM event_cart_items");
  await db.query("ALTER TABLE members DROP FOREIGN KEY fk_member_registration_cart_item, DROP COLUMN registration_cart_item_id");
  await db.query("DROP TABLE event_cart_items,membership_cart_items");
  await db.query("ALTER TABLE order_carts DROP INDEX uq_membership_cart_owner");
  await db.query("ALTER TABLE order_carts DROP COLUMN event_line_state");
  await db.query("ALTER TABLE order_settings DROP COLUMN last_cart_item_id");
  await db.query(`CREATE TABLE cart_items (
    id INT AUTO_INCREMENT PRIMARY KEY, cart_id INT NOT NULL, product_id INT NULL, non_member_product_id INT NULL,
    membership_price_id INT NULL, member_id INT NULL, product_quantity INT NOT NULL, item_version INT NOT NULL DEFAULT 1,
    product_version INT NULL, FOREIGN KEY(cart_id) REFERENCES order_carts(id)) ENGINE=InnoDB`);
  await db.query("INSERT INTO order_carts(id,account_id,cart_version) VALUES(42,101,7)");
  const [[price]] = await db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  await db.query("INSERT INTO cart_items(id,cart_id,product_id,member_id,product_quantity,item_version,product_version) VALUES(51,42,101,101,2,3,1)");
  await db.query("INSERT INTO cart_items(id,cart_id,membership_price_id,member_id,product_quantity,item_version) VALUES(52,42,?,101,1,4)", [price.id]);
  await db.query("ALTER TABLE cart_items AUTO_INCREMENT=900");
  const [[{ database }]] = await db.query("SELECT DATABASE() AS `database`");
  await runSql(db, "../../datastore/Migrations/018_split_cart_items.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/019_align_event_cart_items.mysql.sql", database);
  assert.deepEqual((await db.query("SELECT id,cart_id,product_quantity,item_version,product_version FROM event_cart_items"))[0],
    [{ id: 51, cart_id: 42, product_quantity: 2, item_version: 3, product_version: 1 }]);
  assert.deepEqual((await db.query("SELECT id,cart_id,product_quantity,item_version FROM membership_cart_items"))[0],
    [{ id: 52, cart_id: 42, product_quantity: 1, item_version: 4 }]);
  assert.equal((await db.query("SELECT cart_version FROM order_carts WHERE id=42"))[0][0].cart_version, 7);
  await assert.rejects(db.query("INSERT INTO membership_cart_items(id,cart_id,membership_price_id,member_id) VALUES(51,42,?,102)", [price.id]),
    { code: "ER_NO_REFERENCED_ROW_2" });
  await assert.rejects(db.query("INSERT INTO event_cart_items(id,cart_id,product_id,event_id,member_id,product_quantity,product_version) VALUES(52,42,102,102,101,1,1)"),
    { code: "ER_NO_REFERENCED_ROW_2" });
  await runSql(db, "../../datastore/Migrations/020_remove_cart_item_ids.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/021_event_cart_columns.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/022_remove_event_cart_item_details.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/023_membership_cart_account.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/024_event_cart_item_version.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/025_enforce_order_cart_revision.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/consolidated/026_remove_event_cart_lines.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/027_remove_event_cart_triggers.mysql.sql", database);
  await runSql(db, "../../datastore/Migrations/028_remove_triggers_and_invoker_views.mysql.sql", database);
  await assertNoTriggersOrInvokerViews(db);
  assert.deepEqual((await db.query("SHOW COLUMNS FROM event_cart_items"))[0], freshEventColumns);
  assert.equal((await db.query("SHOW TABLES LIKE 'event_cart_item_details'"))[0].length, 0);
  assert.equal((await db.query("SHOW TABLES LIKE 'event_cart_lines'"))[0].length, 0);
  assert.deepEqual((await db.query("SELECT id,item_version FROM event_cart_items"))[0], [{ id: 51, item_version: 3 }]);
  assert.deepEqual((await db.query("SELECT event_line_state FROM order_carts WHERE id=42"))[0][0].event_line_state, { 51: { member_id: 101 } });
  assert.deepEqual((await db.query(`SELECT i.account_id,i.item_version,m.id AS member_id FROM membership_cart_items i
    JOIN members m ON m.registration_cart_item_id=i.id WHERE i.id=52`))[0], [{ account_id: 101, item_version: 4, member_id: 101 }]);
  const next = await insertCartItem(db, "event", { cart_id: 42, product_id: 102, member_id: 101, product_version: 1 });
  assert.ok(next >= 900);
});

test("concurrent event and membership allocations stay distinct and deleted IDs are not reused", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(1,101),(2,102)");
  const [[price]] = await db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  const insert = async (kind, values) => {
    const connection = await connect();
    try {
      await connection.beginTransaction();
      const id = await insertCartItem(connection, kind, values);
      await connection.commit();
      return id;
    } finally { await connection.end(); }
  };
  const [event, membership] = await Promise.all([
    insert("event", { cart_id: 1, product_id: 101, member_id: 101, product_version: 1 }),
    insert("membership", { cart_id: 2, membership_price_id: price.id, member_id: 102 }),
  ]);
  assert.notEqual(event, membership);
  await db.query("DELETE FROM event_cart_items WHERE id=?", [event]);
  const next = await insertCartItem(db, "event", { cart_id: 1, product_id: 101, member_id: 101, product_version: 1 });
  assert.ok(next > Math.max(event, membership));
});

test("019 aligns existing member and public cart products without changing their IDs or versions", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t, "pre019", async (old) => {
    await seedCommerce(old);
    await old.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Guest','Ticket',5,5,'second','2026-04-02')");
    await old.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
    await old.query("INSERT INTO cart_item_ids(id,item_type) VALUES(51,1),(52,1)");
    await old.query("INSERT INTO event_cart_items(id,cart_id,product_id,member_id,product_quantity,item_version,product_version) VALUES(51,42,101,101,2,3,1)");
    await old.query("INSERT INTO event_cart_items(id,cart_id,non_member_product_id,product_quantity,item_version,product_version) VALUES(52,42,101,1,4,1)");
  });
  assert.deepEqual((await db.query(`SELECT id,cart_id,product_id,event_id,member_id,product_quantity,item_version,product_version
    FROM (${eventCartRows}) event_lines ORDER BY id`))[0], [
    { id: 51, cart_id: 42, product_id: 101, event_id: 101, member_id: 101, product_quantity: 2, item_version: 3, product_version: 1 },
    { id: 52, cart_id: 42, product_id: 101, event_id: 102, member_id: null, product_quantity: 1, item_version: 4, product_version: 1 },
  ]);
  assert.equal((await db.query("SELECT version FROM commerce_carts WHERE id=42"))[0][0].version, 7);
  assert.equal((await db.query("DELETE FROM non_member_products WHERE id=101"))[0].affectedRows, 1);
  await assert.rejects(db.query("UPDATE event_cart_items SET event_id=999 WHERE id=51"), { code: "ER_NO_REFERENCED_ROW_2" });
});

test("020 removes the registry without reusing deleted or historical cart IDs", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "pre020", async (old) => {
    await seedCommerce(old);
    await old.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
    await old.query("INSERT INTO cart_item_ids(id,item_type) VALUES(51,1),(2000,2)");
    await old.query("ALTER TABLE cart_item_ids AUTO_INCREMENT=3000");
    await old.query("INSERT INTO event_cart_items(id,cart_id,product_id,event_id,member_id,product_quantity,item_version,product_version) VALUES(51,42,101,101,101,1,3,1)");
    await old.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,order_subtotal,order_discount,order_fee,order_total,
      pricing,idempotency_key,payload_hash,expires_at) VALUES('history',101,7,'cancelled',10.25,0,0,10.25,'{}','history','hash',NOW())`);
    await old.query(`INSERT INTO event_order_items(order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
      VALUES('history',101,101,4001,1,1,1,10.25,'{}')`);
  });
  assert.equal((await db.query("SHOW TABLES LIKE 'cart_item_ids'"))[0].length, 0);
  assert.deepEqual((await db.query("SELECT id,item_version FROM event_cart_items"))[0], [{ id: 51, item_version: 3 }]);
  assert.equal((await db.query("SELECT cart_item_id FROM event_order_items WHERE order_id='history'"))[0][0].cart_item_id, 4001);
  const store = new CommerceStore(connect);
  const cart = await store.changeCart(101, "add", { productId: 102, memberId: 101, quantity: 1, version: 7 });
  assert.equal(cart.lines.find((line) => line.product_id === 102).id, 4002);
});

test("021 preserves overlapping products, recipients and pending member checkout", { skip: !mysqlEnabled }, async (t) => {
  const paypal = providerDouble(), orderId = "22222222-2222-4222-8222-222222222222";
  await paypal.create({ id: orderId, total_cents: 1025 });
  const { db, connect } = await commerceDatabase(t, "pre021", async (old) => {
    await seedCommerce(old);
    await old.query(`INSERT INTO members(id,account_email,first_name,last_name,age_group,member_email,membership_category)
      VALUES(103,'one@example.invalid','Member','Three','18-45','m3@example.invalid','Adult')`);
    await old.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Guest','Ticket',5,5,'first','2026-04-01')");
    await old.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
    await old.query(`INSERT INTO event_cart_items(id,cart_id,product_id,event_id,member_id,product_quantity,item_version,product_version)
      VALUES(51,42,101,101,101,2,3,1),(52,42,101,101,103,1,4,1),(53,42,101,101,NULL,1,5,1)`);
    const providerKey = hash([paypal.config.mode, paypal.config.merchantId, paypal.config.clientId]);
    await old.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,order_subtotal,order_discount,order_fee,order_total,
      pricing,idempotency_key,payload_hash,paypal_order_id,expires_at)
      VALUES(?,101,7,'awaiting_approval',10.25,0,0,10.25,?,'pending-member','hash',?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 DAY))`,
      [orderId, JSON.stringify({ providerKey }), orderId]);
    await old.query(`INSERT INTO event_order_items(order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
      VALUES(?,101,101,51,3,1,1,10.25,'{"name":"Member","product_kind":"member"}')`, [orderId]);
    await old.query("INSERT INTO commerce_reservations(order_id,product_id,quantity) VALUES(?,101,1)", [orderId]);
  });
  const store = new CommerceStore(connect), orders = new OrderService(store, paypal);
  const cart = await store.cart(101);
  assert.deepEqual(cart.lines.map(({ id, member_id, version, product_role }) => [id, member_id, version, product_role]),
    [[51,101,3,null],[52,103,4,null],[53,null,5,null]]);
  await assert.rejects(db.query("DELETE FROM member_products WHERE id=101"), { code: "ER_ROW_IS_REFERENCED_2" });
  assert.equal((await db.query("SHOW TABLES LIKE 'event_cart_item_details'"))[0].length, 0);
  assert.equal((await orders.capture(orderId, 101)).status, "paid");
  const after = await store.cart(101);
  assert.deepEqual(after.lines.map(({ id, quantity, version }) => [id, quantity, version]), [[51,1,4],[52,1,4],[53,1,5]]);
  assert.deepEqual((await db.query("SELECT id,item_version FROM event_cart_items ORDER BY id"))[0],
    [{ id: 51, item_version: 4 }, { id: 52, item_version: 4 }, { id: 53, item_version: 5 }]);
  assert.deepEqual((await db.query("SELECT event_line_state FROM commerce_carts WHERE id=42"))[0][0].event_line_state,
    { 51: { member_id: 101 }, 52: { member_id: 103 }, 53: { member_id: null } });
  await db.query(`UPDATE commerce_carts SET event_line_state=JSON_SET(event_line_state,'$."51".member_id','invalid') WHERE id=42`);
  await assert.rejects(store.cart(101), { status: 409, message: /details are missing/ });
});

test("022 keeps a public line bought under a Member role public", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "pre022", async (old) => {
    await seedCommerce(old);
    await old.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Guest','Ticket',5,5,'first','2026-04-01')");
    await old.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
    await old.query(`INSERT INTO event_cart_items(id,cart_id,product_id,product_role,event_id,product_quantity,product_version)
      VALUES(51,42,101,'Member',101,2,1)`);
    await old.query(`INSERT INTO event_cart_item_details(cart_item_id,cart_id,product_id,member_id,item_version,public_catalog_id)
      VALUES(51,42,101,NULL,2147483647,101)`);
  });
  const store = new CommerceStore(connect);
  const { lines: [line] } = await store.cart(101);
  assert.deepEqual([line.id,line.product_kind,line.product_role,line.member_id,line.unit_cents], [51,"non-member","Member",null,500]);
  await assert.rejects(store.changeCart(101, "update", { itemId: 51, version: 7, quantity: 3 }), { status: 409, message: /revision is out of range/ });
  assert.equal((await store.cart(101)).lines[0].quantity, 2);
  await store.changeCart(101, "remove", { itemId: 51, version: 7 });
  assert.deepEqual((await db.query("SELECT event_line_state FROM commerce_carts WHERE id=42"))[0][0].event_line_state, {});
});

test("022 refuses to discard an event line with a missing recipient record", { skip: !mysqlEnabled }, async (t) => {
  let old;
  await assert.rejects(commerceDatabase(t, "pre022", async (db) => {
    old = db;
    await seedCommerce(db);
    await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(42,101)");
    await db.query("INSERT INTO event_cart_items(id,cart_id,product_id,event_id,product_quantity,product_version) VALUES(51,42,101,101,1,1)");
  }), { code: "ER_CHECK_CONSTRAINT_VIOLATED", message: /migration_022_requires_complete_cart_lines/ });
  assert.equal((await old.query("SHOW TABLES LIKE 'event_cart_item_details'"))[0].length, 1);
  assert.equal((await old.query("SHOW COLUMNS FROM commerce_carts LIKE 'event_line_state'"))[0].length, 0);
});

test("023 backfills the buyer from the cart, not from a transferred member profile", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "pre023", async (old) => {
    await seedCommerce(old);
    await old.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
    await old.query(`INSERT INTO membership_cart_items(id,cart_id,membership_price_id,member_id,item_version)
      SELECT 52,42,id,102,4 FROM membership_prices WHERE category='Adult'`);
  });
  assert.deepEqual((await db.query(`SELECT i.account_id,i.cart_id,i.id,i.item_version,m.id AS recipient
    FROM membership_cart_items i JOIN members m ON m.registration_cart_item_id=i.id`))[0],
    [{ account_id: 101, cart_id: 42, id: 52, item_version: 4, recipient: 102 }]);
  const cart = await new CommerceStore(connect).cart(101);
  assert.equal(cart.version, 7);
  assert.equal(cart.lines[0].member_email, null);
  assert.match(cart.lines[0].issue, /no longer available/);
});

test("023 rejects multiple outstanding fees for one profile before changing any tables", { skip: !mysqlEnabled }, async (t) => {
  let old;
  await assert.rejects(commerceDatabase(t, "pre023", async (db) => {
    old = db;
    await seedCommerce(db);
    await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(42,101)");
    await db.query(`INSERT INTO membership_cart_items(id,cart_id,membership_price_id,member_id)
      SELECT id+50,42,id,101 FROM membership_prices WHERE category IN ('Adult','Senior')`);
  }), { code: "ER_CHECK_CONSTRAINT_VIOLATED", message: /migration_023_requires_one_fee_per_profile/ });
  assert.equal((await old.query("SELECT COUNT(*) AS n FROM membership_cart_items WHERE member_id=101"))[0][0].n, 2);
  assert.equal((await old.query("SHOW COLUMNS FROM members LIKE 'registration_cart_item_id'"))[0].length, 0);
});

for (const [label, state] of [["missing", { member_id: 101 }], ["non-integer", { member_id: 101, version: "3" }]]) {
  test(`024 rejects a ${label} event revision before changing the schema`, { skip: !mysqlEnabled }, async (t) => {
    let old;
    await assert.rejects(commerceDatabase(t, "pre024", async (db) => {
      old = db;
      await seedCommerce(db);
      await db.query(`INSERT INTO commerce_carts(id,account_id,event_line_state)
        VALUES(42,101,'{"51":{"member_id":101,"version":3}}')`);
      await db.query("INSERT INTO event_cart_items(id,cart_id,product_id,event_id,product_quantity,product_version) VALUES(51,42,101,101,1,1)");
      await db.query("UPDATE commerce_carts SET event_line_state=? WHERE id=42", [JSON.stringify({ 51: state })]);
    }), { code: "ER_CHECK_CONSTRAINT_VIOLATED", message: /migration_024_requires_valid_event_line/ });
    assert.equal((await old.query("SHOW COLUMNS FROM event_cart_items LIKE 'item_version'"))[0].length, 0);
    assert.deepEqual((await old.query("SELECT event_line_state FROM commerce_carts WHERE id=42"))[0][0].event_line_state, { 51: state });
  });
}

test("021 stops before changing the schema when the cart parent is unknown", { skip: !mysqlEnabled }, async (t) => {
  let old;
  await assert.rejects(commerceDatabase(t, "pre021", async (db) => {
    old = db;
    const [[fk]] = await db.query(`SELECT CONSTRAINT_NAME AS name FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_cart_items' AND COLUMN_NAME='cart_id'
        AND REFERENCED_TABLE_NAME='commerce_carts'`);
    await db.query(`ALTER TABLE event_cart_items DROP FOREIGN KEY \`${fk.name.replaceAll("`", "``")}\``);
  }), { code: "ER_CHECK_CONSTRAINT_VIOLATED", message: /migration_021_requires_known_cart_parent/ });
  assert.equal((await old.query("SHOW TABLES LIKE 'event_cart_item_details'"))[0].length, 0);
  assert.equal((await old.query("SHOW COLUMNS FROM event_cart_items LIKE 'member_id'"))[0].length, 1);
});

test("020 refuses to remove the registry if the settings row is missing", { skip: !mysqlEnabled }, async (t) => {
  let old;
  await assert.rejects(commerceDatabase(t, "pre020", async (db) => {
    old = db;
    await db.query("DELETE FROM commerce_settings WHERE id=1");
  }), { code: "ER_CHECK_CONSTRAINT_VIOLATED", message: /migration_020_requires_settings_row/ });
  assert.equal((await old.query("SHOW TABLES LIKE 'cart_item_ids'"))[0].length, 1);
  assert.equal((await old.query("SHOW COLUMNS FROM event_cart_items LIKE 'item_type'"))[0].length, 1);
  assert.equal((await old.query("SHOW COLUMNS FROM commerce_settings LIKE 'last_cart_item_id'"))[0].length, 0);
});

test("cart allocation fails explicitly if the counter is exhausted or settings are missing", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect);
  await db.query("UPDATE commerce_settings SET last_cart_item_id=2147483647");
  await assert.rejects(store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 }), { status: 503 });
  await db.query("DELETE FROM commerce_settings WHERE id=1");
  await assert.rejects(store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 }), { status: 503 });
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM event_cart_items"))[0][0].n, 0);
});
