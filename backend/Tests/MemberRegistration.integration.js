import test from "node:test";
import assert from "node:assert/strict";
import Express from "express";
import CookieParser from "cookie-parser";
import JWToken from "jsonwebtoken";
import { SECRETS } from "../Configurations/Secrets.js";
import AuthenticateToken from "../Middlewares/TokenValidation.js";
import AuthorizeRoles from "../Middlewares/RoleAuthorization.js";
import { ROLES } from "../Configurations/Roles.js";
import { createMemberRegistrationHandler, createMemberReadHandler, createMemberUpdateHandler, createMemberDeleteHandler,
  createAdminMemberDeleteHandler } from "../Controllers/MemberRegistration.js";
import { commerceDatabase, seedCommerce, mysqlEnabled, insertCartItem } from "./CommerceFixtures.js";

async function fixture(t, upgrade = "current") {
  const { db, connect } = await commerceDatabase(t, upgrade); await seedCommerce(db);
  await db.query("INSERT INTO accounts(id,first_name,last_name,account_email,account_password) VALUES(103,'New','Account','new@example.invalid','unused')");
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('new@example.invalid','Non-member'),('one@example.invalid','Administrator')");
  const app = Express(); app.use(Express.json()); app.use(CookieParser());
  app.post("/registerMember", AuthenticateToken, AuthorizeRoles(ROLES.ADMINISTRATOR, ROLES.MEMBER, ROLES.NONMEMBER), createMemberRegistrationHandler(connect));
  app.get("/members/:id", AuthenticateToken, AuthorizeRoles(ROLES.ADMINISTRATOR, ROLES.MEMBER, ROLES.NONMEMBER), createMemberReadHandler(connect));
  app.put("/members/:id", AuthenticateToken, AuthorizeRoles(ROLES.ADMINISTRATOR, ROLES.MEMBER, ROLES.NONMEMBER), createMemberUpdateHandler(connect));
  app.delete("/members/:id", AuthenticateToken, AuthorizeRoles(ROLES.ADMINISTRATOR, ROLES.MEMBER, ROLES.NONMEMBER), createMemberDeleteHandler(connect));
  app.delete("/admin/members/:id", AuthenticateToken, AuthorizeRoles(ROLES.ADMINISTRATOR), createAdminMemberDeleteHandler(connect));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = async (body, id = 101, email = "one@example.invalid", roles = ["Administrator"], method = "POST", memberId = 101) => {
    const token = JWToken.sign({ id, account_email: email, account_roles: roles }, SECRETS.SITEKEY);
    const path = method === "POST" ? "/registerMember" : `/members/${memberId}`;
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { "Content-Type": "application/json", Cookie: `loginToken=${token}` }, body: method === "GET" ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const body = { account_email: "new@example.invalid", first_name: " New ", last_name: " Member ",
    age_group: "18-45", member_email: "new-member@example.invalid", membership_category: "Adult" };
  const memberRequest = (method, memberId, details, id = 101, email = "one@example.invalid", roles = ["Member"]) => request(details, id, email, roles, method, memberId);
  const adminDeleteRequest = async (memberId = 101, roles = ["Administrator"]) => {
    const token = JWToken.sign({ id: 101, account_email: "one@example.invalid", account_roles: roles }, SECRETS.SITEKEY);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/admin/members/${memberId}`,
      { method: "DELETE", headers: { Cookie: `loginToken=${token}` } });
    return { status: response.status, data: await response.json() };
  };
  return { db, request, body, memberRequest, adminDeleteRequest };
}

test("non-admin registration prices each category and creates inactive members without granting a role", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body } = await fixture(t);
  for (const [category, cents] of [["Adult",10000],["Kid",3000],["Senior",7500],["Student",5000],["Youth",5000]]) {
    const saved = await request({ ...body, membership_category: category, member_email: `${category}@example.invalid` }, 103, body.account_email, ["Non-member"]);
    assert.equal(saved.status, 200); assert.equal(saved.data.Result.membership_status, "inactive");
    const line = saved.data.Result.cart.lines.find((item) => item.member_id === saved.data.Result.id);
    assert.equal(line.unit_cents, cents); assert.equal(line.quantity, 1);
  }
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM account_roles WHERE account_email=? AND account_role='Member'", [body.account_email]))[0][0].n, 0);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE membership_status='inactive'"))[0][0].n, 5);
});

test("invalid, duplicate and failed cart inserts cannot leave an inactive profile or fee behind", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body } = await fixture(t);
  const own = (details) => request(details, 103, body.account_email, ["Non-member"]);
  for (const patch of [{ account_id: 101 }, { registration_cart_item_id: 101 }, { membership_status: "active" }, { member_status: "active" }, { price: 0 }, { member_email: "not-an-email" }, { first_name: " " }]) {
    assert.equal((await own({ ...body, ...patch })).status, 400);
  }
  await db.query("DELETE FROM membership_prices WHERE category='Adult'");
  assert.equal((await own(body)).status, 409);
  await db.query("INSERT INTO membership_prices(category,price) VALUES('Adult',100)");
  await db.query("CREATE TRIGGER reject_membership_line BEFORE INSERT ON membership_cart_items FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected cart failure'");
  assert.equal((await own(body)).status, 500);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE account_email=?", [body.account_email]))[0][0].n, 0);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM membership_cart_items"))[0][0].n, 0);
  await db.query("DROP TRIGGER reject_membership_line");
  const results = await Promise.all([own(body), own(body)]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200,409]);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM membership_cart_items"))[0][0].n, 1);
});

test("inactive profile edits are blocked and owned unpaid member deletion also removes the fee", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body, memberRequest } = await fixture(t);
  const saved = (await request(body, 103, body.account_email, ["Non-member"])).data.Result;
  const { account_email, ...details } = body;
  assert.equal((await memberRequest("PUT", saved.id, details, 103, account_email, ["Non-member"])).status, 409);
  assert.equal((await memberRequest("DELETE", saved.id, { cartVersion: 0 }, 103, account_email, ["Non-member"])).status, 409);
  const deleted = await memberRequest("DELETE", saved.id, { cartVersion: saved.cart.version }, 103, account_email, ["Non-member"]);
  assert.equal(deleted.status, 200); assert.equal(deleted.data.Result.cart.cartCount, 0);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE id=?", [saved.id]))[0][0].n, 0);
});

test("a full cart rejects registration without inserting a profile or advancing its version", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body } = await fixture(t);
  await db.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(103,103,50)");
  const profiles = Array.from({ length: 50 }, (_, index) => [body.account_email, "Existing", String(index), "18-45", `full-${index}@example.invalid`, "Adult", "inactive"]);
  await db.query("INSERT INTO members(account_email,first_name,last_name,age_group,member_email,membership_category,membership_status) VALUES ?", [profiles]);
  const [fees] = await db.query(`SELECT p.id AS price_id,m.id AS member_id FROM members m
    JOIN membership_prices p ON p.category=m.membership_category WHERE m.account_email=?`, [body.account_email]);
  for (const fee of fees) await insertCartItem(db, "membership", { cart_id: 103, membership_price_id: fee.price_id, member_id: fee.member_id });
  const result = await request(body, 103, body.account_email, ["Non-member"]);
  assert.equal(result.status, 400); assert.match(result.data.Error, /at most 50/);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE account_email=?", [body.account_email]))[0][0].n, 50);
  assert.equal((await db.query("SELECT version FROM commerce_carts WHERE id=103"))[0][0].version, 50);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM membership_cart_items WHERE cart_id=103"))[0][0].n, 50);
});

test("the cart line limit combines event and membership tables", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body } = await fixture(t);
  await db.query("INSERT INTO commerce_carts(id,account_id,version) VALUES(103,103,50)");
  const profiles = Array.from({ length: 49 }, (_, index) => [body.account_email, "Existing", String(index), "18-45", `mixed-${index}@example.invalid`, "Adult", "inactive"]);
  await db.query("INSERT INTO members(account_email,first_name,last_name,age_group,member_email,membership_category,membership_status) VALUES ?", [profiles]);
  const [fees] = await db.query(`SELECT p.id AS price_id,m.id AS member_id FROM members m
    JOIN membership_prices p ON p.category=m.membership_category WHERE m.account_email=?`, [body.account_email]);
  for (const fee of fees) await insertCartItem(db, "membership", { cart_id: 103, membership_price_id: fee.price_id, member_id: fee.member_id });
  await db.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(103,'Guest','Ticket',5,5,'first','2026-04-01')");
  await insertCartItem(db, "event", { cart_id: 103, non_member_product_id: 103, product_version: 1 });
  const result = await request(body, 103, body.account_email, ["Non-member"]);
  assert.equal(result.status, 400); assert.match(result.data.Error, /at most 50/);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM members WHERE account_email=?", [body.account_email]))[0][0].n, 49);
  assert.equal((await db.query("SELECT version FROM commerce_carts WHERE id=103"))[0][0].version, 50);
});

test("admin and account-holder registration create profiles while preserving a single Member role", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body } = await fixture(t);
  const saved = await request(body);
  assert.equal(saved.status, 200); assert.equal(saved.data.Status, true);
  assert.equal(saved.data.Result.membership_status, "active"); assert.equal(saved.data.Result.cart, undefined);
  const [[profile]] = await db.query("SELECT first_name,last_name,account_email FROM members WHERE id=?", [saved.data.Result.id]);
  assert.deepEqual(profile, { first_name: "New", last_name: "Member", account_email: body.account_email });
  assert.equal((await request({ ...body, member_email: "second-member@example.invalid" }, 103, body.account_email, ["Non-member"])).status, 200);
  const concurrent = await Promise.all(["third", "fourth"].map((name) => request({ ...body, member_email: `${name}@example.invalid` })));
  assert.ok(concurrent.every((result) => result.status === 200));
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM account_roles WHERE account_email=? AND account_role='Member'", [body.account_email]))[0][0].count, 1);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM members WHERE account_email=?", [body.account_email]))[0][0].count, 4);
});

test("account holders update their saved member profile without changing ownership, membership date, ID or roles", { skip: !mysqlEnabled }, async (t) => {
  const { db, memberRequest } = await fixture(t);
  const original = (await memberRequest("GET", 101)).data.Result;
  assert.equal(original.member_email, "m1@example.invalid");
  const [roles] = await db.query("SELECT * FROM account_roles ORDER BY id");
  const update = { first_name: " Updated ", last_name: " Name ", age_group: "60+", member_email: "updated@example.invalid", membership_category: "Senior" };
  const saved = await memberRequest("PUT", 101, update);
  assert.equal(saved.status, 200); assert.equal(saved.data.Status, true);
  const reloaded = (await memberRequest("GET", 101)).data.Result;
  assert.deepEqual(reloaded, { ...original, ...update, first_name: "Updated", last_name: "Name" });
  const [[stored]] = await db.query("SELECT * FROM members WHERE id=101");
  assert.equal(stored.first_name, "Updated"); assert.equal(stored.member_email, update.member_email);
  assert.equal(stored.account_email, original.account_email);
  assert.deepEqual((await db.query("SELECT * FROM account_roles ORDER BY id"))[0], roles);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM members"))[0][0].count, 2);
  assert.equal((await memberRequest("PUT", 101, { ...update, first_name: "Updated", last_name: "Name" })).status, 200);
});

test("member editing denies foreign profiles, stale roles and invalid changes without modifying stored data", { skip: !mysqlEnabled }, async (t) => {
  const { db, memberRequest } = await fixture(t);
  const [before] = await db.query("SELECT * FROM members ORDER BY id");
  const update = { first_name: "Changed", last_name: "Member", age_group: "18-45", member_email: "changed@example.invalid", membership_category: "Adult" };
  for (const method of ["GET", "PUT", "DELETE"]) {
    assert.equal((await memberRequest(method, 102, update)).status, 404);
    assert.equal((await memberRequest(method, 999999, update)).status, 404);
    assert.equal((await memberRequest(method, 101, update, 101, "two@example.invalid")).status, 404);
  }
  const duplicate = await memberRequest("PUT", 101, { ...update, member_email: "m2@example.invalid" });
  assert.equal(duplicate.status, 409); assert.match(duplicate.data.Error, /already exists/);
  for (const invalid of [{ age_group: "unknown" }, { membership_category: "unknown" }, { account_email: "two@example.invalid" }, { membership_date: "2020-01-01" }]) {
    assert.equal((await memberRequest("PUT", 101, { ...update, ...invalid })).status, 400);
  }
  await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid'");
  assert.equal((await memberRequest("GET", 101)).status, 404);
  assert.equal((await memberRequest("PUT", 101, update)).status, 404);
  assert.equal((await memberRequest("DELETE", 101)).status, 404);
  assert.deepEqual((await db.query("SELECT * FROM members ORDER BY id"))[0], before);
});

test("duplicate profiles and invalid lookup values leave no new Member role or partial profile", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body } = await fixture(t);
  const duplicate = await request({ ...body, member_email: "m1@example.invalid" });
  assert.equal(duplicate.status, 409); assert.match(duplicate.data.Error, /already exists/);
  for (const invalid of [{ age_group: "unknown" }, { membership_category: "unknown" }]) {
    assert.equal((await request({ ...body, ...invalid })).status, 400);
  }
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM account_roles WHERE account_email=? AND account_role='Member'", [body.account_email]))[0][0].count, 0);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM members WHERE account_email=?", [body.account_email]))[0][0].count, 0);
});

test("registration checks current administrator authority and account ownership, not claimed token roles", { skip: !mysqlEnabled }, async (t) => {
  const { db, request, body } = await fixture(t);
  assert.equal((await request(body, 102, "two@example.invalid", ["Administrator"])).status, 403);
  assert.equal((await request(body, 101, "wrong@example.invalid")).status, 403);
  await db.query("DELETE FROM account_roles WHERE account_email='one@example.invalid' AND account_role='Administrator'");
  assert.equal((await request(body)).status, 403);
  assert.equal((await request(body, 103, body.account_email, ["Non-member"])).status, 200);
});

test("deleting an owned member physically removes only that profile and preserves the account and roles", { skip: !mysqlEnabled }, async (t) => {
  const { db, memberRequest } = await fixture(t);
  const [accounts] = await db.query("SELECT id,account_email FROM accounts ORDER BY id");
  const [roles] = await db.query("SELECT * FROM account_roles ORDER BY id");
  const [otherMembers] = await db.query("SELECT * FROM members WHERE id<>101 ORDER BY id");
  const removed = await memberRequest("DELETE", 101);
  assert.equal(removed.status, 200); assert.equal(removed.data.Status, true);
  assert.deepEqual((await db.query("SELECT * FROM members ORDER BY id"))[0], otherMembers);
  assert.equal((await memberRequest("GET", 101)).status, 404);
  assert.equal((await memberRequest("DELETE", 101)).status, 404);
  assert.deepEqual((await db.query("SELECT id,account_email FROM accounts ORDER BY id"))[0], accounts);
  assert.deepEqual((await db.query("SELECT * FROM account_roles ORDER BY id"))[0], roles);
});

test("administrator can delete an inactive member and its unpaid membership cart item", { skip: !mysqlEnabled }, async (t) => {
  const { db, adminDeleteRequest } = await fixture(t);
  await db.query("UPDATE members SET membership_status='inactive' WHERE id=101");
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(101,101)");
  const [[price]] = await db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  const cartItemId = await insertCartItem(db, "membership", { cart_id: 101, membership_price_id: price.id, member_id: 101 });
  const deleted = await adminDeleteRequest();
  assert.equal(deleted.status, 200); assert.equal(deleted.data.Status, true);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM members WHERE id=101"))[0][0].count, 0);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM membership_cart_items WHERE id=?", [cartItemId]))[0][0].count, 0);
});

test("the API cannot orphan a membership fee by deleting an active profile", { skip: !mysqlEnabled }, async (t) => {
  const { db, memberRequest } = await fixture(t);
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(1,101)");
  const [[price]] = await db.query("SELECT id FROM membership_prices WHERE category='Adult'");
  const fee = await insertCartItem(db, "membership", { cart_id: 1, membership_price_id: price.id, member_id: 101 });
  const result = await memberRequest("DELETE", 101);
  assert.equal(result.status, 409);
  assert.deepEqual((await db.query("SELECT registration_cart_item_id FROM members WHERE id=101"))[0], [{ registration_cart_item_id: fee }]);
});

test("cart references protect members but order history belongs to the account", { skip: !mysqlEnabled }, async (t) => {
  const { db, memberRequest } = await fixture(t, "current");
  await db.query("INSERT INTO commerce_carts(id,account_id) VALUES(101,101)");
  await insertCartItem(db, "event", { cart_id: 101, product_id: 101, member_id: 101, product_version: 1 });
  const cartConflict = await memberRequest("DELETE", 101);
  assert.equal(cartConflict.status, 409); assert.match(cartConflict.data.Error, /linked to a cart/);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM event_cart_items"))[0][0].count, 1);
  await db.query(`INSERT INTO commerce_orders(id,account_id,cart_version,status,order_subtotal,order_discount,order_fee,order_total,pricing,idempotency_key,payload_hash,expires_at)
    VALUES('member-delete-test',101,0,'paid',10.25,0,0,10.25,'{}','member-delete-test',REPEAT('a',64),DATE_ADD(NOW(),INTERVAL 1 HOUR))`);
  await db.query(`INSERT INTO event_order_items(order_id,product_id,event_id,cart_item_id,cart_item_version,product_version,product_quantity,unit_price,product_snapshot)
    VALUES('member-delete-test',101,101,1,1,1,1,10.25,'{}')`);
  await db.query("DELETE FROM event_cart_items WHERE cart_id=101");
  assert.equal((await memberRequest("DELETE", 101)).status, 200);
  assert.equal((await memberRequest("GET", 101)).status, 404);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM commerce_orders"))[0][0].count, 1);
  assert.equal((await db.query("SELECT COUNT(*) AS count FROM event_order_items"))[0][0].count, 1);
});
