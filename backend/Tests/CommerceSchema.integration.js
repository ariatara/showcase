import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, mysqlEnabled, seedCommerce, runSql } from "./CommerceFixtures.js";

for (const upgrade of [false, true, "current"]) {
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
