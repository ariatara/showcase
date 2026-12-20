import { CommerceError } from "../Utilities/CommerceMoney.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";
import { OrderService } from "../Utilities/OrderService.js";
import { commerceDatabase, seedCommerce } from "./CommerceFixtures.js";

export function providerDouble(enabled = true) {
  const records = new Map();
  return {
    config: { enabled, mode: "sandbox", merchantId: "MERCHANT", clientId: "test-application" }, calls: 0, captures: 0,
    async verifyWebhook(event, headers) {
      if (headers.signature !== "valid") throw new CommerceError(400, "Invalid signature");
      return true;
    },
    async create(order) {
      this.calls++;
      if (!records.has(order.id)) records.set(order.id, { id: order.id, status: "APPROVED", purchase_units: [{
        reference_id: order.id, custom_id: order.id, payee: { merchant_id: "MERCHANT" },
        amount: { currency_code: "USD", value: (order.total_cents / 100).toFixed(2) },
      }] });
      return { id: order.id, approval: "https://www.sandbox.paypal.com/checkoutnow?token=" + order.id };
    },
    async get(id) { this.calls++; return structuredClone(records.get(id)); },
    async capture(order) {
      this.calls++;
      const data = records.get(order.paypal_order_id);
      if (data.status !== "COMPLETED") {
        this.captures++;
        data.status = "COMPLETED";
        data.purchase_units[0].payments = { captures: [{ id: order.id, status: "COMPLETED", amount: data.purchase_units[0].amount }] };
      }
      return structuredClone(data);
    },
  };
}

export async function orderFixture(t, enabled = false, upgrade = "current") {
  const fixture = await commerceDatabase(t, upgrade); await seedCommerce(fixture.db);
  await fixture.db.query(`INSERT INTO non_member_products(id,name,type,price,inventory,event_url,event_date)
    VALUES(101,'Public first','Ticket',0,5,'first','2026-04-01'),(102,'Public second','Ticket',0,5,'second','2026-04-02')`);
  const store = new CommerceStore(fixture.connect), paypal = providerDouble(enabled);
  return { ...fixture, store, paypal, orders: new OrderService(store, paypal) };
}

export async function checkoutInput(store, owner = 101, coupon = "", key = "free-checkout-key") {
  const quote = await store.quote(owner, coupon);
  return { hash: quote.hash, coupon, key };
}
