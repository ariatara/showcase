import test from "node:test";
import assert from "node:assert/strict";
import { commerceDatabase, seedCommerce, mysqlEnabled, insertCartItem } from "./CommerceFixtures.js";
import { CommerceStore, eventCartRows } from "../Utilities/CommerceStore.js";

async function membershipCart(t) {
  const fixture = await mixedStore(t);
  await fixture.db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  const cart = await fixture.store.cart(101, false);
  const [[price]] = await fixture.db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  await insertCartItem(fixture.db, "membership", { cart_id: cart.id, membership_price_id: price.id, member_id: 101 });
  return fixture;
}

test("membership-only carts load for non-members and cleanup removes the profile atomically", { skip: !mysqlEnabled }, async (t) => {
  const { db, store } = await membershipCart(t);
  let cart = await store.cart(101, false);
  assert.equal(cart.cartCount, 1); assert.equal(cart.subtotal_cents, 10000);
  assert.equal(cart.lines[0].product_kind, "membership"); assert.equal(cart.lines[0].event_id, null);
  assert.equal(cart.lines[0].first_name, "Member"); assert.equal(cart.lines[0].issue, "");
  await assert.rejects(store.changeCart(101, "update", { itemId: cart.lines[0].id, quantity: 2, version: 0 }, false), { status: 400 });
  await assert.rejects(store.changeCart(101, "remove", { itemId: cart.lines[0].id, version: 1 }, false), { status: 409 });
  await assert.rejects(store.changeCart(102, "remove", { itemId: cart.lines[0].id, version: 0 }, false), { status: 404 });
  cart = await store.changeCart(101, "remove", { itemId: cart.lines[0].id, version: 0 }, false);
  assert.equal(cart.cartCount, 0); assert.equal(cart.version, 1);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE id=101"))[0][0].n, 0);
});

test("membership quotes exclude coupons and change when prices change without granting event eligibility", { skip: !mysqlEnabled }, async (t) => {
  const { db, store } = await membershipCart(t);
  assert.equal((await store.context(101)).members.length, 0);
  await assert.rejects(store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 }), { status: 403 });
  const quote = await store.quote(101, "", false);
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount) VALUES('FULL','percent',10000)");
  await assert.rejects(store.quote(101, "FULL", false), { status: 400 });
  await db.query("UPDATE membership_prices SET price=120 WHERE category='Adult'");
  assert.notEqual((await store.quote(101, "", false)).hash, quote.hash);
  await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 2, version: 0 }, false);
  const mixed = await store.quote(101, "FULL", false);
  assert.deepEqual(mixed.amounts, { subtotal: 12450, discount: 450, fee: 0, total: 12000 });
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM commerce_coupon_redemptions"))[0][0].n, 0);
});

test("owned multi-event cart enforces versions, eligibility and authoritative pricing", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current");
  await seedCommerce(db);
  const store = new CommerceStore(connect);
  const catalog = await store.catalog(101, "first");
  assert.equal(catalog.products[0].unit_cents, 1025);
  let cart = await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 2, version: 0 });
  assert.equal(cart.lines.length, 1);
  await assert.rejects(store.changeCart(101, "add", { productId: 102, memberId: 102, quantity: 1, version: 1 }), { status: 403 });
  await assert.rejects(store.changeCart(101, "add", { productId: 102, memberId: 101, quantity: 1, version: 0 }), { status: 409 });
  cart = await store.changeCart(101, "add", { productId: 102, memberId: 101, quantity: 1, version: 1 });
  assert.equal(cart.lines.length, 2);
  const quote = await store.quote(101, "");
  assert.deepEqual(quote.amounts, { subtotal: 4050, discount: 0, fee: 0, total: 4050 });
  await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount,max_uses) VALUES('SAVE','percent',1000,1)");
  await store.saveSettings({ version: 1, fee_enabled: true, fee_basis_points: 290, fee_fixed_cents: 30 });
  const discounted = await store.quote(101, "save");
  assert.deepEqual(discounted.amounts, { subtotal: 4050, discount: 405, fee: 136, total: 3781 });
  assert.notEqual(quote.hash, discounted.hash);
  await assert.rejects(store.changeCart(102, "remove", { itemId: cart.lines[0].id, version: 0 }), { status: 404 });
  cart = await store.changeCart(101, "update", { itemId: cart.lines[0].id, quantity: 1, version: cart.version });
  assert.equal(cart.lines[0].quantity, 1);
  cart = await store.changeCart(101, "remove", { itemId: cart.lines[1].id, version: cart.version });
  assert.equal(cart.lines.length, 1);
  await db.query("UPDATE account_roles SET account_role='Non-member' WHERE account_email='one@example.invalid'");
  await assert.rejects(store.quote(101, ""), { status: 403 });
});

