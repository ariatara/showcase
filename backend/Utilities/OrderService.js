import { randomUUID } from "node:crypto";
import { CommerceError, couponCode, dollars, integer } from "./CommerceMoney.js";
import { eventCartRows, lockEventCartRow, hash, utcDate, updateEventCartQuantity, removeEventLineState } from "./CommerceStore.js";
import { verifyOrder, verifyPayment } from "../Services/PayPalClient.js";
import { productReference, lockProducts, requireProduct, requireRecipient, resolveProductRole } from "./ProductCommerce.js";
import { requireMembership } from "./MembershipCommerce.js";
import { ROLES } from "../Configurations/Roles.js";
import { listOrders, listAdminOrders, eventQrImage } from "./OrderHistory.js";
import { generateOrderEventQrs } from "./OrderEventQr.js";

const finalStates = ["paid", "refunded", "reversed", "cancelled", "expired", "failed", "completed"];
const creationWindow = 5 * 60 * 60 * 1000;

export class OrderService {
  constructor(store, paypal) {
    this.store = store; this.paypal = paypal;
    this.providerKey = hash([paypal.config.mode, paypal.config.merchantId, paypal.config.clientId]);
  }

  assertProvider(order) {
    if (this.paypal.config.simulatedPayments) {
      throw new CommerceError(503, "PayPal orders cannot be processed in development mode. Restart with npm start.");
    }
    if (order.pricing.providerKey !== this.providerKey) {
      throw new CommerceError(503, "PayPal configuration changed for this order. Restore its original configuration before reconciliation.");
    }
  }

  async read(db, id, owner, lock = false) {
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw new CommerceError(400, "Invalid order ID.");
    const [[order]] = await db.query(`SELECT o.*,CAST(order_subtotal*100 AS SIGNED) AS subtotal_cents,CAST(order_discount*100 AS SIGNED) AS discount_cents,
      CAST(order_fee*100 AS SIGNED) AS fee_cents,CAST(order_total*100 AS SIGNED) AS total_cents
      FROM commerce_orders o WHERE id=?${owner == null ? "" : " AND account_id=?"}${lock ? " FOR UPDATE" : ""}`,
      owner == null ? [id] : [id, owner]);
    if (!order) throw new CommerceError(404, "Order not found.");
    const fields = "id,order_id,product_role,cart_item_id,cart_item_version,product_quantity AS quantity,unit_price,product_snapshot";
    const [items] = await db.query(`SELECT i.*,CAST(unit_price*100 AS SIGNED) AS unit_cents FROM (
      SELECT ${fields},product_id,event_id,product_version,NULL AS membership_price_id FROM event_order_items WHERE order_id=?
      UNION ALL
      SELECT ${fields},NULL,NULL,NULL,membership_price_id FROM membership_order_items WHERE order_id=?
      ) i
      ORDER BY (product_id IS NULL OR COALESCE(NULLIF(product_snapshot->>'$.product_kind','null'),'member')='non-member'),
        COALESCE(product_id,membership_price_id),id,cart_item_id`, [id, id]);
    return { ...order, items };
  }

  async get(id, owner) {
    return this.store.transaction((db) => this.read(db, id, owner));
  }

  list(owner, query) {
    return listOrders(this.store, owner, query);
  }

  listAdmin(query) {
    return listAdminOrders(this.store, query);
  }

  async eventQr(id, owner) {
    try { return await eventQrImage(this.store, id, owner); }
    catch (error) {
      if (!this.paypal.config.simulatedPayments || ![409, 503].includes(error.status)) throw error;
      const order = await this.get(id, owner);
      if (!order.pricing?.simulatedPayment) throw error;
      await generateOrderEventQrs(this.store, { orderId: id, owner, limit: 1 });
      return eventQrImage(this.store, id, owner);
    }
  }

