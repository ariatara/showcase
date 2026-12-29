import test from "node:test";
import assert from "node:assert/strict";
import Express from "express";
import CookieParser from "cookie-parser";
import JWToken from "jsonwebtoken";
import { SECRETS } from "../Configurations/Secrets.js";
import { commerceDatabase, seedCommerce, mysqlEnabled } from "./CommerceFixtures.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";
import { OrderService } from "../Utilities/OrderService.js";
import { commerceRouters } from "../Routes/CommerceRoutes.js";

test("commerce endpoints enforce verified identity, current roles, ownership and CSRF", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), config = { origin: "http://localhost:5173", enabled: false };
  const routes = commerceRouters(store, new OrderService(store, { config }), config);
  const app = Express(); app.use(Express.json()); app.use(CookieParser());
  app.use("/account/commerce", routes.member); app.use("/auth/commerce", routes.admin);
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const token = JWToken.sign({ id: 101, account_email: "one@example.invalid", first_name: "Old", last_name: "Token Name",
    account_roles: ["Administrator", "Member"] }, SECRETS.SITEKEY);
  const request = async (path, { method = "GET", body, csrf, cookie = token, origin = config.origin } = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method,
      headers: { "Content-Type": "application/json", Origin: origin, Cookie: `loginToken=${cookie}`, ...(csrf ? { "X-Commerce-CSRF": csrf } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await request("/account/commerce/context", { cookie: "" })).status, 401);
  assert.equal((await request("/account/commerce/context", { cookie: "invalid" })).status, 401);
  const context = (await request("/account/commerce/context")).data.Result;
  assert.equal(context.buyerName, "Test One");
  assert.equal(context.members.length, 1); assert.equal(context.paymentsEnabled, false);
  assert.equal((await request("/auth/commerce/settings")).status, 403);
  const body = { productId: 101, memberId: 101, quantity: 1, version: 0 };
  assert.equal((await request("/account/commerce/cart/items", { method: "POST", body })).status, 403);
  assert.equal((await request("/account/commerce/cart/items", { method: "POST", body, csrf: context.csrf, origin: "https://foreign.invalid" })).status, 403);
  assert.equal((await request("/account/commerce/cart/items", { method: "POST", body, csrf: context.csrf })).status, 200);
  const selection = { version: 1, items: [
    { productId: 101, memberId: 101, quantity: 1 }, { productId: 102, memberId: 101, quantity: 2 },
  ] };
  assert.equal((await request("/account/commerce/cart/items", { method: "POST", body: selection })).status, 403);
  const batch = await request("/account/commerce/cart/items", { method: "POST", body: selection, csrf: context.csrf });
  assert.equal(batch.status, 200); assert.equal(batch.data.Result.cartCount, 4); assert.equal(batch.data.Result.version, 2);
  const quote = (await request("/account/commerce/checkout/quote", { method: "POST", body: {}, csrf: context.csrf })).data.Result;
  assert.equal((await request("/account/commerce/checkout", { method: "POST", body: { hash: quote.hash, key: "disabled-paid" }, csrf: context.csrf })).status, 503);
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('one@example.invalid','Administrator')");
  assert.equal((await request("/auth/commerce/settings")).status, 200);
  const fee = { version: 1, fee_enabled: true, fee_basis_points: 200, fee_fixed_cents: 30 };
  assert.equal((await request("/auth/commerce/settings", { method: "PUT", body: fee })).status, 403);
  assert.equal((await request("/auth/commerce/settings", { method: "PUT", body: fee, csrf: context.csrf })).status, 200);
  assert.equal((await request("/auth/commerce/settings", { method: "PUT", body: fee, csrf: context.csrf })).status, 409);
  const coupon = { code: "TEN", kind: "percent", amount: 1000, active: true, starts_at: null, ends_at: null, max_uses: 1, per_account: 1 };
  const saved = await request("/auth/commerce/coupons", { method: "POST", body: coupon, csrf: context.csrf });
  assert.equal(saved.status, 200);
  assert.equal((await request(`/auth/commerce/coupons/${saved.data.Result.id}`, {
    method: "PUT", body: { ...coupon, version: 1, active: false }, csrf: context.csrf,
  })).status, 200);
  await db.query("UPDATE events SET published=FALSE WHERE id=101");
  const memberToken = JWToken.sign({ id: 101, account_email: "one@example.invalid", account_roles: ["Member"] }, SECRETS.SITEKEY);
  assert.equal((await request("/account/commerce/events/first/products", { cookie: memberToken })).status, 404);
  await db.query("UPDATE account_roles SET account_role='Non-member' WHERE account_email='one@example.invalid' AND account_role='Member'");
  const stale = await request("/account/commerce/context");
  assert.equal(stale.status, 200); assert.equal(stale.data.Result.canPurchaseMemberProducts, false);
  assert.equal(stale.data.Result.cart.lines[0].name, null);
});