async function mixedStore(t) {
  const fixture = await commerceDatabase(t, "current"); await seedCommerce(fixture.db);
  await fixture.db.query(`INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date,image_name)
    VALUES(101,'Public first','Ticket',2.25,5,'first','2026-04-01','public.png'),
    (102,'Public second','Ticket',0,5,'second','2026-04-02',NULL)`);
  return { ...fixture, store: new CommerceStore(fixture.connect) };
}

test("selected products add atomically with one cart version and merge with existing lines", { skip: !mysqlEnabled }, async (t) => {
  const { store } = await mixedStore(t);
  const items = [{ productKind: "member", productId: 101, memberId: 101, quantity: 2 },
    { productKind: "non-member", productId: 101, quantity: 3 }];
  let cart = await store.changeCart(101, "add", { version: 0, items });
  assert.equal(cart.version, 1); assert.equal(cart.cartCount, 5); assert.equal(cart.lines.length, 2);
  assert.equal(cart.subtotal_cents, 2725);
  cart = await store.changeCart(101, "add", { version: 1, items: items.map((item) => ({ ...item, quantity: 1 })) });
  assert.equal(cart.version, 2); assert.equal(cart.cartCount, 7); assert.equal(cart.lines.length, 2);
  await assert.rejects(store.changeCart(101, "add", { version: 1, items }), { status: 409 });
  assert.deepEqual(await store.cart(101), cart);
});

test("selected-product failures roll back every addition and preserve recipient and role checks", { skip: !mysqlEnabled }, async (t) => {
  const { store } = await mixedStore(t);
  const before = await store.changeCart(101, "add", { version: 0, productKind: "non-member", productId: 102, quantity: 1 });
  const first = { productKind: "non-member", productId: 101, quantity: 2 };
  for (const [second, status, claim] of [
    [{ productKind: "member", productId: 101, memberId: 101, quantity: 6 }, 409, true],
    [{ productKind: "member", productId: 101, memberId: 102, quantity: 1 }, 403, true],
    [{ productKind: "non-member", productId: 9999, quantity: 1 }, 404, true],
    [{ productKind: "member", productId: 101, memberId: 101, quantity: 1 }, 403, false],
  ]) {
    await assert.rejects(store.changeCart(101, "add", { version: before.version, items: [first, second] }, claim), { status });
    assert.deepEqual(await store.cart(101), before);
  }
});

test("selected-product batches reject invalid bounds and duplicate lines, and allow exactly 50 lines", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  const item = { productKind: "non-member", productId: 101, quantity: 1 };
  const before = await store.cart(101);
  for (const items of [null, {}, [], [null], [item, item], Array(51).fill(item),
    [{ ...item, quantity: 0 }], [{ ...item, quantity: 100 }], [{ ...item, quantity: 1.5 }]]) {
    await assert.rejects(store.changeCart(101, "add", { version: 0, items }), { status: 400 });
    assert.deepEqual(await store.cart(101), before);
  }
  await db.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES ?",
    [Array.from({ length: 49 }, (_, i) => [200+i, `Batch ${i}`, "Ticket", 1, 5, "first", "2026-04-01"])]);
  const items = [item, ...Array.from({ length: 49 }, (_, i) => ({ ...item, productId: 200+i }))];
  const cart = await store.changeCart(101, "add", { version: 0, items }, false);
  assert.equal(cart.lines.length, 50); assert.equal(cart.cartCount, 50); assert.equal(cart.version, 1);
  await assert.rejects(store.changeCart(101, "add", { version: 1, items: [{ ...item, productId: 102 }] }), { status: 400 });
  assert.deepEqual(await store.cart(101), cart);
});

test("simultaneous selected-product additions accept only one cart version", { skip: !mysqlEnabled }, async (t) => {
  const { store } = await mixedStore(t);
  const items = [101, 102].map((productId) => ({ productKind: "non-member", productId, quantity: 1 }));
  const results = await Promise.allSettled([items, [...items].reverse()].map((batch) => store.changeCart(101, "add", { version: 0, items: batch }, false)));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.find((result) => result.status === "rejected").reason.status, 409);
  const cart = await store.cart(101, false);
  assert.equal(cart.version, 1); assert.equal(cart.cartCount, 2);
});