  async generateSettledEventQr(order) {
    if (!["paid", "completed"].includes(order.status) ||
        !order.items.some((item) => item.membership_price_id === null)) return;
    try {
      const result = await generateOrderEventQrs(this.store, { orderId: order.id, owner: order.account_id, limit: 1 });
      if (result.errors || result.unrecorded) console.error("Event QR generation after settlement needs retry:", order.id);
    } catch (error) {
      console.error("Event QR generation after settlement needs retry:", order.id, error.status || error.code || "internal_error");
    }
  }

  async reserve(owner, input, verifiedRoles) {
    if (!input || typeof input.key !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(input.key) ||
        typeof input.hash !== "string" || !/^[a-f0-9]{64}$/.test(input.hash)) throw new CommerceError(400, "A quote and checkout request key are required.");
    if (input.coupon != null && typeof input.coupon !== "string") throw new CommerceError(400, "Coupon must be a single code.");
    const code = input.coupon ? couponCode(input.coupon) : "";
    const payload = hash([input.hash, code]);
    return this.store.transaction(async (db) => {
      const claims = Array.isArray(verifiedRoles) ? verifiedRoles : [];
      const account = await this.store.buyer(db, owner, claims.includes(ROLES.MEMBER));
      await this.store.loadCart(db, account);
      const [[existing]] = await db.query("SELECT id,payload_hash FROM commerce_orders WHERE account_id=? AND idempotency_key=?", [owner, input.key]);
      if (existing) {
        if (existing.payload_hash !== payload) throw new CommerceError(409, "Checkout request key was already used for different details.");
        return this.read(db, existing.id, owner);
      }
      const [[pending]] = await db.query("SELECT id FROM commerce_orders WHERE account_id=? AND status NOT IN (?) LIMIT 1", [owner, finalStates]);
      if (pending) {
        const error = new CommerceError(409, "An earlier checkout is unresolved. Open that order before starting another payment.");
        error.orderId = pending.id;
        throw error;
      }
      const quote = await this.store.priceCart(db, account, code);
      if (quote.hash !== input.hash) throw new CommerceError(409, "Prices, coupon, fee or cart changed. Review a new quote before paying.");
      const eligibleRoles = claims.filter((role) => account.currentRoles.includes(role));
      const id = randomUUID(), amounts = quote.amounts;
      const free = amounts.total === 0;
      if (!free && !this.paypal.config.enabled) throw new CommerceError(503, "Purchasing is not enabled. No payment has been created.");
      const simulated = !free && this.paypal.config.simulatedPayments;
      const payment = free ? {} : simulated ? { simulatedPayment: true } : { providerKey: this.providerKey };
      const { fee_fixed_cents, ...settings } = quote.settings;
      const coupon = quote.coupon?.kind === "fixed" ? { ...quote.coupon, amount: dollars(quote.coupon.amount) } : quote.coupon;
      await db.query(`INSERT INTO commerce_orders(id,account_id,cart_version,order_subtotal,order_discount,order_fee,order_total,pricing,
        coupon_id,idempotency_key,payload_hash,status,payment_method,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,DATE_ADD(NOW(6),INTERVAL 30 MINUTE))`,
      [id, owner, quote.cart.version, dollars(amounts.subtotal), dollars(amounts.discount), dollars(amounts.fee), dollars(amounts.total),
        JSON.stringify({ coupon, settings: { ...settings, fee_fixed_amount: dollars(fee_fixed_cents) }, ...payment }),
        quote.coupon?.id ?? null, input.key, payload, free ? "completed" : "creating_payment", free ? "none" : "paypal"]);
      const quantities = new Map();
      for (const line of quote.cart.lines) {
        const product = productReference(line);
        const productSnapshot = { name: line.name, type: line.type, target: line.target, product_kind: product.kind,
          image_name: line.image_name, eventTitle: line.event_title, eventURL: line.event_url, eventDate: line.event_date,
          memberName: product.kind !== "non-member" ? `${line.first_name} ${line.last_name}` : null,
          ...(product.kind === "membership" ? { memberEmail: line.member_email, membershipCategory: line.membership_category } : {}) };
        const fields = "order_id,product_role,cart_item_id,cart_item_version,product_quantity,unit_price,product_snapshot";
        const values = [id, resolveProductRole(product.requiredRole, eligibleRoles), line.id, line.version, line.quantity,
          dollars(line.unit_cents), JSON.stringify(productSnapshot)];
        if (product.kind === "membership") {
          await db.query(`INSERT INTO membership_order_items(${fields},membership_price_id) VALUES(?,?,?,?,?,?,?,?)`, [...values, product.id]);
        } else {
          await db.query(`INSERT INTO event_order_items(${fields},product_id,event_id,product_version) VALUES(?,?,?,?,?,?,?,?,?,?)`,
            [...values, product.id, line.event_id, line.current_version]);
          quantities.set(product.key, { ...product, quantity: (quantities.get(product.key)?.quantity || 0) + line.quantity });
        }
      }
      for (const product of quantities.values()) await db.query(`INSERT INTO commerce_reservations(order_id,${product.column},quantity) VALUES(?,?,?)`, [id, product.id, product.quantity]);
      if (quote.coupon) await db.query("INSERT INTO commerce_coupon_redemptions(order_id,coupon_id,account_id) VALUES(?,?,?)", [id, quote.coupon.id, owner]);
      if (free || simulated) await this.settle(db, await this.read(db, id, owner), simulated);
      if (simulated) {
        // The schema requires the PayPal method for positive totals. Use a distinct local reference, never a provider order.
        await db.query("UPDATE commerce_orders SET status='paid',capture_id=? WHERE id=?", [`DEV-${id}`, id]);
      }
      return this.read(db, id, owner);
    });
  }