test("event product catalogs keep non-member products public and require the Member JWT claim for member products", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  const store = new CommerceStore(connect), config = { origin: "http://localhost:5173", enabled: false };
  const routes = commerceRouters(store, new OrderService(store, { config }), config);
  const app = Express(); app.use(CookieParser());
  app.use("/user", routes.publicProducts); app.use("/account/commerce", routes.member);
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = async (path, cookie) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { headers: cookie ? { Cookie: `loginToken=${cookie}` } : {} });
    return { status: response.status, body: await response.json() };
  };
  const publicPath = "/user/events/first/non-member-products", memberPath = "/account/commerce/events/first/products";
  await db.query("UPDATE member_products SET target=NULL,image_name='member ticket.png' WHERE id=101");
  await db.query("INSERT INTO member_products(name,event_url) VALUES ('Unfinished', 'first')");
  await db.query("INSERT INTO non_member_products(name,type,price,inventory,event_url,event_date,image_name) VALUES ?",
    [Array.from({ length: 21 }, (_, index) => [`Public ${index}`, "Ticket", index, 5, "first", "2026-04-01", index === 0 ? "guest ticket.png" : null])]);
  await db.query("INSERT INTO non_member_products(name,event_url) VALUES ('Incomplete', 'first')");
  await db.query("INSERT INTO non_member_products(name,type,price,inventory,event_url,event_date,active) VALUES ('Retired','Ticket',1,1,'first','2026-04-01',FALSE)");
  const result = await request(publicPath);
  assert.equal(result.status, 200);
  assert.equal(result.body.Result.products.length, 20);
  assert.equal(result.body.Result.products[0].unit_cents, 0);
  assert.equal(result.body.Result.products[0].image_name, "guest ticket.png");
  assert.equal(result.body.Result.products[1].image_name, null);
  assert.deepEqual(Object.keys(result.body.Result.products[0]).sort(), ["available", "event_date", "id", "image_name", "name", "unit_cents"]);
  assert.equal((await request(`${publicPath}?after=${result.body.Result.next}`, "invalid")).body.Result.products.length, 1);
  assert.equal((await request(`${publicPath}?after=-1`)).status, 400);
  assert.equal((await request(memberPath)).status, 401);
  assert.equal((await request(memberPath, "invalid")).status, 401);
  for (const roles of [["Member"], ["Administrator", "Member"], ["Administrator"], [], undefined, "Member"]) {
    const token = JWToken.sign({ id: 101, account_email: "one@example.invalid", account_roles: roles }, SECRETS.SITEKEY);
    const response = await request(memberPath, token);
    const allowed = Array.isArray(roles) && roles.includes("Member");
    assert.equal(response.status, allowed ? 200 : 403);
    if (allowed) {
      assert.deepEqual(response.body.Result.products.map((row) => row.id), [101]);
      assert.equal(response.body.Result.products[0].image_name, "member ticket.png");
    }
  }
  const expired = JWToken.sign({ id: 101, account_email: "one@example.invalid", account_roles: ["Member"] }, SECRETS.SITEKEY, { expiresIn: -1 });
  assert.equal((await request(memberPath, expired)).status, 401);
  await db.query("UPDATE events SET published=FALSE WHERE id=101");
  assert.equal((await request(publicPath)).status, 404);
});

