import { cents, CommerceError, integer } from "./CommerceMoney.js";

export async function membershipPrice(db, category) {
  if (typeof category !== "string" || !category.trim() || category.length > 64) throw new CommerceError(400, "Select a membership category.");
  const [[price]] = await db.query("SELECT id,category,price FROM membership_prices WHERE category=? FOR SHARE", [category]);
  if (!price || !Number.isSafeInteger(price.price) || price.price < 0) {
    throw new CommerceError(409, "Membership pricing is unavailable for this category. Contact an administrator.");
  }
  return { ...price, unit_cents: cents(price.price) };
}

export async function requireMembership(db, account, line) {
  integer(line.member_id, "Member ID");
  const [[member]] = await db.query("SELECT * FROM members WHERE id=? FOR SHARE", [line.member_id]);
  if (!member || member.account_email !== account.account_email || member.membership_status !== "inactive") {
    throw new CommerceError(409, "This membership is no longer available for this account.");
  }
  const price = await membershipPrice(db, member.membership_category);
  if (price.id !== line.membership_price_id) throw new CommerceError(409, "Membership category changed. Remove this registration and register again.");
  return { member, price };
}

// Caller holds the account cart lock; checkout also locks that cart before its orders.
export async function removeUnpaidMembership(db, account, line) {
  integer(line.id, "Cart item ID"); integer(line.member_id, "Member ID");
  const [[cart]] = await db.query("SELECT id FROM commerce_carts WHERE id=? AND account_id=? FOR UPDATE", [line.cart_id, account.id]);
  if (!cart) throw new CommerceError(404, "Cart item not found.");
  const [[blocked]] = await db.query(`SELECT o.id FROM commerce_orders o JOIN commerce_order_items i ON i.order_id=o.id
    WHERE i.member_id=? AND i.membership_price_id IS NOT NULL AND o.status NOT IN ('cancelled','expired','failed')
    ORDER BY o.id LIMIT 1 FOR UPDATE`, [line.member_id]);
  if (blocked) throw new CommerceError(409, "This membership has a pending or completed payment and cannot be removed.");
  const [[member]] = await db.query("SELECT account_email,membership_status FROM members WHERE id=? FOR UPDATE", [line.member_id]);
  if (!member || member.account_email !== account.account_email) throw new CommerceError(404, "Member not found.");
  if (member.membership_status !== "inactive") throw new CommerceError(409, "Active memberships cannot be removed as unpaid registrations.");
  const [removed] = await db.query(`DELETE FROM commerce_cart_items WHERE id=? AND cart_id=? AND member_id=? AND membership_price_id=?`,
    [line.id, cart.id, line.member_id, line.membership_price_id]);
  if (removed.affectedRows !== 1) throw new CommerceError(409, "Membership cart item changed. Reload your cart.");
  await db.query(`UPDATE commerce_order_items i JOIN commerce_orders o ON o.id=i.order_id SET i.member_id=NULL
    WHERE i.member_id=? AND i.membership_price_id IS NOT NULL AND o.status IN ('cancelled','expired','failed')`, [line.member_id]);
  await db.query("DELETE FROM members WHERE id=?", [line.member_id]);
}