  async checkout(owner, input, verifiedRoles) {
    const order = await this.reserve(owner, input, verifiedRoles);
    if (order.payment_method === "none" || order.pricing.simulatedPayment) {
      await this.generateSettledEventQr(order);
      return order;
    }
    if (this.paypal.config.simulatedPayments) this.assertProvider(order);
    if (!this.paypal.config.enabled) throw new CommerceError(503, "Purchasing is not enabled. No payment has been created.");
    try { return await this.createPayment(order); }
    catch (error) { error.orderId = order.id; throw error; }
  }

  async createPayment(order) {
    if (order.status !== "creating_payment") return order;
    this.assertProvider(order);
    if (Date.now() - utcDate(order.created_at).getTime() >= creationWindow) {
      await this.store.transaction((db) => db.query("UPDATE commerce_orders SET status='reconciliation_required' WHERE id=? AND status='creating_payment'", [order.id]));
      throw new CommerceError(409, "Payment creation requires reconciliation; its safe retry window has elapsed.");
    }
    const provider = await this.paypal.create(order);
    return this.store.transaction(async (db) => {
      const current = await this.read(db, order.id, null, true);
      if (current.paypal_order_id && current.paypal_order_id !== provider.id) throw new CommerceError(502, "PayPal returned a conflicting order. Reconciliation is required.");
      await db.query(`UPDATE commerce_orders SET paypal_order_id=?,approval_url=?,status='awaiting_approval'
        WHERE id=? AND status='creating_payment'`, [provider.id, provider.approval, order.id]);
      return this.read(db, order.id);
    });
  }