test("selected products aggregate stock across recipients before committing any lines", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  await db.query(`INSERT INTO members(id,account_email,first_name,last_name,age_group,member_email,membership_category)
    VALUES(103,'one@example.invalid','Second','Person','18-45','second@example.invalid','Adult')`);
  const before = await store.cart(101);
  const items = [
    { productKind: "non-member", productId: 101, quantity: 1 },
    { productId: 101, memberId: 101, quantity: 3 },
    { productId: 101, memberId: 103, quantity: 3 },
  ];
  await assert.rejects(store.changeCart(101, "add", { version: 0, items }), { status: 409 });
  assert.deepEqual(await store.cart(101), before);
  items[2].quantity = 2;
  const cart = await store.changeCart(101, "add", { version: 0, items });
  assert.equal(cart.version, 1); assert.equal(cart.cartCount, 6); assert.equal(cart.lines.length, 3);
});

test("mixed cart groups colliding product IDs independently, merges quantities and returns one full context", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  let cart = await store.changeCart(101, "add", { productKind: "member", productId: 101, memberId: 101, quantity: 2, version: 0 });
  cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 2, version: cart.version });
  cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: cart.version });
  assert.equal(cart.lines.length, 2); assert.equal(cart.cartCount, 5); assert.equal(cart.subtotal_cents, 2725);
  const publicLine = cart.lines.find((line) => line.product_kind === "non-member");
  assert.equal(publicLine.member_id, null); assert.equal(publicLine.product_id, null);
  assert.equal(publicLine.non_member_product_id, 101); assert.equal(publicLine.image_name, "public.png");
  assert.equal(publicLine.available, 5); assert.equal(publicLine.first_name, null);
  const [stored] = await db.query(`SELECT product_id,event_id,member_id FROM (${eventCartRows}) event_lines ORDER BY member_id IS NULL`);
  assert.deepEqual(stored, [
    { product_id: 101, event_id: 101, member_id: 101 },
    { product_id: 101, event_id: 101, member_id: null },
  ]);
  const context = await store.context(101);
  assert.deepEqual(context.cart, cart); assert.equal(context.cartCount, 5);
  assert.equal(context.canPurchaseMemberProducts, true); assert.equal(context.members.length, 1);
  assert.equal((await store.quote(101)).amounts.total, 2725);
  cart = await store.changeCart(101, "update", { itemId: publicLine.id, quantity: 1, version: cart.version });
  assert.deepEqual((await db.query("SELECT item_version,product_version FROM event_cart_items WHERE id=?", [publicLine.id]))[0],
    [{ item_version: 3, product_version: 1 }]);
  await store.changeCart(101, "remove", { itemId: publicLine.id, version: cart.version });
  const [[saved]] = await db.query("SELECT event_line_state FROM commerce_carts WHERE id=?", [cart.id]);
  assert.deepEqual(saved.event_line_state, { [cart.lines.find((line) => line.member_id === 101).id]: { member_id: 101 } });
});

test("a moved product invalidates its old event reference until the cart line is refreshed", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  let cart = await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  await db.query("UPDATE member_products SET event_url='second',version=version+1 WHERE id=101");
  cart = await store.cart(101);
  assert.match(cart.lines[0].issue, /event changed/i);
  await assert.rejects(store.quote(101), { status: 409 });
  cart = await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: cart.version });
  assert.equal(cart.lines[0].event_id, 102);
  assert.equal((await db.query("SELECT event_id FROM event_cart_items WHERE id=?", [cart.lines[0].id]))[0][0].event_id, 102);
});

