import test from "node:test";
import assert from "node:assert/strict";
import { productIdentity, productReference, eligibleMember, resolveProductRole } from "../Utilities/ProductCommerce.js";

test("a product's required role takes precedence over other verified roles, including for custom roles", () => {
  assert.equal(resolveProductRole("Sponsor", ["Member", "Sponsor"]), "Sponsor");
  assert.throws(() => resolveProductRole("Sponsor", ["Member", "Administrator"]), { status: 403 });
});

test("trusted product identity preserves member compatibility and rejects inconsistent recipients", () => {
  const member = productIdentity(undefined, 7, 3), publicProduct = productIdentity("non-member", 7);
  assert.equal(member.key, "member:7"); assert.equal(publicProduct.key, "non-member:7");
  assert.equal(member.column, "product_id"); assert.equal(publicProduct.column, "non_member_product_id");
  for (const args of [["invalid", 1], [null, 1], ["non-member", 1, 2], ["member", 1], ["member", 0, 1]]) {
    assert.throws(() => productIdentity(...args), { status: 400 });
  }
  assert.equal(productReference({ product_id: 7, non_member_product_id: null }).key, member.key);
  assert.equal(productReference({ product_id: null, non_member_product_id: 7 }).key, publicProduct.key);
  assert.throws(() => productReference({ product_id: 7, non_member_product_id: 7 }));
});

test("NULL target allows any owned registered member, but never cross-account or unauthorized buyers", () => {
  const buyer = { account_email: "one", canPurchaseMemberProducts: true };
  const member = { account_email: "one", membership_category: "Adult", membership_status: "active" };
  assert.equal(eligibleMember(buyer, member, null), true);
  assert.equal(eligibleMember(buyer, member, "Adult"), true);
  assert.equal(eligibleMember(buyer, member, "Senior"), false);
  assert.equal(eligibleMember(buyer, { ...member, account_email: "two" }, null), false);
  assert.equal(eligibleMember({ ...buyer, canPurchaseMemberProducts: false }, member, null), false);
  assert.equal(eligibleMember(buyer, null, null), false);
  assert.equal(eligibleMember(buyer, { ...member, membership_status: "inactive" }, null), false);
  assert.equal(eligibleMember(buyer, { ...member, membership_status: undefined }, "Adult"), false);
});

test("membership references stay distinct and cannot be forged through event-product Add", () => {
  assert.equal(productReference({ membership_price_id: 7 }).key, "membership:7");
  assert.throws(() => productReference({ membership_price_id: 7, product_id: 7 }), { status: 400 });
  assert.throws(() => productIdentity("membership", 7, 3), { status: 400 });
});