  async settle(db, order, activateMembers = false) {
    await lockProducts(db, order.items);
    const [reservations] = await db.query(`SELECT * FROM commerce_reservations WHERE order_id=? AND state='active'
      ORDER BY product_id IS NULL,COALESCE(product_id,non_member_product_id) FOR UPDATE`, [order.id]);
    const expected = new Map();
    for (const item of order.items) {
      const product = productReference(item);
      if (product.kind !== "membership") expected.set(product.key, (expected.get(product.key) || 0) + item.quantity);
    }
    if (reservations.length !== expected.size || reservations.some((row) => expected.get(productReference(row).key) !== row.quantity)) {
      throw new CommerceError(409, "Order reservations are inconsistent. Reconciliation is required.");
    }
    for (const reservation of reservations) {
      const product = productReference(reservation);
      const [result] = await db.query(`UPDATE ${product.table} SET inventory=inventory-?,version=version+1 WHERE id=? AND inventory>=?`,
        [reservation.quantity, product.id, reservation.quantity]);
      if (!result.affectedRows) throw new CommerceError(409, "Reserved stock is inconsistent. Reconciliation is required.");
    }
    await db.query("UPDATE commerce_reservations SET state='consumed' WHERE order_id=? AND state='active'", [order.id]);
    await db.query("UPDATE commerce_coupon_redemptions SET state='consumed' WHERE order_id=? AND state='reserved'", [order.id]);
    if (activateMembers) {
      await db.query(`UPDATE members m
        JOIN membership_cart_items c ON c.member_id=m.id
        JOIN membership_order_items i ON i.cart_item_id=c.id AND i.order_id=?
        JOIN accounts a ON a.id=? AND a.account_email=m.account_email
        SET m.membership_status='active'
        WHERE m.membership_status='inactive'`, [order.id, order.account_id]);
    }
    for (const item of order.items) {
      const table = productReference(item).kind === "membership" ? "membership_cart_items" : "event_cart_items";
      const [[line]] = table === "event_cart_items"
        ? await db.query(lockEventCartRow, [item.cart_item_id])
        : await db.query("SELECT product_quantity FROM membership_cart_items WHERE id=? FOR UPDATE", [item.cart_item_id]);
      if (line && table === "event_cart_items" && line.item_version == null) {
        throw new CommerceError(409, "Event cart item details are missing. Reconciliation is required.");
      }
      if (line?.product_quantity > item.quantity) {
        if (table === "event_cart_items") {
          await updateEventCartQuantity(db, line.cart_id, item.cart_item_id, line.product_quantity - item.quantity);
        } else await db.query("UPDATE membership_cart_items SET product_quantity=product_quantity-?,item_version=item_version+1 WHERE id=?", [item.quantity, item.cart_item_id]);
      }
      else if (line) {
        await db.query(`DELETE FROM ${table} WHERE id=?`, [item.cart_item_id]);
        if (table === "event_cart_items") await removeEventLineState(db, line.cart_id, item.cart_item_id);
      }
    }
    await db.query("UPDATE commerce_carts SET version=version+1 WHERE account_id=?", [order.account_id]);
  }

  async applyPayment(order, provider) {
    this.assertProvider(order);
    const capture = verifyPayment(provider, order, this.paypal.config.merchantId);
    const paid = await this.store.transaction(async (db) => {
      await db.query("SELECT id FROM commerce_carts WHERE account_id=? FOR UPDATE", [order.account_id]);
      const current = await this.read(db, order.id, null, true);
      if (current.capture_id) {
        if (current.capture_id !== capture.id) throw new CommerceError(502, "Unexpected additional capture; reconciliation is required.");
        return current;
      }
      if (["cancelled", "expired", "failed"].includes(current.status)) throw new CommerceError(409, "Payment arrived after release. Operator reconciliation is required.");
      await this.settle(db, current);
      await db.query("UPDATE commerce_orders SET status='paid',capture_id=?,approval_url=NULL WHERE id=?", [capture.id, order.id]);
      return this.read(db, order.id);
    });
    await this.generateSettledEventQr(paid);
    return paid;
  }