test("any buyer can buy public products but member details are redacted after claim or current role loss", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  let cart = await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0 });
  const protectedId = cart.lines[0].id;
  for (const claim of [false, true]) {
    if (claim) await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid'");
    const context = await store.context(101, claim);
    assert.equal(context.canPurchaseMemberProducts, false); assert.deepEqual(context.members, []);
    const line = context.cart.lines[0];
    for (const field of ["name", "image_name", "unit_cents", "available", "event_title", "event_url", "event_date", "first_name", "last_name", "target", "membership_category"]) {
      assert.equal(line[field], null, field);
    }
    assert.ok(line.issue); assert.equal(context.cart.subtotal_cents, null);
    await assert.rejects(store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: cart.version }, claim), { status: 403 });
    await assert.rejects(store.quote(101, "", claim), { status: 403 });
  }
  cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 2, version: cart.version }, false);
  cart = await store.changeCart(101, "remove", { itemId: protectedId, version: cart.version }, false);
  assert.equal(cart.cartCount, 2); assert.equal(cart.subtotal_cents, 450);
  assert.equal((await store.quote(101, "", false)).amounts.total, 450);
});

test("typed identity validation, aggregate recipient inventory and stale writes roll back", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  await db.query(`INSERT INTO members(id,account_email,first_name,last_name,age_group,member_email,membership_category)
    VALUES(103,'one@example.invalid','Other','Person','18-45','other@example.invalid','Senior')`);
  for (const patch of [{ productKind: "unknown" }, { productKind: null }, { productKind: "non-member", memberId: 101 }, { productKind: "member", memberId: null }]) {
    await assert.rejects(store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: 0, ...patch }), { status: 400 });
  }
  await db.query("UPDATE member_products SET target=NULL WHERE id=101");
  let cart = await store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 3, version: 0 });
  cart = await store.changeCart(101, "add", { productId: 101, memberId: 103, quantity: 2, version: cart.version });
  await assert.rejects(store.changeCart(101, "update", { itemId: cart.lines[1].id, quantity: 3, version: cart.version }), { status: 409 });
  assert.deepEqual(await store.cart(101), cart);
  const races = await Promise.allSettled([1,2].map((quantity) => store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity, version: cart.version })));
  assert.equal(races.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(races.find((result) => result.status === "rejected").reason.status, 409);
  await db.query("UPDATE member_products SET target='Adult' WHERE id=101");
  await assert.rejects(store.quote(101), { status: 409 });
  cart = await store.cart(101);
  assert.match(cart.lines.find((line) => line.member_id === 103).issue, /eligible/);
});

test("draft, retired and unpublished public products cannot be added and invalid lines remain removable", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  const input = { productKind: "non-member", productId: 101, quantity: 1, version: 0 };
  for (const change of ["UPDATE non_member_products SET active=FALSE WHERE id=101", "UPDATE non_member_products SET active=TRUE,price=NULL WHERE id=101",
    "UPDATE non_member_products SET price=2.25 WHERE id=101;UPDATE events SET published=FALSE WHERE id=101"]) {
    for (const sql of change.split(";")) await db.query(sql);
    await assert.rejects(store.changeCart(101, "add", input), { status: 404 });
  }
  await db.query("UPDATE events SET published=TRUE WHERE id=101");
  let cart = await store.changeCart(101, "add", input);
  await db.query("UPDATE non_member_products SET price=NULL WHERE id=101");
  cart = await store.cart(101);
  assert.equal(cart.subtotal_cents, null); assert.ok(cart.lines[0].issue);
  await assert.rejects(store.quote(101), { status: 409 });
  assert.equal((await store.changeCart(101, "remove", { itemId: cart.lines[0].id, version: cart.version })).cartCount, 0);
});

test("mixed carts enforce the 50-line and 99-unit merge boundaries", { skip: !mysqlEnabled }, async (t) => {
  const { store, db } = await mixedStore(t);
  await db.query("UPDATE non_member_products SET inventory=1000 WHERE id=101");
  let cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 99, version: 0 });
  await assert.rejects(store.changeCart(101, "add", { productKind: "non-member", productId: 101, quantity: 1, version: cart.version }), { status: 400 });
  await db.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES ?",
    [Array.from({ length: 49 }, (_, i) => [200+i, `Extra ${i}`, "Ticket", 1, 5, "first", "2026-04-01"])]);
  for (let i = 0; i < 49; i++) await insertCartItem(db, "event", {
    cart_id: cart.id, non_member_product_id: 200+i, product_version: 1,
  });
  await assert.rejects(store.changeCart(101, "add", { productId: 101, memberId: 101, quantity: 1, version: cart.version }), { status: 400 });
  cart = await store.changeCart(101, "add", { productKind: "non-member", productId: 200, quantity: 1, version: cart.version });
  assert.equal(cart.lines.length, 50); assert.equal(cart.cartCount, 149);
});
