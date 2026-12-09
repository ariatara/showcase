import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, mysqlEnabled, seedCommerce, runSql } from "./CommerceFixtures.js";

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
    for (const table of tables) before[table] = (await legacy.query(`SELECT * FROM ${table} ORDER BY id`))[0];
  });
  before.members = before.members.map(({ member_status, ...member }) => ({ ...member, membership_status: member_status }));
  for (const table of tables) assert.deepEqual((await db.query(`SELECT * FROM ${table} ORDER BY id`))[0], before[table], table);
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
  if (original) assert.deepEqual(members.map(({ membership_status, ...member }) => member), original);
  await assert.rejects(db.query("UPDATE members SET membership_status='unknown' WHERE id=101"));
  await db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  const [[price]] = await db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(1,101)");
  await db.query("INSERT INTO commerce_cart_items(cart_id,membership_price_id,member_id,quantity,product_version) VALUES(1,?,101,1,NULL)", [price.id]);
  for (const [product, member, quantity, version] of [[101,101,1,null],[null,null,1,null],[null,102,2,null],[null,102,1,1]]) {
    await assert.rejects(db.query("INSERT INTO commerce_cart_items(cart_id,product_id,membership_price_id,member_id,quantity,product_version) VALUES(1,?,?,?,?,?)",
      [product,price.id,member,quantity,version]));
  }
  await assert.rejects(db.query("INSERT INTO commerce_cart_items(cart_id,membership_price_id,member_id,quantity) VALUES(1,?,101,1)", [price.id]));
  await assert.rejects(db.query("DELETE FROM members WHERE id=101"));
  await db.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,subtotal_cents,discount_cents,fee_cents,total_cents,pricing,idempotency_key,payload_hash,expires_at)
    VALUES('membership-history',101,0,'cancelled',10000,0,0,10000,'{}','membership-history','hash',NOW())`);
  await db.query(`INSERT INTO commerce_order_items(order_id,membership_price_id,member_id,event_id,cart_item_id,cart_item_version,product_version,quantity,unit_cents,snapshot)
    VALUES('membership-history',?,101,NULL,1,1,NULL,1,10000,'{"name":"Adult membership","memberName":"Member One"}')`, [price.id]);
  await assert.rejects(db.query("UPDATE commerce_order_items SET event_id=101 WHERE order_id='membership-history'"));
  await db.query("DELETE FROM commerce_cart_items WHERE cart_id=1");
  await assert.rejects(db.query("DELETE FROM members WHERE id=101"));
  await db.query("UPDATE commerce_order_items SET member_id=NULL WHERE order_id='membership-history'");
  await db.query("DELETE FROM members WHERE id=101");
  const [[item]] = await db.query("SELECT snapshot,unit_cents FROM commerce_order_items WHERE order_id='membership-history'");
  assert.equal(item.snapshot.memberName, "Member One"); assert.equal(Number(item.unit_cents), 10000);
});

for (const upgrade of [false, true, "current", "pre008"]) {
  test(`commerce schema ${upgrade === "current" ? "current-schema upgrade" : upgrade ? "pre-001 upgrade" : "fresh"} defaults and constraints`, { skip: !mysqlEnabled }, async (t) => {
    const { db } = await commerceDatabase(t, upgrade);
    await db.query("INSERT INTO events (page_title,url) VALUES ('Draft','draft')");
    const [[event]] = await db.query("SELECT view_template,published FROM events");
    assert.equal(event.view_template, "signature");
    assert.equal(event.published, 0);
    const [[settings]] = await db.query("SELECT * FROM commerce_settings");
    assert.equal(settings.fee_enabled, 0);
    await assert.rejects(db.query("UPDATE commerce_settings SET fee_basis_points = -1"));
    const [tables] = await db.query("SHOW TABLES LIKE 'commerce_%'");
    assert.equal(tables.length, 9);
    const [[column]] = await db.query("SHOW COLUMNS FROM member_products LIKE 'price'");
    assert.equal(column.Type, "decimal(12,2)");
  });
}

  test("008 preserves populated member carts, pending and paid orders and reservations", { skip: !mysqlEnabled }, async (t) => {
    const tables = ["member_products", "commerce_carts", "commerce_cart_items", "commerce_orders", "commerce_order_items", "commerce_reservations"];
    const before = {};
    const { db } = await commerceDatabase(t, "pre008", async (legacy) => {
      await seedCommerce(legacy);
      await legacy.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(42,101,7)");
      await legacy.query("INSERT INTO commerce_cart_items(id,cart_id,product_id,member_id,quantity,version,product_version) VALUES(51,42,101,101,2,3,1)");
      for (const [id, status, capture] of [["legacy-pending", "awaiting_approval", null], ["legacy-paid", "paid", "CAPTURE-OLD"]]) {
        await legacy.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,subtotal_cents,discount_cents,fee_cents,total_cents,
          pricing,idempotency_key,payload_hash,paypal_order_id,capture_id,expires_at) VALUES(?,101,7,?,2050,50,30,2030,?,?,'oldhash',?,?,NOW(6))`,
        [id, status, JSON.stringify({ retained: true }), id, `PAYPAL-${id}`, capture]);
        await legacy.query(`INSERT INTO commerce_order_items(order_id,product_id,event_id,member_id,cart_item_id,cart_item_version,product_version,
          quantity,unit_cents,snapshot) VALUES(?,101,101,101,51,3,1,2,1025,'{"name":"Original ticket"}')`, [id]);
        await legacy.query("INSERT INTO commerce_reservations(order_id,product_id,quantity,state) VALUES(?,101,2,?)", [id, capture ? "consumed" : "active"]);
      }
      for (const table of tables) before[table] = (await legacy.query(`SELECT * FROM ${table}`))[0];
    });
    for (const table of tables) {
      const columns = Object.keys(before[table][0]).map((key) => `\`${key}\``).join(",");
      assert.deepEqual((await db.query(`SELECT ${columns} FROM ${table}`))[0], before[table], table);
    }
    assert.deepEqual((await db.query("SELECT DISTINCT payment_method FROM commerce_orders"))[0], [{ payment_method: "paypal" }]);
  });

  for (const upgrade of [false, "pre008"]) test(`typed product references and free terminal state enforce constraints (${upgrade || "fresh"})`, { skip: !mysqlEnabled }, async (t) => {
    const { db } = await commerceDatabase(t, upgrade); await seedCommerce(db);
    await db.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Public','Ticket',0,5,'first','2026-04-01')");
    await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(1,101)");
    await db.query("INSERT INTO commerce_cart_items(cart_id,product_id,member_id,quantity,product_version) VALUES(1,101,101,1,1)");
    await db.query("INSERT INTO commerce_cart_items(cart_id,non_member_product_id,quantity,product_version) VALUES(1,101,1,1)");
    const order = `INSERT INTO commerce_orders(id,account_id,cart_version,status,payment_method,subtotal_cents,discount_cents,fee_cents,total_cents,
      pricing,idempotency_key,payload_hash,expires_at) VALUES(?,101,0,?,?,0,0,0,0,'{}',?,'hash',NOW(6))`;
    await db.query(order, ["free", "completed", "none", "free-key"]);
    for (const [status, method] of [["paid", "none"], ["creating_payment", "none"], ["completed", "paypal"]]) {
      await assert.rejects(db.query(order, ["bad", status, method, "bad-key"]));
    }
    await assert.rejects(db.query("UPDATE commerce_orders SET capture_id='FAKE' WHERE id='free'"));
    await assert.rejects(db.query("UPDATE commerce_orders SET paypal_order_id='FAKE' WHERE id='free'"));
    for (const refs of [[null, null, null], [101,101,101], [101,null,null], [null,101,101], [null,999,null]]) {
      await assert.rejects(db.query("INSERT INTO commerce_cart_items(cart_id,product_id,non_member_product_id,member_id,quantity,product_version) VALUES(1,?,?,?,1,1)", refs));
      await assert.rejects(db.query(`INSERT INTO commerce_order_items(order_id,product_id,non_member_product_id,member_id,event_id,
        cart_item_id,cart_item_version,product_version,quantity,unit_cents,snapshot) VALUES('free',?,?,?,101,1,1,1,1,0,'{}')`, refs));
    }
    await db.query(`INSERT INTO commerce_order_items(order_id,non_member_product_id,event_id,cart_item_id,cart_item_version,product_version,quantity,unit_cents,snapshot)
      VALUES('free',101,101,1,1,1,1,0,'{}')`);
    await db.query("INSERT INTO commerce_reservations(order_id,product_id,quantity) VALUES('free',101,1)");
    await db.query("INSERT INTO commerce_reservations(order_id,non_member_product_id,quantity) VALUES('free',101,1)");
    for (const refs of [[101,null], [null,101], [101,101], [null,null], [null,999]]) {
      await assert.rejects(db.query("INSERT INTO commerce_reservations(order_id,product_id,non_member_product_id,quantity) VALUES('free',?,?,1)", refs));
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
