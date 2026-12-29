import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, mysqlEnabled, seedCommerce, runSql, insertCartItem, allocateFixtureCartId } from "./CommerceFixtures.js";
import { membershipPrice } from "../Utilities/MembershipCommerce.js";
import { eventCartRows } from "../Utilities/CommerceStore.js";

function expectedMigratedColumns(row) {
  const updated = { ...row };
  for (const [oldName, newName] of Object.entries({ subtotal_cents: "order_subtotal", discount_cents: "order_discount",
    fee_cents: "order_fee", total_cents: "order_total", unit_cents: "unit_price" })) {
    if (oldName in row) {
      updated[newName] = (row[oldName] / 100).toFixed(2);
      delete updated[oldName];
    }
  }
  if ("snapshot" in row) {
    updated.product_quantity = row.quantity;
    delete updated.quantity;
    updated.product_snapshot = row.snapshot;
    if (row.non_member_product_id != null && !row.snapshot.product_kind) {
      updated.product_snapshot = { ...row.snapshot, product_kind: "non-member" };
    }
    delete updated.member_id;
    delete updated.snapshot;
  }
  return updated;
}

test("fresh order amounts and unit prices retain fractional USD", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t);
  await seedCommerce(db);
  await db.query("UPDATE membership_prices SET price=100.25 WHERE category='Adult'");
  const membership = await membershipPrice(db, "Adult");
  assert.equal(membership.unit_cents, 10025);
  await db.query(`INSERT INTO product_orders(id,account_id,cart_version,order_subtotal,order_discount,order_fee,order_total,
    order_pricing,idempotency_key,payload_hash,checkout_expires_at) VALUES('fractional',101,1,100.25,0,0.30,100.55,'{}','fractional','hash',NOW())`);
  for (const table of ["event_order_items", "membership_order_items"]) {
    assert.equal((await db.query(`SHOW COLUMNS FROM ${table} LIKE 'member_id'`))[0].length, 0);
  }
  await db.query("INSERT INTO order_carts(id,account_id) VALUES(1,101)");
  const fee = await insertCartItem(db, "membership", { cart_id: 1, membership_price_id: membership.id, member_id: 101 });
  await db.query(`INSERT INTO membership_order_items(order_id,membership_price_id,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot)
    VALUES('fractional',?,?,1,1,100.25,'{}')`, [membership.id,fee]);
  const [[row]] = await db.query("SELECT o.account_id,unit_price,order_total FROM product_orders o JOIN membership_order_items i ON i.order_id=o.id");
  assert.deepEqual(row, { account_id: 101, unit_price: "100.25", order_total: "100.55" });
  await assert.rejects(db.query("UPDATE product_orders SET order_total=100.54"), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
});

test("016 and 017 preserve a consolidated mixed order and split its historical lines", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t); await seedCommerce(db);
  const [[{ database }]] = await db.query("SELECT DATABASE() AS `database`");
  await db.query("DROP TABLE event_order_items,membership_order_items");
  await runSql(db, "./Fixtures/OrderItemsBefore016.mysql.sql", database);
  await db.query(`INSERT INTO product_orders(id,account_id,cart_version,order_subtotal,order_discount,order_fee,order_total,
    order_pricing,idempotency_key,payload_hash,checkout_expires_at) VALUES('old',102,1,101,0,0,101,'{}','old','hash',NOW())`);
  await db.query(`INSERT INTO order_items(order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
    VALUES('old',101,101,1,1,1,1,1,'{"name":"Guest"}')`);
  await db.query(`INSERT INTO order_items(order_id,membership_price_id,product_role,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot)
    SELECT 'old',id,'Sponsor',2,3,1,100,'{"name":"Adult membership"}' FROM membership_prices WHERE category='Adult'`);
  const [before] = await db.query("SELECT * FROM product_orders WHERE id='old'");
  await runSql(db, "../../datastore/Migrations/016_order_item_account_owner.mysql.sql", database);
  assert.equal((await db.query("SHOW COLUMNS FROM order_items LIKE 'member_id'"))[0].length, 0);
  await runSql(db, "../../datastore/Migrations/017_split_order_items.mysql.sql", database);
  assert.deepEqual((await db.query("SELECT * FROM product_orders WHERE id='old'"))[0], before);
  const [[row]] = await db.query("SELECT o.account_id,i.product_snapshot FROM event_order_items i JOIN product_orders o ON o.id=i.order_id");
  assert.deepEqual(row, { account_id: 102, product_snapshot: { name: "Guest", product_kind: "non-member" } });
  assert.deepEqual((await db.query("SELECT id,order_id,product_role,cart_item_version,unit_price,product_snapshot FROM membership_order_items"))[0],
    [{ id: 2, order_id: "old", product_role: "Sponsor", cart_item_version: 3, unit_price: "100.00", product_snapshot: { name: "Adult membership" } }]);
});