test("buyer API protects typed member mutations and account-owned mixed/free checkout without requiring a Member role", { skip: !mysqlEnabled }, async (t) => {
  const { db, connect } = await commerceDatabase(t, "current"); await seedCommerce(db);
  await db.query("DELETE FROM account_roles WHERE account_email='two@example.invalid'");
  await db.query("INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date) VALUES(101,'Free public','Ticket',0,10,'first','2026-04-01')");
  const store = new CommerceStore(connect), config = { origin: "http://localhost:5173", enabled: false };
  const routes = commerceRouters(store, new OrderService(store, { config }), config);
  const app = Express(); app.use(Express.json(), CookieParser()); app.use("/account/commerce", routes.member);
  const server = await new Promise((resolve) => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const token = (id, roles, email = id === 101 ? "one@example.invalid" : "two@example.invalid") =>
    JWToken.sign({ id, account_email: email, account_roles: roles }, SECRETS.SITEKEY);
  const request = async (path, cookie, body, csrf, method = body ? "POST" : "GET") => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/account/commerce${path}`, { method,
      headers: { "Content-Type": "application/json", Origin: config.origin, Cookie: `loginToken=${cookie}`,
        ...(csrf ? { "X-Commerce-CSRF": csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, ...await response.json() };
  };
  for (const roles of [["Administrator"], [], "Member", undefined, ["member"], ["Non-member"]]) {
    const cookie = token(101, roles), context = (await request("/context", cookie)).Result;
    assert.equal(context.canPurchaseMemberProducts, false);
    assert.equal((await request("/cart/items", cookie, { productId: 101, memberId: 101, quantity: 1, version: 0 }, context.csrf)).status, 403);
  }
  assert.equal((await request("/context", token(101, ["Member"], "wrong@example.invalid"))).status, 401);
  const cookie = token(102, ["Member"]), context = (await request("/context", cookie)).Result;
  assert.equal(context.accountId, 102); assert.equal(context.canPurchaseMemberProducts, false);
  assert.equal(context.buyerName, "Test Two");
  assert.equal(context.cart.cartCount, 0); assert.equal(context.cart.subtotal_cents, 0);
  const body = { productKind: "non-member", productId: 101, quantity: 2, version: 0, accountId: 101, unit_cents: 9000, account_roles: ["Member"] };
  assert.equal((await request("/cart/items", cookie, { ...body, memberId: 102 }, context.csrf)).status, 400);
  assert.equal((await request("/cart/items", cookie, { ...body, productKind: "constructor" }, context.csrf)).status, 400);
  const added = await request("/cart/items", cookie, body, context.csrf);
  assert.equal(added.status, 200); assert.equal(added.Result.cartCount, 2); assert.equal(added.Result.lines[0].unit_cents, 0);
  assert.equal((await request("/cart/items", cookie, body, context.csrf)).status, 409);
  const otherCookie = token(101, ["Member"]), otherContext = (await request("/context", otherCookie)).Result;
  assert.equal((await request(`/cart/items/${added.Result.lines[0].id}`, otherCookie, { version: 0 }, otherContext.csrf, "DELETE")).status, 404);
  const quote = (await request("/checkout/quote", cookie, {}, context.csrf)).Result;
  const order = await request("/checkout", cookie, { hash: quote.hash, key: "public-free-checkout", total: 100, product_role: "Member" }, context.csrf);
  assert.equal(order.status, 200); assert.equal(order.Result.status, "completed"); assert.equal(order.Result.paymentMethod, "none");
  assert.equal(order.Result.items[0].memberName, null);
  const [[publicItem]] = await db.query("SELECT product_id,product_role FROM event_order_items WHERE order_id=?", [order.Result.id]);
  assert.deepEqual(publicItem, { product_id: 101, product_role: null });
  assert.equal((await request(`/orders/${order.Result.id}`, otherCookie)).status, 404);
  for (const action of ["capture", "cancel"]) {
    assert.equal((await request(`/orders/${order.Result.id}/${action}`, cookie, {}, context.csrf)).Result.status, "completed");
    assert.equal((await request(`/orders/${order.Result.id}/${action}`, otherCookie, {}, otherContext.csrf)).status, 404);
  }
  const completed = (await request("/context", cookie)).Result;
  assert.equal(completed.cartCount, 0); assert.equal(completed.pendingOrderId, null);

  await db.query("INSERT INTO role_types(role) VALUES('Sponsor')");
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('two@example.invalid','Sponsor')");
  const sponsor = token(102, ["Administrator", "Sponsor"]), sponsorContext = (await request("/context", sponsor)).Result;
  assert.equal((await request("/cart/items", sponsor, { ...body, version: sponsorContext.cart.version }, sponsorContext.csrf)).status, 200);
  assert.equal((await db.query("SELECT product_role FROM event_cart_items"))[0][0].product_role, "Sponsor");
  const sponsorQuote = (await request("/checkout/quote", sponsor, {}, sponsorContext.csrf)).Result;
  const sponsorOrder = await request("/checkout", sponsor, { hash: sponsorQuote.hash, key: "sponsor-checkout", product_role: "Administrator" }, sponsorContext.csrf);
  assert.equal(sponsorOrder.status, 200);
  const [[sponsorItem]] = await db.query("SELECT product_role FROM event_order_items WHERE order_id=?", [sponsorOrder.Result.id]);
  assert.equal(sponsorItem.product_role, "Sponsor");

  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('one@example.invalid','Non-member')");
  await db.query("UPDATE member_products SET price=0 WHERE id=101");
  const mixedCookie = token(101, ["Administrator", "Member", "Non-member"]);
  const mixedContext = (await request("/context", mixedCookie)).Result;
  const add = (body) => request("/cart/items", mixedCookie, body, mixedContext.csrf);
  assert.equal((await add({ productId: 101, memberId: 101, quantity: 1, version: 0 })).status, 200);
  assert.equal((await add({ productKind: "non-member", productId: 101, quantity: 1, version: 1 })).status, 200);
  const mixedQuote = (await request("/checkout/quote", mixedCookie, {}, mixedContext.csrf)).Result;
  const input = { hash: mixedQuote.hash, key: "mixed-role-checkout", product_role: "Administrator" };
  const mixedOrder = await request("/checkout", mixedCookie, input, mixedContext.csrf);
  assert.equal(mixedOrder.Result.status, "completed");
  assert.equal((await request("/checkout", otherCookie, input, otherContext.csrf)).Result.id, mixedOrder.Result.id);
  const [lines] = await db.query(`SELECT o.account_id,i.product_id,i.product_role FROM event_order_items i
    JOIN commerce_orders o ON o.id=i.order_id WHERE o.id=? ORDER BY i.product_role`, [mixedOrder.Result.id]);
  assert.deepEqual(lines, [{ product_id: 101, account_id: 101, product_role: "Member" },
    { product_id: 101, account_id: 101, product_role: "Non-member" }]);
});
