import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import Express from "express";
import CookieParser from "cookie-parser";
import JWToken from "jsonwebtoken";
import { SECRETS } from "../Configurations/Secrets.js";
import { authorizeCommerce } from "../Middlewares/CommerceAuthorization.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";
import { createMemberRegistrationHandler, createMemberListHandler, createMemberDeleteHandler } from "../Controllers/MemberRegistration.js";
import { commerceDatabase, seedCommerce, mysqlEnabled } from "./CommerceFixtures.js";

test("member mutations require verified identity, Origin and CSRF while lists enforce ownership and status", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), app = Express();
  app.use(Express.json(), CookieParser(), ...authorizeCommerce(store, { origin: "http://localhost:5173" }));
  app.post("/register", createMemberRegistrationHandler(connect));
  app.get("/members/:account_email", createMemberListHandler(connect));
  app.delete("/members/:id", createMemberDeleteHandler(connect));
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const token = JWToken.sign({ id: 101, account_email: "one@example.invalid", account_roles: ["Member"] }, SECRETS.SITEKEY);
  const csrf = createHmac("sha256", SECRETS.SITEKEY).update(token).digest("hex");
  const headers = { "Content-Type": "application/json", Cookie: `loginToken=${token}`, Origin: "http://localhost:5173", "X-Commerce-CSRF": csrf };
  const body = { account_email: "one@example.invalid", first_name: "New", last_name: "Person", age_group: "18-45", member_email: "person@example.invalid", membership_category: "Adult" };
  const request = async (path, method, data, overrides = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { ...headers, ...overrides }, body: data ? JSON.stringify(data) : undefined });
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await request("/register", "POST", body, { Cookie: "" })).status, 401);
  assert.equal((await request("/register", "POST", body, { Origin: "https://foreign.invalid" })).status, 403);
  assert.equal((await request("/register", "POST", body, { "X-Commerce-CSRF": "" })).status, 403);
  assert.equal((await request("/register", "POST", { ...body, account_email: "two@example.invalid" })).status, 403);
  const saved = await request("/register", "POST", body);
  assert.equal(saved.status, 200); assert.equal(saved.data.Result.membership_status, "inactive");
  assert.equal((await request("/members/two%40example.invalid", "GET")).status, 403);
  const list = (await request("/members/one%40example.invalid", "GET")).data.Result;
  assert.equal(list.find((item) => item.id === 101).membership_status, "active");
  const pending = list.find((item) => item.id === saved.data.Result.id);
  assert.equal(pending.can_edit, false); assert.equal(pending.can_delete, true);
  const other = (await request("/register", "POST", { ...body, member_email: "other@example.invalid" })).data.Result;
  await db.query(`INSERT INTO commerce_orders(id,account_id,cart_version,order_subtotal,order_discount,order_fee,order_total,
    pricing,idempotency_key,payload_hash,expires_at) VALUES('pending-fee',101,1,100,0,0,100,'{}','pending-fee','hash',NOW())`);
  const [fee] = saved.data.Result.cart.lines;
  await db.query(`INSERT INTO membership_order_items(order_id,membership_price_id,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot)
    VALUES('pending-fee',?,?,1,1,100,'{}')`, [fee.membership_price_id, fee.id]);
  const after = (await request("/members/one%40example.invalid", "GET")).data.Result;
  assert.equal(after.find((item) => item.id === pending.id).can_delete, false);
  assert.equal(after.find((item) => item.id === other.id).can_delete, true);
  assert.equal((await request(`/members/${pending.id}`, "DELETE", { cartVersion: other.cart.version })).status, 409);
  assert.equal((await request(`/members/${other.id}`, "DELETE", { cartVersion: other.cart.version })).status, 200);
  assert.equal((await store.cart(101)).cartCount, 1);
});