  async capture(id, owner, memberClaim = true) {
    let order = await this.get(id, owner);
    if (order.capture_id || order.status === "completed") return order;
    if (["cancelled", "expired", "failed"].includes(order.status)) throw new CommerceError(409, "This checkout is no longer payable.");
    this.assertProvider(order);
    if (order.status === "creating_payment") order = await this.createPayment(order);
    if (!order.paypal_order_id) throw new CommerceError(409, "Payment creation needs reconciliation.");
    const provider = await this.paypal.get(order.paypal_order_id);
    verifyOrder(provider, order, this.paypal.config.merchantId);
    const captures = provider.purchase_units?.flatMap((unit) => unit.payments?.captures || []) || [];
    if (provider.status === "COMPLETED" && captures[0]?.status === "COMPLETED") return this.applyPayment(order, provider);
    if (captures.length && captures.every((capture) => ["DENIED", "DECLINED"].includes(capture.status))) return this.cancel(id, owner);
    if (captures.length) {
      await this.store.transaction((db) => db.query("UPDATE commerce_orders SET status='payment_pending' WHERE id=? AND capture_id IS NULL AND status NOT IN ('cancelled','expired','failed')", [id]));
      return this.get(id, owner);
    }
    if (provider.status !== "APPROVED") return order;
    const begin = await this.store.transaction(async (db) => {
      const account = await this.store.buyer(db, order.account_id, memberClaim);
      await db.query("SELECT id FROM commerce_carts WHERE account_id=? FOR UPDATE", [order.account_id]);
      const current = await this.read(db, id, owner, true);
      if (current.capture_id) return false;
      if (current.status === "collection_pending" && Date.now() - utcDate(current.created_at).getTime() < creationWindow) return true;
      if (current.status !== "awaiting_approval") return false;
      if (utcDate(current.expires_at).getTime() <= Date.now()) throw new CommerceError(409, "Checkout expired. Cancel it and review a new quote.");
      await lockProducts(db, current.items);
      const [cartRecipients] = await db.query(`SELECT c.id,c.member_id,c.item_version FROM (${eventCartRows}) c WHERE c.account_id=?
        UNION ALL SELECT c.id,m.id,c.item_version FROM membership_cart_items c
        LEFT JOIN members m ON m.registration_cart_item_id=c.id WHERE c.account_id=?`, [current.account_id, current.account_id]);
      if (cartRecipients.some((line) => line.item_version == null)) {
        throw new CommerceError(409, "Event cart item details are missing. Reconciliation is required.");
      }
      const recipients = new Map(cartRecipients.map((line) => [line.id, line.member_id]));
      for (const item of current.items) {
        const identity = productReference(item);
        const recipient = recipients.get(item.cart_item_id);
        if (identity.kind !== "non-member" && recipient == null) {
          throw new CommerceError(409, "The original cart recipient is unavailable. Cancel this checkout and review your cart.");
        }
        if (identity.kind === "membership") {
          await requireMembership(db, account, { member_id: recipient, membership_price_id: item.membership_price_id });
          continue;
        }
        if (identity.kind === "member" && !account.canPurchaseMemberProducts) throw new CommerceError(403, "Member access is required.");
        try {
          const product = await requireProduct(db, identity);
          if (product.event_id !== item.event_id) throw new CommerceError(409, "Product event changed.");
          if (identity.kind === "member") await requireRecipient(db, account, recipient, product.target);
        } catch (error) {
          if ([403,404,409].includes(error.status)) throw new CommerceError(409, "Event or member eligibility changed. Cancel this checkout and review your cart.");
          throw error;
        }
      }
      await db.query("UPDATE commerce_orders SET status='collection_pending' WHERE id=?", [id]);
      return true;
    });
    // Recovery retries only the same persisted provider request key inside the conservative window.
    if (!begin) return this.get(id, owner);
    const result = await this.paypal.capture(order);
    const completed = result.purchase_units?.[0]?.payments?.captures?.[0];
    if (result.status === "COMPLETED" && completed?.status === "COMPLETED") return this.applyPayment(order, result);
    await this.store.transaction((db) => db.query("UPDATE commerce_orders SET status='payment_pending' WHERE id=? AND status='collection_pending'", [id]));
    return this.get(id, owner);
  }

