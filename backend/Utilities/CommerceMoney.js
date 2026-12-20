export class CommerceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function integer(value, label, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (!["number", "string"].includes(typeof value) || !/^\d+$/.test(String(value)) ||
      !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) {
    throw new CommerceError(400, `${label} must be an integer from ${min} to ${max}.`);
  }
  return Number(value);
}

export function isCurrencyPrice(value) {
  return ["string", "number"].includes(typeof value) && /^\d{1,10}(\.\d{1,2})?$/.test(String(value));
}

export function cents(value) {
  if (!isCurrencyPrice(value)) {
    throw new CommerceError(400, "Price must be a nonnegative USD amount with at most two decimal places.");
  }
  const [whole, fraction = ""] = String(value).split(".");
  return integer(Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"))), "Price cents", 0);
}

export function dollars(value) {
  const amount = BigInt(integer(value, "Amount", 0));
  return `${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;
}

export function couponCode(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(value.trim())) {
    throw new CommerceError(400, "Coupon must contain 1-32 ASCII letters, digits, hyphens or underscores.");
  }
  return value.trim().toUpperCase();
}

export function totals(lines, coupon, settings) {
  let subtotal = 0n, discountable = 0n;
  for (const line of lines) {
    const amount = BigInt(integer(line.unit_cents, "Price", 0)) * BigInt(integer(line.quantity, "Quantity", 1, 99));
    subtotal += amount;
    if (line.product_kind !== "membership") discountable += amount;
  }
  const rounded = (amount, points) => (amount * BigInt(integer(points, "Percentage", 0, 10000)) + 5000n) / 10000n;
  if (coupon && !["percent", "fixed"].includes(coupon.kind)) throw new CommerceError(400, "Invalid coupon type.");
  if (coupon && lines.some((line) => line.product_kind === "membership") && discountable === 0n) {
    throw new CommerceError(400, "Coupons do not apply to membership fees. Remove the coupon to continue.");
  }
  let discount = coupon ? (coupon.kind === "percent" ? rounded(discountable, coupon.amount) : BigInt(integer(coupon.amount, "Discount"))) : 0n;
  discount = discount > discountable ? discountable : discount;
  const feePoints = settings.fee_enabled ? integer(settings.fee_basis_points, "Fee percentage", 0, 10000) : 0;
  const fixedFee = settings.fee_enabled ? integer(settings.fee_fixed_cents, "Fixed fee", 0, 100000000) : 0;
  const fee = subtotal > discount ? rounded(subtotal - discount, feePoints) + BigInt(fixedFee) : 0n;
  const total = subtotal - discount + fee;
  return Object.fromEntries(Object.entries({ subtotal, discount, fee, total }).map(([key, value]) =>
    [key, integer(Number(value), "Order amount", 0)]));
}
