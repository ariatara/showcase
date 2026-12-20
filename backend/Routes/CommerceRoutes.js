import Express from "express";
import { authorizeCommerce, commerceFailure, csrfToken } from "../Middlewares/CommerceAuthorization.js";
import { CommerceError } from "../Utilities/CommerceMoney.js";

export function presentOrder(order) {
  return { id: order.id, status: order.status, currency: order.currency,
    paymentMethod: order.pricing?.simulatedPayment ? "development" : order.payment_method || "paypal",
    amounts: { subtotal: Number(order.subtotal_cents), discount: Number(order.discount_cents),
      fee: Number(order.fee_cents), total: Number(order.total_cents) },
    coupon: order.pricing?.coupon?.code || "", approvalUrl: order.approval_url, expiresAt: order.expires_at,
    items: order.items.map((item) => ({ ...item.product_snapshot, quantity: item.quantity, unit_cents: Number(item.unit_cents) })) };
}

export function commerceRouters(store, orders, config) {
  const member = Express.Router(), admin = Express.Router(), payments = Express.Router(), publicProducts = Express.Router();
  const handle = (work) => async (request, response) => {
    try { response.json({ Status: true, Result: await work(request) }); }
    catch (error) { commerceFailure(response, error); }
  };
  member.use(...authorizeCommerce(store, config));
  admin.use(...authorizeCommerce(store, config, "Administrator"));
  member.get("/context", handle(async (request) => ({
    ...await store.context(request.principal.id, request.memberClaim), csrf: csrfToken(request), paymentsEnabled: config.enabled,
    simulatedPayments: Boolean(config.simulatedPayments),
  })));
  member.get("/events/:event_url/products", handle((request) => {
    if (!Array.isArray(request.roles) || !request.roles.includes("Member")) throw new CommerceError(403, "A Member claim is required to view member products.");
    return store.catalog(request.principal.id, request.params.event_url, request.query.after || 0);
  }));
  publicProducts.get("/events/:event_url/non-member-products", handle((request) =>
    store.nonMemberCatalog(request.params.event_url, request.query.after || 0)));
  member.get("/cart", handle((request) => store.cart(request.principal.id, request.memberClaim)));
  member.post("/cart/items", handle((request) => store.changeCart(request.principal.id, "add", request.body, request.memberClaim, request.roles)));
  member.patch("/cart/items/:id", handle((request) => store.changeCart(request.principal.id, "update", { ...request.body, itemId: request.params.id }, request.memberClaim)));
  member.delete("/cart/items/:id", handle((request) => store.changeCart(request.principal.id, "remove", { ...request.body, itemId: request.params.id }, request.memberClaim)));
  member.post("/checkout/quote", handle((request) => store.quote(request.principal.id, request.body?.coupon ?? "", request.memberClaim)));
  member.post("/checkout", handle(async (request) => presentOrder(await orders.checkout(request.principal.id, request.body, request.roles))));
  member.get("/orders", (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    next();
  }, handle((request) => orders.list(request.principal.id, request.query)));
  member.get("/orders/:id/event-qr.png", async (request, response) => {
    response.set("Cache-Control", "private, no-store");
    try {
      const png = await orders.eventQr(request.params.id, request.principal.id);
      response.type("image/png").send(png);
    } catch (error) { commerceFailure(response, error); }
  });
  member.get("/orders/:id", handle(async (request) => presentOrder(await orders.get(request.params.id, request.principal.id))));
  for (const action of ["capture", "cancel"]) member.post(`/orders/:id/${action}`,
    handle(async (request) => presentOrder(await (action === "capture" ?
      orders.capture(request.params.id, request.principal.id, request.memberClaim) : orders.cancel(request.params.id, request.principal.id)))));
  admin.get("/settings", handle(async (request) => ({ ...await store.settings(), csrf: csrfToken(request) })));
  admin.get("/orders", handle((request) => orders.listAdmin(request.query)));
  admin.put("/settings", handle((request) => store.saveSettings(request.body)));
  admin.get("/coupons", handle((request) => store.coupons(request.query.after || 0)));
  admin.post("/coupons", handle((request) => store.saveCoupon(request.body)));
  admin.put("/coupons/:id", handle((request) => store.saveCoupon(request.body, request.params.id)));
  payments.post("/paypal/webhook", handle((request) => orders.webhook(request.body, request.headers)));
  return { member, admin, payments, publicProducts };
}
