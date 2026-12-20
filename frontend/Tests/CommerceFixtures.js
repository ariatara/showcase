import { galleryFixture, imageBytes } from "./GalleryFixtures.js";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

export const commerceToken = (claims = {}) => `header.${Buffer.from(JSON.stringify({ first_name: "Test",
  exp: Math.floor(Date.now() / 1000) + 3600, ...claims })).toString("base64url")}.signature`;

export async function commerceFixture(page, { access = "member", viewTemplate = "signature" } = {}) {
  const gallery = await galleryFixture(page);
  gallery.row.view_template = viewTemplate;
  const state = { version: 0, lines: [], catalogReads: 0, captures: 0, captureStatus: "paid", quoteError: "", orders: {}, access,
    accountId: 101, buyerName: "Test Buyer", paymentsEnabled: true, writes: [], contextError: "", mutationError: "", mutationStatus: 409, mutationGate: null,
    qrStatus: 200, qrReads: 0,
    members: [{ id: 101, first_name: "Test", last_name: "Member", membership_category: "Adult" }],
    memberProducts: [101, 102].map((id) => ({ id, name: id === 101 ? "First ticket" : "Second ticket", type: "Ticket",
      target: "Adult", image_name: "member ticket.png", unit_cents: id === 101 ? 1025 : 2000, available: 5,
      event_date: "2026-04-01", event_url: id === 101 ? "gallery_event" : "second", event_title: id === 101 ? "First event" : "Second event" })) };
  if (access !== "guest") await page.context().addCookies([{ name: "loginToken", value: commerceToken(), url: "http://127.0.0.1:5174" }]);
  gallery.nonMemberProducts = [{ id: 201, name: "Guest ticket", type: "Ticket", price: "0.00", inventory: 5,
    event_date: "2026-04-01", image_name: "guest.png" }];
  state.nonMemberProducts = gallery.nonMemberProducts;
  const cart = () => ({ version: state.version, lines: structuredClone(state.lines),
    cartCount: state.lines.reduce((sum, line) => sum + line.quantity, 0),
    subtotal_cents: state.lines.some((line) => line.unit_cents == null) ? null : state.lines.reduce((sum, line) => sum + line.quantity * line.unit_cents, 0) });
  const quote = (coupon = "") => {
    const current = cart(), subtotal = current.subtotal_cents ?? 0;
    const discount = coupon === "FREE" ? state.lines.filter((line) => line.product_kind !== "membership")
      .reduce((sum, line) => sum + line.quantity * (line.unit_cents ?? 0), 0) : 0;
    const fee = subtotal > discount ? state.feeFixedCents || 0 : 0;
    const amounts = { subtotal, discount, fee, total: subtotal - discount + fee };
    return { cart: current, amounts, coupon: coupon ? { code: coupon } : null,
      hash: createHash("sha256").update(JSON.stringify([current, amounts, coupon])).digest("hex") };
  };
  const consume = (order) => {
    for (const item of order.items) {
      const line = state.lines.find((line) => line.id === item.cartItemId);
      if (line) line.quantity -= item.quantity;
    }
    state.lines = state.lines.filter((line) => line.quantity > 0); state.version++;
  };
  const requestKeys = new Map();
  await page.route("http://localhost:3000/account/commerce/**", async (route) => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204 });
    const ok = (Result) => route.fulfill({ json: { Status: true, Result } });
    const fail = (status, Error) => route.fulfill({ status, json: { Status: false, Error } });
    if (state.access === "guest") return fail(401, "Sign in to use your cart.");
    const body = method === "GET" ? {} : request.postDataJSON();
    if (path.endsWith("/context")) {
      if (state.contextError) return fail(503, state.contextError);
      return ok({ accountId: state.accountId, buyerName: state.buyerName, csrf: "test-csrf", paymentsEnabled: state.paymentsEnabled,
        simulatedPayments: state.simulatedPayments,
        canPurchaseMemberProducts: state.access === "member", cart: cart(), cartVersion: state.version, cartCount: cart().cartCount,
        pendingOrderId: Object.values(state.orders).find((order) => !["paid", "completed", "cancelled", "expired", "failed", "refunded", "reversed"].includes(order.status))?.id ?? null,
        members: state.access === "member" ? state.members : [] });
    }
    if (path.includes("/events/")) {
      if (state.access !== "member") return fail(403, "Member access required.");
      state.catalogReads++;
      const second = path.includes("/second/");
      return ok({ products: state.memberProducts.filter((product) => product.event_url === (second ? "second" : "gallery_event")), next: null });
    }
    if (path.endsWith("/cart")) return ok(cart());
    if (path.includes("/cart/items")) {
      state.writes.push({ method, path, body });
      if (state.mutationGate) await state.mutationGate;
      if (state.mutationError) return fail(state.mutationStatus, state.mutationError);
      if (body.version !== state.version) return fail(409, "Cart changed. Reload.");
      if (method === "PATCH" && (!Number.isInteger(body.quantity) || body.quantity < 1 || body.quantity > 99)) return fail(400, "Invalid quantity.");
      if (method === "POST") {
        const items = body.items ?? [body], lines = structuredClone(state.lines);
        if (!Array.isArray(items) || !items.length || items.length > 50) return fail(400, "Select from 1 to 50 products.");
        for (const item of items) {
          if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) return fail(400, "Invalid quantity.");
          const member = item.productKind !== "non-member";
          if (member && state.access !== "member") return fail(403, "Member access required.");
          const product = (member ? state.memberProducts : state.nonMemberProducts).find((product) => product.id === item.productId);
          if (!product) return fail(404, "Product unavailable.");
          const recipient = member ? state.members.find((person) => person.id === item.memberId &&
            (product.target == null || person.membership_category === product.target)) : null;
          if (member && !recipient) return fail(403, "Select an eligible member.");
          const kind = member ? "member" : "non-member", key = member ? "product_id" : "non_member_product_id";
          const existing = lines.find((line) => (line.product_kind || "member") === kind && line[key] === item.productId &&
            (!member || line.member_id === item.memberId));
          const combined = lines.filter((line) => (line.product_kind || "member") === kind && line[key] === item.productId)
            .reduce((sum, line) => sum + line.quantity, item.quantity);
          if (combined > (member ? product.available : product.inventory)) return fail(409, "Insufficient available inventory.");
          if ((existing?.quantity || 0) + item.quantity > 99 || (!existing && lines.length >= 50)) return fail(400, "Cart limit exceeded.");
          if (existing) existing.quantity += item.quantity;
          else lines.push({ id: Math.max(0, ...lines.map((line) => line.id)) + 1, product_kind: kind,
            product_id: member ? product.id : null, non_member_product_id: member ? null : product.id,
            member_id: recipient?.id ?? null, first_name: recipient?.first_name, last_name: recipient?.last_name,
            name: product.name, image_name: product.image_name, event_date: product.event_date, event_title: product.event_title || "First event",
            event_url: product.event_url || "gallery_event", quantity: item.quantity,
            unit_cents: member ? product.unit_cents : Math.round(Number(product.price) * 100), issue: "", available: member ? product.available : product.inventory });
        }
        state.lines = lines;
      }
      else if (method === "DELETE") state.lines = state.lines.filter((line) => line.id !== Number(path.split("/").at(-1)));
      else state.lines.find((line) => line.id === Number(path.split("/").at(-1))).quantity = body.quantity;
      state.version++; return ok(cart());
    }
    if (path.endsWith("/checkout/quote")) {
      if (state.quoteError) return fail(409, state.quoteError);
      if (!state.lines.length) return fail(400, "Your cart is empty.");
      if (body.coupon && state.lines.every((line) => line.product_kind === "membership")) return fail(400, "Coupons do not apply to membership fees.");
      return ok(quote(body.coupon));
    }
    const id = "11111111-1111-4111-8111-111111111111";
    if (path.endsWith("/checkout")) {
      if (requestKeys.has(body.key)) return ok(state.orders[requestKeys.get(body.key)]);
      const current = quote(body.coupon);
      if (body.hash !== current.hash) return fail(409, "Cart changed. Review your total.");
      const free = current.amounts.total === 0;
      if (!free && !state.paymentsEnabled) return fail(503, "Purchasing is not enabled.");
      const simulated = !free && state.simulatedPayments;
      state.orders[id] = { id, paymentMethod: free ? "none" : simulated ? "development" : "paypal",
        status: free ? "completed" : simulated ? "paid" : "awaiting_approval",
        amounts: current.amounts, items: state.lines.map(({ member_id, ...line }) => ({ ...line, cartItemId: line.id,
          eventTitle: line.event_title, membershipCategory: line.membership_category, memberName: member_id ? `${line.first_name} ${line.last_name}` : null })),
        approvalUrl: free || simulated ? null : "https://www.sandbox.paypal.com/checkoutnow?token=test" };
      requestKeys.set(body.key, id);
      if (free || simulated) consume(state.orders[id]);
      return ok(state.orders[id]);
    }
    if (path === `/account/commerce/orders/${id}/event-qr.png` && method === "GET") {
      state.qrReads++;
      if (state.qrStatus !== 200) return fail(state.qrStatus, "QR not available.");
      return route.fulfill({ contentType: "image/png", body: imageBytes(410, 410) });
    }
    if (path.includes("/orders/")) {
      if (path.endsWith("/capture") && !["paid", "completed"].includes(state.orders[id].status)) {
        state.captures++; state.orders[id].status = state.captureStatus;
        if (state.captureStatus === "paid") consume(state.orders[id]);
      }
      if (path.endsWith("/cancel")) state.orders[id].status = "cancelled";
      return ok(state.orders[id]);
    }
    throw new Error(`Unexpected commerce request ${method} ${path}`);
  });
  await page.route("https://www.sandbox.paypal.com/**", (route) => route.fulfill({
    contentType: "text/html", body: `<script>location.href="http://127.0.0.1:5174/shoppingCheckout?order=11111111-1111-4111-8111-111111111111&action=return"</script>`,
  }));
  return state;
}
