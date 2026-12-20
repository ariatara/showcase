import { createHash } from "node:crypto";
import { cents, dollars, integer, isCurrencyPrice, couponCode, totals, CommerceError } from "./CommerceMoney.js";
import { productIdentity, productReference, lockProducts, requireProduct, requireRecipient, eligibleMember, resolveProductRole } from "./ProductCommerce.js";
import { requireMembership, removeUnpaidMembership } from "./MembershipCommerce.js";

export const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Preserve the checkout API's minor units (and quote hash field order) at the SQL boundary.
const settingsFields = "id,fee_enabled,fee_basis_points,CAST(fee_fixed_amount*100 AS SIGNED) AS fee_fixed_cents,version";
const couponFields = `id,code,kind,CAST(IF(kind='fixed',discount_amount*100,discount_amount) AS SIGNED) AS amount,
  active,starts_at,ends_at,max_uses,per_account,version`;
export const utcDate = (value) => value instanceof Date ? value : new Date(String(value).replace(" ", "T") + (/[Zz]|[+-]\d\d:\d\d$/.test(String(value)) ? "" : "Z"));

// JSON null means a public ticket. A missing or malformed recipient must stop checkout.
const selectEventCartRows = (scope) => `SELECT id,cart_id,account_id,product_id,product_role,event_id,product_quantity,product_version,
  IF(JSON_TYPE(recipient)='INTEGER',CAST(recipient AS SIGNED),NULL) AS member_id,
  IF(JSON_TYPE(recipient)='NULL' OR (JSON_TYPE(recipient)='INTEGER' AND recipient BETWEEN 1 AND 2147483647),item_version,NULL) AS item_version
  FROM (SELECT i.*,c.account_id,JSON_EXTRACT(c.event_line_state,CONCAT('$."',i.id,'".member_id')) AS recipient
    FROM event_cart_items i JOIN commerce_carts c ON c.id=i.cart_id ${scope}) line_state`;
export const eventCartRows = selectEventCartRows("");
export const lockEventCartRow = selectEventCartRows("WHERE i.id=? FOR UPDATE");

async function writeEventLineRecipient(db, cartId, lineId, memberId) {
  const [result] = await db.query(`UPDATE commerce_carts SET event_line_state=JSON_SET(event_line_state,?,CAST(? AS JSON)) WHERE id=?`,
    [`$."${lineId}"`, JSON.stringify({ member_id: memberId }), cartId]);
  if (result.affectedRows !== 1) throw new CommerceError(409, "Event cart is unavailable.");
}

export async function updateEventCartQuantity(db, cartId, lineId, quantity, refresh) {
  const [result] = await db.query(`UPDATE event_cart_items SET product_quantity=?,item_version=item_version+1
    ${refresh ? ",product_version=?,event_id=?,product_role=?" : ""} WHERE id=? AND cart_id=? AND item_version<2147483647`,
    [quantity, ...(refresh ? [refresh.productVersion, refresh.eventId, refresh.role] : []), lineId, cartId]);
  if (result.affectedRows !== 1) throw new CommerceError(409, "Event cart item is missing or its revision is out of range. Reconciliation is required.");
}

export async function removeEventLineState(db, cartId, lineId) {
  const [result] = await db.query("UPDATE commerce_carts SET event_line_state=JSON_REMOVE(event_line_state,?) WHERE id=?", [`$."${lineId}"`, cartId]);
  if (result.affectedRows !== 1) throw new CommerceError(409, "Event cart is unavailable.");
}

export async function allocateCartItemId(db) {
  const [result] = await db.query(`UPDATE commerce_settings SET last_cart_item_id=LAST_INSERT_ID(last_cart_item_id+1)
    WHERE id=1 AND last_cart_item_id < 2147483647`);
  if (result.affectedRows !== 1) throw new CommerceError(503, "Cart item IDs are unavailable.");
  return result.insertId;
}

