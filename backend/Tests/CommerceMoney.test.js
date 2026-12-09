import test from "node:test";
import assert from "node:assert/strict";
import { cents, dollars, totals, integer, couponCode } from "../Utilities/CommerceMoney.js";

test("membership fees cannot be discounted while fees use the remaining combined balance", () => {
  const membership = { product_kind: "membership", unit_cents: 10000, quantity: 1 };
  const event = { product_kind: "non-member", unit_cents: 2000, quantity: 1 };
  for (const coupon of [{ kind: "percent", amount: 10000 }, { kind: "fixed", amount: 50000 }]) {
    assert.deepEqual(totals([membership, event], coupon, { fee_enabled: true, fee_basis_points: 290, fee_fixed_cents: 30 }),
      { subtotal: 12000, discount: 2000, fee: 320, total: 10320 });
    assert.throws(() => totals([membership], coupon, {}), /not apply to membership/i);
  }
  assert.deepEqual(totals([membership], null, {}), { subtotal: 10000, discount: 0, fee: 0, total: 10000 });
});

test("USD conversion is exact and rejects fractions, exponents, negative and unbounded values", () => {
  assert.equal(cents("10.01"), 1001);
  assert.equal(cents("0.1"), 10);
  assert.equal(cents("0.00"), 0);
  assert.equal(cents(0), 0);
  assert.equal(dollars(1001), "10.01");
  for (const value of ["1.001", "1e2", "-1", "", null, true, "10000000000"]) assert.throws(() => cents(value));
  for (const value of [null, true, 1.5, "1e2", 0, 100]) assert.throws(() => integer(value, "Quantity", 1, 99));
});
test("free product lines keep paid totals exact and waive all fees at zero balance", () => {
  assert.deepEqual(totals([{ unit_cents: 0, quantity: 2 }, { unit_cents: 1025, quantity: 1 }], null, {}),
    { subtotal: 1025, discount: 0, fee: 0, total: 1025 });
  assert.throws(() => totals([{ unit_cents: -1, quantity: 1 }], null, {}), /Price/);
  for (const settings of [{}, { fee_enabled: true, fee_basis_points: 290, fee_fixed_cents: 100 }]) {
    assert.deepEqual(totals([{ unit_cents: 0, quantity: 1 }], null, settings),
      { subtotal: 0, discount: 0, fee: 0, total: 0 });
    for (const coupon of [{ kind: "percent", amount: 10000 }, { kind: "fixed", amount: 2000 }]) {
      assert.deepEqual(totals([{ unit_cents: 1000, quantity: 1 }], coupon, settings),
        { subtotal: 1000, discount: 1000, fee: 0, total: 0 });
    }
  }
});
test("discounts precede the disclosed fee and rounding occurs once at order level", () => {
  assert.deepEqual(totals([{ unit_cents: 1001, quantity: 2 }], { kind: "percent", amount: 1000 },
    { fee_enabled: true, fee_basis_points: 290, fee_fixed_cents: 30 }),
  { subtotal: 2002, discount: 200, fee: 82, total: 1884 });
  assert.equal(totals([{ unit_cents: 101, quantity: 1 }], { kind: "percent", amount: 5000 }, {}).total, 50);
  assert.equal(totals([{ unit_cents: 123, quantity: 1 }], { kind: "fixed", amount: 23 }, {}).total, 100);
  assert.equal(totals([{ unit_cents: 100, quantity: 1 }], { kind: "fixed", amount: 1000 }, {}).total, 0);
  assert.equal(couponCode(" spring_25 "), "SPRING_25");
  assert.throws(() => couponCode("SPRING\u200b"), /coupon/i);
});

test("positive mixed balances retain fees and invalid or unsafe amounts never quote", () => {
  assert.deepEqual(totals([{ unit_cents: 0, quantity: 2 }, { unit_cents: 1001, quantity: 1 }], null,
    { fee_enabled: true, fee_basis_points: 290, fee_fixed_cents: 30 }),
  { subtotal: 1001, discount: 0, fee: 59, total: 1060 });
  assert.throws(() => totals([{ unit_cents: Number.MAX_SAFE_INTEGER, quantity: 2 }], null, {}));
  for (const coupon of [{ kind: "unknown", amount: 10 }, { kind: "fixed", amount: -1 }]) {
    assert.throws(() => totals([{ unit_cents: 100, quantity: 1 }], coupon, {}));
  }
  for (const patch of [{ fee_basis_points: -1 }, { fee_fixed_cents: -1 }, { fee_fixed_cents: "invalid" }]) {
    assert.throws(() => totals([{ unit_cents: 0, quantity: 1 }], null,
      { fee_enabled: true, fee_basis_points: 290, fee_fixed_cents: 30, ...patch }));
  }
});