test("012 rescales fixed discounts, fees and historical pricing but not percentages or catalog prices", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t, "pre010", async (legacy) => {
    await seedCommerce(legacy);
    await legacy.query("INSERT INTO commerce_coupons(code,kind,amount) VALUES('FIX','fixed',123),('PCT','percent',1250)");
    await legacy.query("UPDATE commerce_settings SET fee_fixed_cents=30");
    await legacy.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,subtotal_cents,discount_cents,fee_cents,total_cents,
      pricing,idempotency_key,payload_hash,expires_at) VALUES('converted',101,1,'paid',1025,123,30,932,
      '{"settings":{"fee_fixed_cents":30},"coupon":{"kind":"fixed","amount":123},"providerKey":"unchanged"}','converted','hash',NOW())`);
  });
  assert.deepEqual((await db.query("SELECT discount_amount FROM commerce_coupons ORDER BY code"))[0],
    [{ discount_amount: "1.23" }, { discount_amount: "1250.00" }]);
  assert.equal((await db.query("SELECT fee_fixed_amount FROM commerce_settings"))[0][0].fee_fixed_amount, "0.30");
  const [[order]] = await db.query("SELECT order_total,pricing FROM commerce_orders WHERE id='converted'");
  assert.equal(order.order_total, "9.32");
  assert.deepEqual(order.pricing, { settings: { fee_fixed_amount: "0.30" }, coupon: { kind: "fixed", amount: "1.23" }, providerKey: "unchanged" });
  assert.equal((await db.query("SELECT price FROM membership_prices WHERE category='Adult'"))[0][0].price, "100.00");
  assert.equal((await db.query("SELECT price FROM member_products WHERE id=101"))[0][0].price, "10.25");
});

test("010 renames membership status without changing profiles, fee references or sequences", { skip: !mysqlEnabled }, async (t) => {
  const tables = ["members", "accounts", "account_roles", "commerce_carts", "commerce_cart_items", "commerce_orders", "commerce_order_items"];
  const before = {};
  const { db } = await commerceDatabase(t, "pre010", async (legacy) => {
    await seedCommerce(legacy);
    await legacy.query("UPDATE members SET member_status='inactive' WHERE id=101");
    await legacy.query("ALTER TABLE members AUTO_INCREMENT=500");
    const [[price]] = await legacy.query("SELECT id FROM membership_prices WHERE category='Adult'");
    await legacy.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
    await legacy.query("INSERT INTO commerce_cart_items(id,cart_id,membership_price_id,member_id,quantity) VALUES(51,42,?,101,1)", [price.id]);
    await legacy.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,subtotal_cents,discount_cents,fee_cents,total_cents,pricing,idempotency_key,payload_hash,expires_at)
      VALUES('rename-history',101,7,'awaiting_approval',10000,0,0,10000,'{}','rename-history','hash',NOW())`);
    await legacy.query(`INSERT INTO commerce_order_items(order_id,membership_price_id,member_id,event_id,cart_item_id,cart_item_version,product_version,quantity,unit_cents,snapshot)
      VALUES('rename-history',?,101,NULL,51,1,NULL,1,10000,'{"name":"Adult membership","memberName":"Member One"}')`, [price.id]);
    await legacy.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Guest pass','Ticket',5,1,'first','2026-04-01')");
    await legacy.query(`INSERT INTO commerce_order_items(order_id,non_member_product_id,event_id,cart_item_id,cart_item_version,product_version,quantity,unit_cents,snapshot)
      VALUES('rename-history',101,101,52,1,1,1,500,'{"name":"Guest pass"}')`);
    for (const table of tables) before[table] = (await legacy.query(`SELECT * FROM ${table} ORDER BY id`))[0];
  });
  before.members = before.members.map(({ member_status, ...member }) => ({ ...member, membership_status: member_status,
    registration_cart_item_id: before.commerce_cart_items.find((item) => item.membership_price_id != null && item.member_id === member.id)?.id ?? null }));
  for (const table of tables) {
    const expected = before[table].map(expectedMigratedColumns);
    if (table === "commerce_order_items") {
      const events = expected.filter((item) => item.membership_price_id == null)
        .map(({ membership_price_id, product_id, non_member_product_id, ...item }) => ({
          ...item, product_id: product_id ?? non_member_product_id, product_role: null,
        }));
      const fees = expected.filter((item) => item.membership_price_id != null)
        .map(({ product_id, non_member_product_id, event_id, product_version, ...item }) => ({ ...item, product_role: null }));
      assert.deepEqual((await db.query("SELECT * FROM event_order_items ORDER BY id"))[0], events);
      assert.deepEqual((await db.query("SELECT * FROM membership_order_items ORDER BY id"))[0], fees);
    } else if (table === "commerce_cart_items") {
      const [items] = await db.query(`SELECT id,cart_id,IF(member_id IS NULL,NULL,product_id) AS product_id,member_id,product_quantity AS quantity,item_version AS version,
        product_version,IF(member_id IS NULL,product_id,NULL) AS non_member_product_id,NULL AS membership_price_id FROM (${eventCartRows}) event_lines
        UNION ALL SELECT i.id,i.cart_id,NULL,m.id,i.product_quantity,i.item_version,NULL,NULL,i.membership_price_id
        FROM membership_cart_items i JOIN members m ON m.registration_cart_item_id=i.id ORDER BY id`);
      assert.deepEqual(items, expected, table);
    } else if (table === "commerce_carts") {
      assert.deepEqual((await db.query("SELECT id,account_id,version FROM commerce_carts ORDER BY id"))[0], expected, table);
    } else assert.deepEqual((await db.query(`SELECT * FROM ${table} ORDER BY id`))[0], expected, table);
  }
  assert.equal((await db.query("SHOW COLUMNS FROM members LIKE 'member_status'"))[0].length, 0);
  const [[column]] = await db.query("SHOW COLUMNS FROM members LIKE 'membership_status'");
  assert.deepEqual([column.Type, column.Null, column.Default], ["varchar(16)", "NO", "active"]);
  await assert.rejects(db.query("UPDATE members SET membership_status='unknown' WHERE id=101"), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  await assert.rejects(db.query("UPDATE members SET membership_status=NULL WHERE id=101"), { code: "ER_BAD_NULL_ERROR" });
  const [created] = await db.query(`INSERT INTO members(account_email,first_name,last_name,age_group,member_email,membership_category)
    VALUES('one@example.invalid','Default','Status','18-45','default@example.invalid','Adult')`);
  assert.equal(created.insertId, 500);
  assert.equal((await db.query("SELECT membership_status FROM members WHERE id=500"))[0][0].membership_status, "active");
});

