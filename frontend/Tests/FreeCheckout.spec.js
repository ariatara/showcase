import { test, expect } from "@playwright/test";
import { commerceFixture } from "./CommerceFixtures.js";

const orderId = "11111111-1111-4111-8111-111111111111";
const freeLine = { id: 1, product_kind: "non-member", product_id: null, non_member_product_id: 201, member_id: null,
  name: "Free guest admission", event_title: "First event", event_url: "gallery_event", quantity: 2, unit_cents: 0, issue: "" };

async function freeFixture(page, { discount = 0, paymentsEnabled = false, lines = [{ ...freeLine }] } = {}) {
  const state = await commerceFixture(page, { access: lines.some((line) => line.product_kind === "member") ? "member" : "nonmember" });
  state.lines = lines;
  state.paymentsEnabled = paymentsEnabled;
  const requests = [];
  const subtotal = lines.reduce((sum, line) => sum + line.unit_cents * line.quantity, 0);
  const amounts = { subtotal, discount, fee: 0, total: subtotal - discount };
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/account/commerce/checkout") requests.push(request.postDataJSON());
  });
  return { state, requests, amounts };
}

test("an account completes a free order without PayPal and reloads its persisted confirmation", async ({ page }) => {
  const { state, requests } = await freeFixture(page);
  const providerRequests = [];
  page.on("request", (request) => { if (/paypal|\/capture/.test(request.url())) providerRequests.push(request.url()); });
  await page.goto("/shoppingCheckout");
  await expect(page.getByText("Non-Member product", { exact: true })).toBeVisible();
  await expect(page.getByText("For Test Member")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pay with PayPal" })).toHaveCount(0);
  await page.getByRole("button", { name: "Complete free order", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Order confirmed", exact: true })).toBeVisible();
  await expect(page.getByText("No payment required", { exact: true })).toBeVisible();
  await expect(page.getByText(`Order: ${orderId}`, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /PayPal|Cancel checkout/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Order confirmed", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Refresh order status" }).click();
  expect(providerRequests).toEqual([]);
  expect(requests).toHaveLength(1);
  expect(state.lines).toEqual([]);
  await page.getByRole("link", { name: "Back to cart" }).click();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
});

test("a fully discounted mixed quote completes for free without invented recipients or fees", async ({ page }) => {
  const { state } = await freeFixture(page, { discount: 1000, lines: [
    { ...freeLine }, { id: 2, product_kind: "member", product_id: 101, member_id: 101, name: "Member admission",
      event_title: "Second event", event_url: "second", first_name: "Test", last_name: "Member", quantity: 1, unit_cents: 1000, issue: "" },
  ] });
  state.feeFixedCents = 75;
  await page.goto("/shoppingCheckout");
  await page.getByLabel("Coupon code").fill("FREE");
  await expect(page.getByRole("button", { name: "Complete free order", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Review total", exact: true }).click();
  await expect(page.getByText("For Test Member", { exact: true })).toBeVisible();
  await expect(page.getByText("Payment fee", { exact: true }).locator("+ dd")).toHaveText("$0.00");
  await page.getByRole("button", { name: "Complete free order", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Order confirmed", exact: true })).toBeVisible();
  await expect(page.getByText("For Test Member", { exact: true })).toBeVisible();
});

test("positive totals stay gated when payments are unavailable", async ({ page }) => {
  await freeFixture(page, { lines: [{ ...freeLine, unit_cents: 500 }] });
  await page.goto("/shoppingCheckout");
  await expect(page.getByRole("button", { name: "Pay with PayPal", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Complete free order", exact: true })).toHaveCount(0);
  await expect(page.getByText(/PayPal.*not.*enabled|Paid purchasing is not enabled/)).toBeVisible();
});

test("failed free completion preserves cart and retries with the same idempotency key", async ({ page }) => {
  const { state, requests } = await freeFixture(page);
  const attempts = [];
  await page.route("http://localhost:3000/account/commerce/checkout", async (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) return route.fulfill({ status: 503, json: { Status: false, Error: "Completion temporarily unavailable." } });
    await route.fallback();
  });
  await page.goto("/shoppingCheckout");
  await page.getByRole("button", { name: "Complete free order", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Completion temporarily unavailable");
  expect(state.lines).toHaveLength(1);
  await expect(page.getByRole("heading", { name: "Order confirmed", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Complete free order", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Order confirmed", exact: true })).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[0].key).toBe(attempts[1].key);
  expect(requests[0].key).toBe(attempts[0].key);
});

test("a lost completion response replays the existing free order without a second idempotency key", async ({ page }) => {
  const { state, requests, amounts } = await freeFixture(page);
  let attempt = 0;
  await page.route("http://localhost:3000/account/commerce/checkout", async (route) => {
    attempt++;
    if (attempt === 1) {
      state.orders[orderId] = { id: orderId, status: "completed", paymentMethod: "none", amounts,
        items: [{ ...freeLine, cartItemId: freeLine.id, eventTitle: freeLine.event_title }] };
      state.lines = []; state.version++;
      return route.fulfill({ status: 503, json: { Status: false, Error: "Order response unavailable. Retry to check your order." } });
    }
    await route.fulfill({ json: { Status: true, Result: state.orders[orderId] } });
  });
  await page.goto("/shoppingCheckout");
  await page.getByRole("button", { name: "Complete free order", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Order response unavailable");
  await page.getByRole("button", { name: "Complete free order", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Order confirmed", exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0].key).toBe(requests[1].key);
  expect(Object.keys(state.orders)).toEqual([orderId]);
  expect(state.captures).toBe(0);
});

test("a stale free quote needs explicit review before completion can be retried", async ({ page }) => {
  await freeFixture(page);
  await page.route("http://localhost:3000/account/commerce/checkout", (route) => route.fulfill({
    status: 409, json: { Status: false, Error: "Quote changed. Review your total." },
  }));
  await page.goto("/shoppingCheckout");
  await page.getByRole("button", { name: "Complete free order", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Quote changed");
  await expect(page.getByRole("button", { name: "Complete free order", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Review total", exact: true }).click();
  await expect(page.getByRole("button", { name: "Complete free order", exact: true })).toBeEnabled();
});

for (const status of ["processing", "failed"]) test(`a ${status} free order never infers success or captures from return parameters`, async ({ page }) => {
  const { state, amounts } = await freeFixture(page);
  state.orders[orderId] = { id: orderId, status, paymentMethod: "none", amounts, items: [] };
  await page.goto(`/shoppingCheckout?order=${orderId}&action=return`);
  await expect(page.getByRole("heading", { name: "Order status", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: /confirmed/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh order status" }).click();
  expect(state.captures).toBe(0);
  await expect(page.getByRole("button", { name: /PayPal|Cancel checkout/ })).toHaveCount(0);
});