  async cancel(id, owner, expired = false) {
    let order = await this.get(id, owner);
    if (finalStates.includes(order.status)) return order;
    this.assertProvider(order);
    if (order.status === "creating_payment") order = await this.createPayment(order);
    if (!order.paypal_order_id) throw new CommerceError(409, "Payment creation is uncertain; reservations cannot be released.");
    const provider = await this.paypal.get(order.paypal_order_id);
    verifyOrder(provider, order, this.paypal.config.merchantId);
    const captures = provider.purchase_units?.flatMap((unit) => unit.payments?.captures || []) || [];
    if (captures[0]?.status === "COMPLETED") return this.applyPayment(order, provider);
    const denied = captures.length > 0 && captures.every((capture) => ["DENIED", "DECLINED"].includes(capture.status));
    if (!denied && (captures.length || !["CREATED", "SAVED", "APPROVED", "PAYER_ACTION_REQUIRED", "VOIDED"].includes(provider.status))) {
      throw new CommerceError(409, "Payment is pending or uncertain; reservations have been retained.");
    }
    return this.store.transaction(async (db) => {
      await db.query("SELECT id FROM commerce_carts WHERE account_id=? FOR UPDATE", [order.account_id]);
      const current = await this.read(db, id, owner, true);
      if (finalStates.includes(current.status)) return current;
      if (!denied && !["creating_payment", "awaiting_approval"].includes(current.status)) throw new CommerceError(409, "Capture may be in progress; cancellation cannot release stock.");
      await db.query("UPDATE commerce_reservations SET state='released' WHERE order_id=? AND state='active'", [id]);
      await db.query("UPDATE commerce_coupon_redemptions SET state='released' WHERE order_id=? AND state='reserved'", [id]);
      await db.query("UPDATE commerce_orders SET status=?,approval_url=NULL WHERE id=?", [denied ? "failed" : expired ? "expired" : "cancelled", id]);
      await db.query("UPDATE commerce_carts SET version=version+1 WHERE account_id=?", [current.account_id]);
      return this.read(db, id, owner);
    });
  }

