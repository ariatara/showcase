import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, mysqlEnabled, seedCommerce } from "./CommerceFixtures.js";
import { replaceMemberProducts, replaceNonMemberProducts } from "../Utilities/MemberProductWrites.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";

test("partial product rows round-trip images and blanks, then complete under the same ID", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t);
  await seedCommerce(db);
  const store = new CommerceStore(connect);
  for (const [table, save] of [["member_products", replaceMemberProducts], ["non_member_products", replaceNonMemberProducts]]) {
    const result = await save(db, "first", [{}, { productName: "Image-only draft", productImage: "productImage_123_draft.png", productInventory: 0 }], 1, { allowPartial: true });
    const [rows] = await db.query(`SELECT * FROM ${table} WHERE event_url='first' AND active=TRUE ORDER BY id`);
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.is_draft === 1));
    assert.equal(rows[0].name, null);
    assert.equal(rows[0].price, null);
    assert.equal(rows[0].inventory, null);
    assert.equal(rows[0].event_date, null);
    assert.equal(rows[1].image_name, "productImage_123_draft.png");
    assert.equal(rows[1].inventory, 0);
    if (table === "member_products") {
      assert.deepEqual((await store.catalog(101, "first")).products, []);
      await assert.rejects(store.changeCart(101, "add", { version: 0, productId: rows[1].id, memberId: 101, quantity: 1 }), /unavailable/);
    }
    const completed = await save(db, "first", [{ ...result.products[1], productName: "Complete ticket", productType: "Ticket", productTarget: "Adult",
      productPrice: "12.75", productInventory: 3, eventDate: "2026-12-01" }], result.version, { allowPartial: true });
    assert.equal(completed.products[0].productId, rows[1].id);
    const [[loaded]] = await db.query(`SELECT * FROM ${table} WHERE id=?`, [rows[1].id]);
    assert.equal(loaded.is_draft, 0);
    assert.equal(loaded.image_name, rows[1].image_name);
    assert.equal(loaded.price, "12.75");
    if (table === "member_products") assert.equal((await store.catalog(101, "first")).products[0].id, rows[1].id);
  }
});

for (const upgrade of [false, true]) test(`free product prices persist on ${upgrade ? "upgraded" : "fresh"} databases without becoming missing prices`, { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, upgrade);
  await seedCommerce(db);
  for (const [table, save] of [["member_products", replaceMemberProducts], ["non_member_products", replaceNonMemberProducts]]) {
    const saved = await save(db, "first", [{ productName: "Free admission", productPrice: "0", productImage: "free.png" }], 1, { allowPartial: true });
    const id = saved.products[0].productId;
    const [[draft]] = await db.query(`SELECT price, image_name, is_draft FROM ${table} WHERE id=?`, [id]);
    assert.equal(draft.price, "0.00");
    assert.equal(draft.image_name, "free.png");
    assert.equal(draft.is_draft, 1);
    await save(db, "first", [{ ...saved.products[0], productType: "Ticket", productTarget: "Adult", productInventory: 5, eventDate: "2026-12-01" }], saved.version);
    const [[complete]] = await db.query(`SELECT price, is_draft FROM ${table} WHERE id=?`, [id]);
    assert.equal(complete.price, "0.00");
    assert.equal(complete.is_draft, 0);
    await assert.rejects(db.query(`UPDATE ${table} SET price=-0.01 WHERE id=?`, [id]), { code: "ER_CHECK_CONSTRAINT_VIOLATED" });
  }
  const catalog = await new CommerceStore(connect).catalog(101, "first");
  assert.equal(catalog.products.length, 1);
  assert.equal(catalog.products[0].unit_cents, 0);
});

for (const upgrade of [false, true]) test(`None-target member products remain visible on ${upgrade ? "upgraded" : "fresh"} databases`, { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, upgrade);
  await seedCommerce(db);
  const saved = await replaceMemberProducts(db, "first", [{ productId: 101, version: 1,
    productName: "General admission", productType: "Ticket", productTarget: "", productPrice: "10.25",
    productInventory: 5, eventDate: "2026-12-01", productImage: "admission.png" }], 1, { allowPartial: true });
  const [[row]] = await db.query("SELECT id,target,is_draft,image_name FROM member_products WHERE id=101");
  assert.equal(row.is_draft, 0);
  assert.equal(row.target, null);
  assert.equal(row.image_name, "admission.png");
  assert.equal(saved.products[0].productId, row.id);
  const store = new CommerceStore(connect);
  assert.equal((await store.catalog(101, "first")).products[0].id, row.id);
  await assert.rejects(store.changeCart(101, "add", { productId: row.id, memberId: 102, quantity: 1, version: 0 }), { status: 403 });
  const cart = await store.changeCart(101, "add", { productId: row.id, memberId: 101, quantity: 1, version: 0 });
  assert.equal(cart.lines[0].issue, "");
  assert.equal((await store.quote(101)).amounts.total, 1025);
  await db.query("INSERT INTO membership_categories(category) VALUES('Other category')");
  await db.query("UPDATE members SET membership_category='Other category' WHERE id=101");
  assert.equal((await store.quote(101)).amounts.total, 1025);
  await db.query("UPDATE member_products SET target='Adult' WHERE id=101");
  await assert.rejects(store.quote(101), /no longer eligible/);
  await assert.rejects(store.changeCart(101, "add", { productId: row.id, memberId: 101, quantity: 1, version: cart.version }), { status: 403 });
});

test("making a cart product incomplete leaves a readable, removable but unpurchasable cart item", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t);
  await seedCommerce(db);
  const store = new CommerceStore(connect);
  await store.changeCart(101, "add", { version: 0, productId: 101, memberId: 101, quantity: 1 });
  await replaceMemberProducts(db, "first", [{ productId: 101, version: 1, productName: "Draft ticket" }], 1, { allowPartial: true });
  const cart = await store.cart(101);
  assert.equal(cart.lines[0].unit_cents, null);
  assert.match(cart.lines[0].issue, /no longer available/);
  await assert.rejects(store.transaction(async (connection) => store.priceCart(connection, await store.account(connection, 101), "")), /no longer available/);
  assert.equal((await store.changeCart(101, "remove", { version: cart.version, itemId: cart.lines[0].id })).lines.length, 0);
});

test("product saves preserve identity, cents, collection versions and retirement", { skip: !mysqlEnabled }, async (t) => {
  const { db } = await commerceDatabase(t);
  await seedCommerce(db);
  const product = { productId: 101, version: 1, productName: "Updated ticket", productType: "Ticket",
    productTarget: "Adult", productPrice: "10.01", productInventory: 0, eventDate: "2026-04-01" };
  const saved = await replaceMemberProducts(db, "first", [product], 1);
  assert.equal(saved.products[0].productId, 101);
  assert.equal(saved.products[0].version, 2);
  assert.equal(saved.version, 2);
  await assert.rejects(replaceMemberProducts(db, "first", [product], 1), { status: 409 });
  await assert.rejects(replaceMemberProducts(db, "second", [saved.products[0]], 1), { status: 409 });
  await replaceMemberProducts(db, "first", [], 2);
  const [[stored]] = await db.query("SELECT * FROM member_products WHERE id=101");
  assert.equal(stored.active, 0);
  assert.equal(stored.price, "10.01");
  assert.equal(stored.inventory, 0);
});