export class CommerceStore {
  constructor(connect) { this.connect = connect; }

  async transaction(work) {
    const db = await this.connect();
    try {
      db.connection.config.timezone = "Z";
      await db.query("SET time_zone = '+00:00'");
      await db.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await db.beginTransaction();
      const result = await work(db);
      await db.commit();
      return result;
    } catch (error) {
      await db.rollback();
      if (["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error.code)) {
        throw new CommerceError(409, "Another request changed this purchase. Refresh and retry.");
      }
      throw error;
    } finally {
      try { await db.end(); }
      catch (error) { console.error("Commerce connection close failed:", error.code || "UNKNOWN"); }
    }
  }

  async account(db, id, role = "Member") {
    integer(id, "Account ID");
    const [[account]] = await db.query(`SELECT a.id,a.account_email FROM accounts a
      JOIN account_roles r ON r.account_email=a.account_email WHERE a.id=? AND r.account_role=? FOR SHARE`, [id, role]);
    if (!account) throw new CommerceError(403, `${role} access is required.`);
    return account;
  }

  async buyer(db, id, memberClaim = true) {
    integer(id, "Account ID");
    const [rows] = await db.query(`SELECT a.id,a.account_email,a.first_name,a.last_name,r.account_role FROM accounts a
      LEFT JOIN account_roles r ON r.account_email=a.account_email WHERE a.id=? FOR SHARE`, [id]);
    const [account] = rows;
    if (!account) throw new CommerceError(401, "Account is unavailable. Sign in again.");
    const currentRoles = rows.map((row) => row.account_role).filter((role) => role != null);
    return { id: account.id, account_email: account.account_email,
      buyerName: [account.first_name, account.last_name].map((part) => part.trim()).filter(Boolean).join(" "),
      currentRoles, canPurchaseMemberProducts: memberClaim === true && currentRoles.includes("Member") };
  }

  async context(id, memberClaim = true) {
    return this.transaction(async (db) => {
      const account = await this.buyer(db, id, memberClaim);
      const [members] = account.canPurchaseMemberProducts ? await db.query(`SELECT id,first_name,last_name,membership_category FROM members
        WHERE account_email=? AND membership_status='active' ORDER BY id LIMIT 201`, [account.account_email]) : [[]];
      if (members.length > 200) throw new CommerceError(409, "This account exceeds the supported member selection limit.");
      const cart = await this.loadCart(db, account);
      const [[pending]] = await db.query(`SELECT id FROM commerce_orders WHERE account_id=?
        AND status NOT IN ('paid','refunded','reversed','cancelled','expired','failed','completed') ORDER BY created_at DESC LIMIT 1`, [id]);
      return { accountId: id, buyerName: account.buyerName, members, canPurchaseMemberProducts: account.canPurchaseMemberProducts,
        cart, cartVersion: cart.version, cartCount: cart.cartCount,
        pendingOrderId: pending?.id ?? null };
    });
  }

  async catalog(id, eventURL, after = 0) {
    integer(after, "Catalog cursor", 0);
    if (typeof eventURL !== "string" || eventURL.length > 64) throw new CommerceError(400, "Invalid event URL.");
    return this.transaction(async (db) => {
      await this.account(db, id);
      const [[event]] = await db.query("SELECT id FROM events WHERE url=? AND published=TRUE", [eventURL]);
      if (!event) throw new CommerceError(404, "Published event not found.");
      const [rows] = await db.query(`SELECT p.id,p.name,p.type,p.image_name,p.target,p.price,p.event_date,p.version,
        p.inventory-COALESCE((SELECT SUM(r.quantity) FROM commerce_reservations r WHERE r.product_id=p.id AND r.state='active'),0) AS available
        FROM member_products p WHERE p.event_url=? AND p.active=TRUE AND p.is_draft=FALSE AND p.id>? ORDER BY p.id LIMIT 21`, [eventURL, after]);
      return { products: rows.slice(0, 20).map(({ price, ...product }) => ({ ...product, available: Number(product.available), unit_cents: cents(price) })),
        next: rows.length > 20 ? rows[19].id : null };
    });
  }

  async nonMemberCatalog(eventURL, after = 0) {
    integer(after, "Catalog cursor", 0);
    if (typeof eventURL !== "string" || eventURL.length > 64) throw new CommerceError(400, "Invalid event URL.");
    return this.transaction(async (db) => {
      const [[event]] = await db.query("SELECT id FROM events WHERE url=? AND published=TRUE", [eventURL]);
      if (!event) throw new CommerceError(404, "Published event not found.");
      const [rows] = await db.query(`SELECT p.id,p.name,p.image_name,p.price,DATE_FORMAT(p.event_date, '%Y-%m-%d') AS event_date,
        p.inventory-COALESCE((SELECT SUM(r.quantity) FROM commerce_reservations r WHERE r.non_member_product_id=p.id AND r.state='active'),0) AS available
        FROM non_member_products p WHERE p.event_url=? AND p.active=TRUE AND p.is_draft=FALSE AND p.id>? ORDER BY p.id LIMIT 21`, [eventURL, after]);
      return { products: rows.slice(0, 20).map(({ price, ...product }) => ({ ...product, available: Number(product.available), unit_cents: cents(price) })),
        next: rows.length > 20 ? rows[19].id : null };
    });
  }

  async loadCart(db, account) {
    await db.query("INSERT INTO commerce_carts(account_id) VALUES(?) ON DUPLICATE KEY UPDATE account_id=account_id", [account.id]);
    const [[cart]] = await db.query("SELECT id,version FROM commerce_carts WHERE account_id=? FOR UPDATE", [account.id]);
    const [items] = await db.query(`SELECT c.*,IF(c.membership_price_id IS NOT NULL,'membership',IF(c.product_id IS NULL,'non-member','member')) AS product_kind,
      COALESCE(p.name,n.name,CONCAT(mp.category,' membership')) AS name,COALESCE(p.type,n.type) AS type,COALESCE(p.image_name,n.image_name) AS image_name,
      p.target,COALESCE(p.price,n.price,mp.price) AS price,COALESCE(p.version,n.version) AS current_version,
      COALESCE(p.inventory,n.inventory) AS inventory,COALESCE(p.active,n.active) AS active,
      COALESCE(p.is_draft,n.is_draft) AS is_draft,COALESCE(p.event_date,n.event_date) AS event_date,
      e.id AS event_id,e.url AS event_url,e.event_title,e.published,
      e.url=COALESCE(p.event_url,n.event_url) AS matching_event,
      m.first_name,m.last_name,m.membership_category,m.account_email,m.membership_status,m.member_email,
      mp.price AS membership_price,
      mp.category=m.membership_category AS matching_membership_category,
      EXISTS(SELECT 1 FROM membership_order_items oi JOIN commerce_orders o ON o.id=oi.order_id
        WHERE oi.cart_item_id=c.id AND o.account_id=? AND
          o.status NOT IN ('cancelled','expired','failed')) AS membership_payment_locked,
      COALESCE((SELECT SUM(oi.product_quantity) FROM event_order_items oi JOIN commerce_reservations r
        ON r.order_id=oi.order_id
        WHERE oi.cart_item_id=c.id AND oi.product_id=COALESCE(c.product_id,c.non_member_product_id)
          AND (r.product_id=c.product_id OR r.non_member_product_id=c.non_member_product_id) AND r.state='active'),0) AS held_for_line,
      COALESCE((SELECT SUM(r.quantity) FROM commerce_reservations r
        WHERE (r.product_id=c.product_id OR r.non_member_product_id=c.non_member_product_id) AND r.state='active'),0) AS reserved
      FROM (
        SELECT id,cart_id,IF(member_id IS NULL,NULL,product_id) AS product_id,IF(member_id IS NULL,product_id,NULL) AS non_member_product_id,
          member_id,NULL AS membership_price_id,product_quantity AS quantity,item_version AS version,product_version,event_id AS cart_event_id,product_role
          FROM (${eventCartRows}) event_lines WHERE cart_id=?
        UNION ALL
        SELECT i.id,i.cart_id,NULL,NULL,m.id,i.membership_price_id,i.product_quantity,i.item_version,NULL,NULL,NULL
          FROM membership_cart_items i LEFT JOIN members m ON m.registration_cart_item_id=i.id WHERE i.cart_id=?
      ) c LEFT JOIN member_products p ON p.id=c.product_id
      LEFT JOIN non_member_products n ON n.id=c.non_member_product_id LEFT JOIN events e ON e.id=c.cart_event_id
      LEFT JOIN membership_prices mp ON mp.id=c.membership_price_id
      LEFT JOIN members m ON m.id=c.member_id ORDER BY product_kind,COALESCE(p.id,n.id,mp.id),c.id LIMIT 51`, [account.id, cart.id, cart.id]);
    if (items.length > 50) throw new CommerceError(409, "This cart exceeds the supported line limit.");
    if (items.some((item) => item.membership_price_id == null && item.version == null)) {
      throw new CommerceError(409, "Event cart item details are missing. Reconciliation is required.");
    }
    if (items.some((item) => item.membership_price_id != null && item.member_id == null)) {
      throw new CommerceError(409, "Membership registration is missing. Reconciliation is required.");
    }
    const quantities = new Map(), credits = new Map();
    for (const item of items) {
      if (item.product_kind === "membership") continue;
      const key = productReference(item).key;
      quantities.set(key, (quantities.get(key) || 0) + item.quantity);
      credits.set(key, (credits.get(key) || 0) + Number(item.held_for_line));
    }
    cart.lines = items.map((row) => {
      const { account_email, price, reserved, inventory, active, is_draft, published, held_for_line, matching_event, cart_event_id, ...item } = row;
      const member = item.product_kind === "member", key = productReference(item).key;
      if (item.product_kind === "membership") {
        const owned = account_email === account.account_email;
        const valid = isCurrencyPrice(item.membership_price);
        return { ...item, first_name: owned ? item.first_name : null, last_name: owned ? item.last_name : null,
          member_email: owned ? item.member_email : null, membership_category: owned ? item.membership_category : null,
          unit_cents: valid ? cents(item.membership_price) : null, available: null, changed: false,
          removable: !item.membership_payment_locked,
          issue: !owned || item.membership_status !== "inactive" || !item.matching_membership_category
            ? "Membership is no longer available for this account." : !valid ? "Membership pricing is unavailable." : "" };
      }
      if (member && !account.canPurchaseMemberProducts) {
        return { id: item.id, cart_id: item.cart_id, product_id: item.product_id, non_member_product_id: null,
          product_kind: "member", member_id: item.member_id, version: item.version, quantity: item.quantity,
          product_version: null, current_version: null, name: null, type: null, image_name: null, target: null,
          event_id: null, event_date: null, event_url: null, event_title: null,
          first_name: null, last_name: null, membership_category: null, unit_cents: null, available: null,
          issue: "Member access is required. Remove this item or restore membership.", changed: false };
      }
      const line = { ...item, unit_cents: price == null ? null : cents(price), available: inventory == null ? null : inventory - Number(reserved),
        issue: !matching_event ? "Product event changed. Add the product again to refresh this cart item." :
          !active || is_draft || !published ? "Product is no longer available." :
          member && !eligibleMember(account, row, item.target) ? "Member is no longer eligible." :
          quantities.get(key) > inventory - Number(reserved) + credits.get(key) ? "Insufficient available inventory." : "",
        changed: item.product_version !== item.current_version };
      if (member && account_email !== account.account_email) {
        line.first_name = null; line.last_name = null; line.membership_category = null; line.member_email = null;
      }
      return line;
    });
    cart.cartCount = cart.lines.reduce((sum, item) => sum + item.quantity, 0);
    cart.subtotal_cents = cart.lines.some((line) => line.unit_cents == null) ? null :
      integer(cart.lines.reduce((sum, line) => sum + line.quantity * line.unit_cents, 0), "Cart subtotal", 0);
    return cart;
  }

  async cart(id, memberClaim = true) {
    return this.transaction(async (db) => this.loadCart(db, await this.buyer(db, id, memberClaim)));
  }

  async changeCart(id, action, input, memberClaim = true, verifiedRoles) {
    integer(input?.version, "Cart version", 0);
    if (!["add", "update", "remove"].includes(action)) throw new CommerceError(400, "Invalid cart action.");
    if (action === "update") integer(input.quantity, "Quantity", 1, 99);
    const additions = action === "add" ? (input.items === undefined ? [input] : input.items) : [];
    if (action === "add" && (!Array.isArray(additions) || !additions.length || additions.length > 50)) {
      throw new CommerceError(400, "Select from 1 to 50 products to add.");
    }
    const identities = additions.map((item) => ({
      ...productIdentity(item?.productKind, item?.productId, item?.memberId),
      quantity: integer(item?.quantity, "Quantity", 1, 99),
    }));
    if (new Set(identities.map((identity) => `${identity.key}:${identity.memberId}`)).size !== identities.length) {
      throw new CommerceError(400, "Each product and recipient can appear only once in a selection.");
    }
    return this.transaction(async (db) => {
      const account = await this.buyer(db, id, memberClaim);
      const claims = Array.isArray(verifiedRoles) ? verifiedRoles : (memberClaim === true ? ["Member"] : []);
      const eligibleRoles = claims.filter((role) => account.currentRoles.includes(role));
      const cart = await this.loadCart(db, account);
      if (cart.version !== Number(input.version)) throw new CommerceError(409, "Cart changed in another tab. Review the current cart.");
      const affectedKeys = new Set();
      if (action === "add") {
        await lockProducts(db, identities.map((identity) => ({ [identity.column]: identity.id })));
        let lineCount = cart.lines.length;
        for (const identity of identities) {
          affectedKeys.add(identity.key);
          if (identity.kind === "member" && !account.canPurchaseMemberProducts) throw new CommerceError(403, "Member access is required.");
          const product = await requireProduct(db, identity);
          if (identity.kind === "member") await requireRecipient(db, account, identity.memberId, product.target);
          const role = resolveProductRole(identity.requiredRole, eligibleRoles);
          const prior = cart.lines.find((line) => productReference(line).key === identity.key && line.member_id === identity.memberId);
          if (!prior && ++lineCount > 50) throw new CommerceError(400, "A cart can contain at most 50 product/member lines.");
          const quantity = integer((prior?.quantity || 0) + identity.quantity, "Combined quantity", 1, 99);
          if (prior) {
            await updateEventCartQuantity(db, cart.id, prior.id, quantity, { productVersion: product.version, eventId: product.event_id, role });
          } else {
            const lineId = await allocateCartItemId(db);
            await writeEventLineRecipient(db, cart.id, lineId, identity.memberId);
            await db.query("INSERT INTO event_cart_items(id,cart_id,product_id,product_role,event_id,product_quantity,product_version) VALUES(?,?,?,?,?,?,?)",
              [lineId, cart.id, product.id, role, product.event_id, quantity, product.version]);
          }
        }
      } else {
        integer(input.itemId, "Cart item ID");
        const item = cart.lines.find((line) => line.id === Number(input.itemId));
        if (!item) throw new CommerceError(404, "Cart item not found.");
        const identity = productReference(item);
        affectedKeys.add(identity.key);
        if (action !== "remove" && identity.kind === "member" && !account.canPurchaseMemberProducts) throw new CommerceError(403, "Member access is required.");
        if (identity.kind === "membership") {
          if (action !== "remove") throw new CommerceError(400, "Membership quantity is fixed at one. Register another person to add a membership.");
          await removeUnpaidMembership(db, account, item);
        } else {
          await db.query(`SELECT id FROM ${identity.table} WHERE id=? FOR UPDATE`, [identity.id]);
          if (action === "remove") {
            await db.query("DELETE FROM event_cart_items WHERE id=? AND cart_id=?", [item.id, cart.id]);
            await removeEventLineState(db, cart.id, item.id);
          } else await updateEventCartQuantity(db, cart.id, item.id, input.quantity);
        }
      }
      await db.query("UPDATE commerce_carts SET version=version+1 WHERE id=?", [cart.id]);
      const updated = await this.loadCart(db, account);
      const invalid = updated.lines.find((line) => affectedKeys.has(productReference(line).key) && line.issue);
      if (action !== "remove" && invalid) throw new CommerceError(409, invalid.issue);
      return updated;
    });
  }

  async priceCart(db, account, code) {
    const cart = await this.loadCart(db, account);
    if (!cart.lines.length) throw new CommerceError(400, "Your cart is empty.");
    if (!account.canPurchaseMemberProducts && cart.lines.some((line) => line.product_kind === "member")) throw new CommerceError(403, "Member access is required.");
    await lockProducts(db, cart.lines);
    const refreshed = await this.loadCart(db, account);
    const invalid = refreshed.lines.find((line) => line.issue);
    if (invalid) throw new CommerceError(409, invalid.issue);
    for (const line of refreshed.lines) {
      if (line.product_kind === "membership") {
        await requireMembership(db, account, line);
        continue;
      }
      const product = await requireProduct(db, productReference(line));
      if (line.product_kind === "member") {
        try { await requireRecipient(db, account, line.member_id, product.target); }
        catch (error) {
          if (error.status === 403) throw new CommerceError(409, "Member is no longer eligible.");
          throw error;
        }
      }
    }
    const [[settings]] = await db.query(`SELECT ${settingsFields} FROM commerce_settings WHERE id=1 FOR SHARE`);
    if (!settings) throw new CommerceError(503, "Commerce settings are not installed.");
    let coupon = null;
    if (code !== "" && code != null) {
      const normalized = couponCode(code);
      const [[found]] = await db.query(`SELECT ${couponFields} FROM commerce_coupons WHERE code=? FOR UPDATE`, [normalized]);
      const now = Date.now();
      if (!found || !found.active || (found.starts_at && utcDate(found.starts_at).getTime() > now) ||
          (found.ends_at && utcDate(found.ends_at).getTime() <= now)) throw new CommerceError(400, "Coupon is invalid or expired.");
      const [[usage]] = await db.query(`SELECT COUNT(*) AS total,COALESCE(SUM(account_id=?),0) AS own FROM commerce_coupon_redemptions
        WHERE coupon_id=? AND state IN ('reserved','consumed')`, [account.id, found.id]);
      if ((found.max_uses != null && usage.total >= found.max_uses) ||
          (found.per_account != null && Number(usage.own) >= found.per_account)) throw new CommerceError(409, "Coupon usage limit reached.");
      coupon = found;
    }
    const amounts = totals(refreshed.lines, coupon, settings);
    const hashInput = { version: cart.version, lines: refreshed.lines.map((line) => [line.product_kind, line.product_id, line.non_member_product_id, line.id, line.version, line.quantity, line.unit_cents,
      line.current_version, line.member_id, line.event_id, line.event_url, line.target,
      line.membership_price_id, line.membership_status, line.membership_category]), settings, coupon };
    return { cart: refreshed, settings, coupon, amounts, hash: hash(hashInput) };
  }

  async quote(id, code = "", memberClaim = true) {
    return this.transaction(async (db) => this.priceCart(db, await this.buyer(db, id, memberClaim), code));
  }

  async settings() {
    return this.transaction(async (db) => {
      const [[settings]] = await db.query(`SELECT ${settingsFields} FROM commerce_settings WHERE id=1`);
      if (!settings) throw new CommerceError(503, "Commerce settings are not installed.");
      return settings;
    });
  }

  async saveSettings(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new CommerceError(400, "Fee settings are required.");
    integer(input.version, "Settings version");
    integer(input.fee_basis_points, "Fee percentage", 0, 10000);
    integer(input.fee_fixed_cents, "Fixed fee", 0, 100000000);
    if (typeof input.fee_enabled !== "boolean" || (input.fee_enabled && !Number(input.fee_basis_points) && !Number(input.fee_fixed_cents))) {
      throw new CommerceError(400, "Enabling the fee requires a configured rate.");
    }
    return this.transaction(async (db) => {
      const [result] = await db.query(`UPDATE commerce_settings SET fee_enabled=?,fee_basis_points=?,fee_fixed_amount=?,version=version+1
        WHERE id=1 AND version=?`, [input.fee_enabled, input.fee_basis_points, dollars(input.fee_fixed_cents), input.version]);
      if (!result.affectedRows) throw new CommerceError(409, "Fee settings changed. Reload before saving.");
      const [[settings]] = await db.query(`SELECT ${settingsFields} FROM commerce_settings WHERE id=1`);
      return settings;
    });
  }

  async coupons(after = 0) {
    integer(after, "Coupon cursor", 0);
    return this.transaction(async (db) => {
      const [rows] = await db.query(`SELECT ${couponFields} FROM commerce_coupons WHERE id>? ORDER BY id LIMIT 51`, [after]);
      return { coupons: rows.slice(0, 50), next: rows.length > 50 ? rows[49].id : null };
    });
  }

  async saveCoupon(input, id) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new CommerceError(400, "Coupon details are required.");
    const code = couponCode(input.code);
    if (!["percent", "fixed"].includes(input.kind) || typeof input.active !== "boolean") throw new CommerceError(400, "Invalid coupon type or active state.");
    integer(input.amount, "Coupon amount", 1, input.kind === "percent" ? 10000 : 100000000);
    for (const key of ["max_uses", "per_account"]) if (input[key] != null) integer(input[key], key, 1, 2147483647);
    const date = (value) => {
      if (value == null || value === "") return null;
      if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) {
        throw new CommerceError(400, "Coupon dates must be UTC timestamps.");
      }
      return new Date(value);
    };
    const starts = date(input.starts_at), ends = date(input.ends_at);
    if (starts && ends && ends <= starts) throw new CommerceError(400, "Coupon expiry must be after its start.");
    const amount = input.kind === "fixed" ? dollars(input.amount) : input.amount;
    const values = [code, input.kind, amount, input.active, starts, ends, input.max_uses ?? null, input.per_account ?? null];
    return this.transaction(async (db) => {
      if (id != null) {
        integer(id, "Coupon ID"); integer(input.version, "Coupon version");
        const [result] = await db.query(`UPDATE commerce_coupons SET code=?,kind=?,discount_amount=?,active=?,starts_at=?,ends_at=?,max_uses=?,
          per_account=?,version=version+1 WHERE id=? AND version=?`, [...values, id, input.version]);
        if (!result.affectedRows) throw new CommerceError(409, "Coupon changed. Reload before saving.");
      } else {
        const [result] = await db.query("INSERT INTO commerce_coupons(code,kind,discount_amount,active,starts_at,ends_at,max_uses,per_account) VALUES(?,?,?,?,?,?,?,?)", values);
        id = result.insertId;
      }
      const [[coupon]] = await db.query(`SELECT ${couponFields} FROM commerce_coupons WHERE id=?`, [id]);
      return coupon;
    });
  }
}