  async webhook(event, headers) {
    if (this.paypal.config.simulatedPayments) throw new CommerceError(403, "PayPal webhooks are disabled in development mode.");
    if (!event || typeof event.id !== "string" || event.id.length > 128 || typeof event.event_type !== "string" ||
        event.event_type.length > 100) throw new CommerceError(400, "Invalid payment event.");
    await this.paypal.verifyWebhook(event, headers);
    const [[record]] = await this.store.transaction((db) => db.query("SELECT processed FROM commerce_payment_events WHERE id=?", [event.id]));
    if (record?.processed) return { duplicate: true };
    let providerId = event.event_type.startsWith("CHECKOUT.ORDER.") ? event.resource?.id :
      event.resource?.supplementary_data?.related_ids?.order_id;
    let captureId = event.resource?.supplementary_data?.related_ids?.capture_id;
    if (!captureId && event.event_type.startsWith("PAYMENT.CAPTURE.") && event.event_type !== "PAYMENT.CAPTURE.REFUNDED") captureId = event.resource?.id;
    if (!captureId && event.event_type === "PAYMENT.CAPTURE.REFUNDED") {
      const up = event.resource?.links?.find((link) => link.rel === "up")?.href;
      if (up) {
        const url = new URL(up);
        if (url.origin === this.paypal.config.host) captureId = /^\/v2\/payments\/captures\/([A-Za-z0-9-]{1,64})$/.exec(url.pathname)?.[1];
      }
    }
    if (!providerId && captureId) {
      const capture = await this.paypal.getCapture(captureId);
      providerId = capture.supplementary_data?.related_ids?.order_id;
    }
    for (const value of [providerId, captureId]) {
      if (value != null && (typeof value !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(value))) throw new CommerceError(400, "Invalid payment event reference.");
    }
    let order;
    if (providerId) {
      const [[found]] = await this.store.transaction((db) => db.query("SELECT id FROM commerce_orders WHERE paypal_order_id=?", [providerId]));
      if (found) order = await this.get(found.id);
      else {
        const provider = await this.paypal.get(providerId);
        const reference = provider.purchase_units?.[0]?.reference_id;
        const [[local]] = await this.store.transaction((db) => db.query("SELECT id FROM commerce_orders WHERE id=?", [reference || ""]));
        if (local) {
          order = await this.get(local.id);
          this.assertProvider(order);
          verifyOrder(provider, { ...order, paypal_order_id: providerId }, this.paypal.config.merchantId);
          if (order.paypal_order_id && order.paypal_order_id !== providerId) throw new CommerceError(502, "Conflicting payment order correlation.");
          await this.store.transaction((db) => db.query(`UPDATE commerce_orders SET paypal_order_id=?,status='awaiting_approval'
            WHERE id=? AND paypal_order_id IS NULL AND status='creating_payment'`, [providerId, order.id]));
          order = await this.get(local.id);
        }
      }
    }
    if (!order && captureId) {
      const [[found]] = await this.store.transaction((db) => db.query("SELECT id FROM commerce_orders WHERE capture_id=?", [captureId]));
      if (found) order = await this.get(found.id);
    }
    if (order) this.assertProvider(order);
    await this.store.transaction((db) => db.query("INSERT IGNORE INTO commerce_payment_events(id,order_id,event_type) VALUES(?,?,?)",
      [event.id, order?.id ?? null, event.event_type]));
    if (order && event.event_type === "PAYMENT.CAPTURE.COMPLETED") {
      const provider = await this.paypal.get(order.paypal_order_id);
      const unit = verifyOrder(provider, order, this.paypal.config.merchantId);
      const currentCapture = unit.payments?.captures?.[0];
      if (unit.payments?.captures?.length !== 1 || currentCapture?.id !== event.resource.id) {
        throw new CommerceError(502, "Verified completion does not match the provider's capture.");
      }
      // A verified completion remains historical proof after a later provider refund.
      const proof = { ...provider, status: "COMPLETED", purchase_units: [{ ...unit, payments: { captures: [event.resource] } }] };
      await this.applyPayment(order, proof);
      if (["REFUNDED", "PARTIALLY_REFUNDED"].includes(currentCapture.status)) {
        await this.store.transaction((db) => db.query("UPDATE commerce_orders SET status='refunded' WHERE id=? AND status='paid'", [order.id]));
      }
    } else if (order && ["CHECKOUT.ORDER.APPROVED", "PAYMENT.CAPTURE.PENDING", "PAYMENT.CAPTURE.DENIED"].includes(event.event_type) &&
        !(event.event_type === "CHECKOUT.ORDER.APPROVED" && finalStates.includes(order.status))) {
      await this.capture(order.id);
    } else if (order?.capture_id && ["PAYMENT.CAPTURE.REFUNDED", "PAYMENT.CAPTURE.REVERSED"].includes(event.event_type)) {
      if (captureId !== order.capture_id) throw new CommerceError(502, "Payment adjustment does not match the original capture.");
      await this.store.transaction((db) => db.query("UPDATE commerce_orders SET status=IF(status='reversed',status,?) WHERE id=? AND capture_id=?",
        [event.event_type.endsWith("REFUNDED") ? "refunded" : "reversed", order.id, order.capture_id]));
    } else if (order && ["PAYMENT.CAPTURE.REFUNDED", "PAYMENT.CAPTURE.REVERSED"].includes(event.event_type)) {
      throw new CommerceError(503, "Original capture must be reconciled before its adjustment.");
    }
    await this.store.transaction((db) => db.query("UPDATE commerce_payment_events SET processed=TRUE WHERE id=?", [event.id]));
    return { processed: true };
  }

  async reconcile(limit = 20, { signal } = {}) {
    integer(limit, "Recovery batch size", 1, 100);
    const [rows] = await this.store.transaction((db) => db.query("SELECT id FROM commerce_orders WHERE status NOT IN (?) ORDER BY updated_at,id LIMIT ?", [finalStates, Number(limit)]));
    const results = [];
    for (const row of rows) {
      if (signal?.aborted) break;
      try {
        let order = await this.get(row.id);
        if (order.status === "creating_payment") order = await this.createPayment(order);
        if (order.status === "awaiting_approval" && utcDate(order.expires_at).getTime() <= Date.now()) order = await this.cancel(order.id, undefined, true);
        else order = await this.capture(order.id);
        results.push({ id: row.id, status: order.status });
      } catch (error) {
        console.error("Payment reconciliation needs attention:", row.id, error.status || error.code || "provider_error");
        results.push({ id: row.id, status: "reconciliation_required" });
      }
      await this.store.transaction((db) => db.query("UPDATE commerce_orders SET updated_at=NOW(6) WHERE id=?", [row.id]));
    }
    return results;
  }
}
