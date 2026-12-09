import { CommerceError, integer } from "./CommerceMoney.js";

export function productMapping(kind = "member", id) {
  if (!["member", "non-member"].includes(kind)) throw new CommerceError(400, "Invalid product kind.");
  id = integer(id, "Product ID");
  return { kind, id, key: `${kind}:${id}`, table: kind === "member" ? "member_products" : "non_member_products",
    column: kind === "member" ? "product_id" : "non_member_product_id" };
}

// Requests without productKind retain the original member-only contract.
export function productIdentity(kind, id, memberId) {
  const identity = productMapping(kind, id);
  if (identity.kind === "member") memberId = integer(memberId, "Member ID");
  else if (memberId != null) throw new CommerceError(400, "Non-member products cannot have a member recipient.");
  return { ...identity, memberId: memberId ?? null };
}

export function productReference(line) {
  const member = line.product_id != null, nonMember = line.non_member_product_id != null, membership = line.membership_price_id != null;
  if (Number(member) + Number(nonMember) + Number(membership) !== 1) throw new CommerceError(400, "Exactly one product reference is required.");
  if (membership) {
    const id = integer(line.membership_price_id, "Membership price ID");
    return { kind: "membership", id, key: `membership:${id}`, table: "membership_prices", column: "membership_price_id" };
  }
  return productMapping(member ? "member" : "non-member", member ? line.product_id : line.non_member_product_id);
}

export function eligibleMember(account, member, target) {
  return Boolean(account.canPurchaseMemberProducts && member?.membership_status === "active" && member.account_email === account.account_email &&
    (target == null || member.membership_category === target));
}

export async function requireRecipient(db, account, memberId, target) {
  if (!account.canPurchaseMemberProducts) throw new CommerceError(403, "Member access is required.");
  const [[member]] = await db.query("SELECT id,account_email,membership_category,membership_status FROM members WHERE id=? FOR SHARE", [memberId]);
  if (!eligibleMember(account, member, target)) throw new CommerceError(403, "Select an eligible registered member from your account.");
  return member;
}

export async function lockProducts(db, lines) {
  const products = [...new Map(lines.map((line) => {
    const product = productReference(line);
    return [product.key, product];
  })).values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id - b.id);
  for (const product of products) {
    await db.query(`SELECT id FROM ${product.table} WHERE id=? FOR UPDATE`, [product.id]);
  }
}

export async function requireProduct(db, identity) {
  if (identity.kind === "membership") throw new CommerceError(400, "Membership fees are not event products.");
  const [[product]] = await db.query(`SELECT p.*,e.id AS event_id FROM ${identity.table} p JOIN events e ON e.url=p.event_url
    WHERE p.id=? AND p.active=TRUE AND p.is_draft=FALSE AND e.published=TRUE FOR SHARE`, [identity.id]);
  if (!product) throw new CommerceError(404, "Product is unavailable.");
  return product;
}