for (const upgrade of [false, "pre009"]) test(`membership schema preserves profiles and constrains fee lines (${upgrade || "fresh"})`, { skip: !mysqlEnabled }, async (t) => {
  let original;
  const { db } = await commerceDatabase(t, upgrade, async (legacy) => {
    if (!upgrade) return;
    await seedCommerce(legacy);
    original = (await legacy.query("SELECT * FROM members ORDER BY id"))[0];
  });
  if (!upgrade) await seedCommerce(db);
  const [members] = await db.query("SELECT * FROM members ORDER BY id");
  assert.ok(members.every((member) => member.membership_status === "active"));
  if (original) assert.deepEqual(members.map(({ membership_status, registration_cart_item_id, ...member }) => member), original);
  await assert.rejects(db.query("UPDATE members SET membership_status='unknown' WHERE id=101"));
  await db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  const [[price]] = await db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  await db.query(`INSERT INTO ${upgrade ? "commerce_carts" : "order_carts"}(id,account_id) VALUES(1,101)`);
  const line = await insertCartItem(db, "membership", { cart_id: 1, membership_price_id: price.id, member_id: 101 });
  for (const [account, quantity] of [[null,1],[102,1],[101,2]]) {
    const id = await allocateFixtureCartId(db);
    await assert.rejects(db.query("INSERT INTO membership_cart_items(id,cart_id,membership_price_id,account_id,product_quantity) VALUES(?,1,?,?,?)",
      [id,price.id,account,quantity]));
  }
  await assert.rejects(db.query("UPDATE members SET registration_cart_item_id=? WHERE id=102", [line]), { code: "ER_DUP_ENTRY" });
  await db.query(`INSERT INTO ${upgrade ? "commerce_orders" : "product_orders"}
    (id,account_id,cart_version,${upgrade ? "status" : "order_status"},order_subtotal,order_discount,order_fee,order_total,
    ${upgrade ? "pricing" : "order_pricing"},idempotency_key,payload_hash,${upgrade ? "expires_at" : "checkout_expires_at"})
    VALUES('membership-history',101,0,'cancelled',100,0,0,100,'{}','membership-history','hash',NOW())`);
  await db.query(`INSERT INTO membership_order_items(order_id,membership_price_id,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot)
    VALUES('membership-history',?,?,1,1,100,'{"name":"Adult membership","memberName":"Member One"}')`, [price.id,line]);
  await assert.rejects(db.query("UPDATE membership_order_items SET product_quantity=2 WHERE order_id='membership-history'"), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  await db.query("DELETE FROM membership_cart_items WHERE cart_id=1");
  await db.query("DELETE FROM members WHERE id=101");
  const [[item]] = await db.query("SELECT product_snapshot,unit_price FROM membership_order_items WHERE order_id='membership-history'");
  assert.equal(item.product_snapshot.memberName, "Member One"); assert.equal(item.unit_price, "100.00");
});

for (const upgrade of [false, true, "current", "pre008"]) {
  test(`commerce schema ${upgrade === "current" ? "current-schema upgrade" : upgrade ? "pre-001 upgrade" : "fresh"} defaults and constraints`, { skip: !mysqlEnabled }, async (t) => {
    const { db } = await commerceDatabase(t, upgrade);
    await db.query("INSERT INTO events (page_title,url) VALUES ('Draft','draft')");
    const [[event]] = await db.query("SELECT view_template,published FROM events");
    assert.equal(event.view_template, "signature");
    assert.equal(event.published, 0);
    const settingsTable = upgrade ? "commerce_settings" : "order_settings";
    const [[settings]] = await db.query(`SELECT * FROM ${settingsTable}`);
    assert.equal(settings.fee_enabled, 0);
    await assert.rejects(db.query(`UPDATE ${settingsTable} SET fee_basis_points = -1`));
    const [tables] = await db.query("SHOW TABLES LIKE 'commerce_%'");
    assert.equal(tables.length, upgrade ? 7 : 0);
    const [[column]] = await db.query("SHOW COLUMNS FROM member_products LIKE 'price'");
    assert.equal(column.Type, "decimal(12,2)");
  });
}

  test("upgrading from pre-008 preserves carts, orders and reservations and renames in-flight collection", { skip: !mysqlEnabled }, async (t) => {
    const tables = ["member_products", "commerce_carts", "commerce_cart_items", "commerce_orders", "commerce_order_items", "commerce_reservations"];
    const before = {};
    const { db } = await commerceDatabase(t, "pre008", async (legacy) => {
      await seedCommerce(legacy);
      await legacy.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
      await legacy.query("INSERT INTO commerce_cart_items(id,cart_id,product_id,member_id,quantity,version,product_version) VALUES(51,42,101,101,2,3,1)");
      for (const [id, status, capture] of [["legacy-pending", "awaiting_approval", null], ["legacy-capturing", "capture_in_progress", null], ["legacy-paid", "paid", "CAPTURE-OLD"]]) {
        await legacy.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,subtotal_cents,discount_cents,fee_cents,total_cents,
          pricing,idempotency_key,payload_hash,paypal_order_id,capture_id,expires_at) VALUES(?,101,7,?,2050,50,30,2030,?,?,'oldhash',?,?,NOW(6))`,
        [id, status, JSON.stringify({ retained: true }), id, `PAYPAL-${id}`, capture]);
        await legacy.query(`INSERT INTO commerce_order_items(order_id,product_id,event_id,member_id,cart_item_id,cart_item_version,product_version,
          quantity,unit_cents,snapshot) VALUES(?,101,101,101,51,3,1,2,1025,'{"name":"Original ticket"}')`, [id]);
        await legacy.query("INSERT INTO commerce_reservations(order_id,product_id,quantity,state) VALUES(?,101,2,?)", [id, capture ? "consumed" : "active"]);
      }
      for (const table of tables) before[table] = (await legacy.query(`SELECT * FROM ${table}`))[0];
    });
    before.commerce_orders.find((order) => order.id === "legacy-capturing").status = "collection_pending";
    await assert.rejects(db.query("UPDATE commerce_orders SET status='capture_in_progress' WHERE id='legacy-capturing'"), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
    for (const table of tables) {
      const expected = before[table].map(expectedMigratedColumns);
      const columns = Object.keys(expected[0]).map((key) => `\`${key}\``).join(",");
      if (table === "commerce_cart_items") {
        const [items] = await db.query(`SELECT id,cart_id,IF(member_id IS NULL,NULL,product_id) AS product_id,member_id,product_quantity AS quantity,item_version AS version,
          product_version FROM (${eventCartRows}) event_lines`);
        assert.deepEqual(items, expected, table);
      } else {
        const migrated = table === "commerce_order_items" ? "event_order_items" : table;
        assert.deepEqual((await db.query(`SELECT ${columns} FROM ${migrated}`))[0], expected, table);
      }
    }
    assert.deepEqual((await db.query("SELECT DISTINCT payment_method FROM commerce_orders"))[0], [{ payment_method: "paypal" }]);
  });

  for (const upgrade of [false, "pre008"]) test(`typed product references and free terminal state enforce constraints (${upgrade || "fresh"})`, { skip: !mysqlEnabled }, async (t) => {
    const { db } = await commerceDatabase(t, upgrade); await seedCommerce(db);
    await db.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Public','Ticket',0,5,'first','2026-04-01')");
    await db.query(`INSERT INTO ${upgrade ? "commerce_carts" : "order_carts"}(id,account_id) VALUES(1,101)`);
    await insertCartItem(db, "event", { cart_id: 1, product_id: 101, member_id: 101, product_version: 1 });
    await insertCartItem(db, "event", { cart_id: 1, non_member_product_id: 101, product_version: 1 });
    const orderTable = upgrade ? "commerce_orders" : "product_orders";
    const order = `INSERT INTO ${orderTable}(id,account_id,cart_version,${upgrade ? "status" : "order_status"},payment_method,order_subtotal,order_discount,order_fee,order_total,
      ${upgrade ? "pricing" : "order_pricing"},idempotency_key,payload_hash,${upgrade ? "expires_at" : "checkout_expires_at"}) VALUES(?,101,0,?,?,0,0,0,0,'{}',?,'hash',NOW(6))`;
    await db.query(order, ["free", "completed", "none", "free-key"]);
    for (const [status, method] of [["paid", "none"], ["creating_payment", "none"], ["completed", "paypal"]]) {
      await assert.rejects(db.query(order, ["bad", status, method, "bad-key"]));
    }
    await assert.rejects(db.query(`UPDATE ${orderTable} SET ${upgrade ? "capture_id" : "payment_id"}='FAKE' WHERE id='free'`));
    await assert.rejects(db.query(`UPDATE ${orderTable} SET ${upgrade ? "paypal_order_id" : "payment_order_id"}='FAKE' WHERE id='free'`));
    for (const [productId,eventId] of [[null,101], [0,101], [101,999], [101,null]]) {
      const id = await allocateFixtureCartId(db);
      await assert.rejects(db.query("INSERT INTO event_cart_items(id,cart_id,product_id,event_id,product_quantity,product_version) VALUES(?,1,?,?,1,1)", [id, productId, eventId]));
    }
    for (const productId of [null,0,-1]) {
      await assert.rejects(db.query(`INSERT INTO event_order_items(order_id,product_id,event_id,
        cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot) VALUES('free',?,101,1,1,1,1,0,'{}')`, [productId]));
    }
    await db.query(`INSERT INTO event_order_items(order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
      VALUES('free',101,101,1,1,1,1,0,'{}')`);
    await db.query(`INSERT INTO event_order_items(order_id,product_id,product_role,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
      VALUES('free',999,'Sponsor',101,2,1,1,1,0,'{"name":"Sponsor pass"}')`);
    const reservations = upgrade ? "commerce_reservations" : "order_reservations";
    await db.query(`INSERT INTO ${reservations}(order_id,product_id,quantity) VALUES('free',101,1)`);
    await db.query(`INSERT INTO ${reservations}(order_id,non_member_product_id,quantity) VALUES('free',101,1)`);
    for (const refs of [[101,null], [null,101], [101,101], [null,null], [null,999]]) {
      await assert.rejects(db.query(`INSERT INTO ${reservations}(order_id,product_id,non_member_product_id,quantity) VALUES('free',?,?,1)`, refs));
    }
    await assert.rejects(db.query("DELETE FROM member_products WHERE id=101"));
    await assert.rejects(db.query("DELETE FROM non_member_products WHERE id=101"));
  });

test("optional-target migration recalculates existing drafts without changing product data", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t);
  await seedCommerce(db);
  await db.query(`ALTER TABLE member_products MODIFY COLUMN is_draft BOOLEAN GENERATED ALWAYS AS (
    NULLIF(TRIM(name), '') IS NULL OR NULLIF(TRIM(type), '') IS NULL OR NULLIF(TRIM(target), '') IS NULL OR
    price IS NULL OR inventory IS NULL OR event_date IS NULL) STORED`);
  await db.query("UPDATE member_products SET target=NULL,image_name='retained.png' WHERE id=101");
  await db.query("INSERT INTO member_products(id,name,event_url) VALUES(103,'Unfinished','first')");
  const [before] = await db.query("SELECT * FROM member_products ORDER BY id");
  assert.deepEqual(before.map((row) => row.is_draft), [1, 0, 1]);
  const [[{ database }]] = await db.query("SELECT DATABASE() AS `database`");
  await runSql(db, "../../datastore/Migrations/007_optional_member_product_targets.mysql.sql", database);
  const [after] = await db.query("SELECT * FROM member_products ORDER BY id");
  assert.deepEqual(after.map((row) => row.is_draft), [0, 0, 1]);
  const storedValues = (rows) => rows.map((row) => {
    const stored = { ...row };
    delete stored.is_draft;
    return stored;
  });
  assert.deepEqual(storedValues(after), storedValues(before));
});

test("commerce migration preserves legacy prices and content, and rejects invalid legacy inventory", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t, "current", async (legacy) => {
    await seedCommerce(legacy);
    await legacy.query("UPDATE member_products SET price=123 WHERE id=101");
    await legacy.query("UPDATE events SET upper_hub_event_image_names='one.jpg,two.jpg',upper_hub_content='<h2>Retained</h2>' WHERE id=101");
  });
  const [[product]] = await db.query("SELECT price,inventory,active,version FROM member_products WHERE id=101");
  assert.deepEqual({ ...product }, { price: "123.00", inventory: 5, active: 1, version: 1 });
  const [[event]] = await db.query("SELECT view_template,upper_hub_event_image_names,upper_hub_content,published FROM events WHERE id=101");
  assert.equal(event.view_template, "signature"); assert.equal(event.published, 1);
  assert.equal(event.upper_hub_event_image_names, "one.jpg,two.jpg"); assert.equal(event.upper_hub_content, "<h2>Retained</h2>");
  await assert.rejects(commerceDatabase(t, "current", async (legacy) => {
    await seedCommerce(legacy);
    await legacy.query("UPDATE member_products SET inventory=-1 WHERE id=101");
  }), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
});
