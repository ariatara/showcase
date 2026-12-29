import { test, expect } from "@playwright/test";
import { commerceFixture, commerceToken } from "./CommerceFixtures.js";

test("two member and three public products update one cart badge, drawer and page", async ({ page }) => {
  await commerceFixture(page);
  const email = "buyer@example.invalid";
  await page.context().addCookies([{ name: "loginToken", value: commerceToken({ account_email: email }),
    url: "http://127.0.0.1:5174" }]);
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  await section.getByLabel("Count for First ticket", { exact: true }).fill("2");
  await section.getByRole("button", { name: "Add to Cart", exact: true }).click();
  await expect(section.getByRole("button", { name: "Open Cart", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Shopping cart" })).toHaveCount(0);
  await section.getByRole("tab", { name: "Non-Member Products", exact: true }).click();
  await section.getByLabel("Count for Guest ticket", { exact: true }).fill("3");
  await section.getByRole("button", { name: "Add to Cart", exact: true }).click();
  const cart = page.getByRole("button", { name: "Shopping cart, 5 items", exact: true });
  await expect(cart).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("loginSession", JSON.stringify({
    expiry: Math.floor(Date.now() / 1000) + 3600, roles: ["Volunteer"],
  })));
  await cart.click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText("First ticket", { exact: true })).toBeVisible();
  await expect(drawer.getByText("Guest ticket", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "Open Cart", exact: true }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`/accountDashboard/${encodeURIComponent(email)}/shoppingArea$`));
  await expect(page.getByRole("heading", { name: `Test Buyer (${email})`, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Register Member" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your shopping cart", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Shopping cart" })).toHaveCount(0);
  await page.reload();
  await expect(cart).toBeVisible();
  await cart.click();
  const cartDrawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await cartDrawer.getByRole("button", { name: "Checkout" }).click();
  await expect(page).toHaveURL(new RegExp(`/accountDashboard/${encodeURIComponent(email)}/shoppingCheckout$`));
  await expect(page.getByRole("heading", { name: `Test Buyer (${email})`, exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Register Member" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Review checkout", exact: true })).toBeVisible();
  await expect(cartDrawer).toHaveCount(0);
});

test("Open Cart is disabled in the drawer when the cart is empty", async ({ page }) => {
  await commerceFixture(page, { access: "nonmember" });
  await page.goto("/events/gallery_event");
  await page.getByRole("button", { name: "Shopping cart, 0 items", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await expect(drawer.getByText("Your cart is empty.")).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Open Cart", exact: true })).toBeDisabled();
});

test("non-member buyers can add public products but guests must sign in", async ({ page, context }) => {
  const state = await commerceFixture(page, { access: "nonmember" });
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  await expect(section.getByRole("tab", { name: "Member Products", exact: true })).toHaveCount(0);
  await section.getByLabel("Count for Guest ticket", { exact: true }).fill("1");
  await section.getByRole("button", { name: "Add to Cart", exact: true }).click();
  await expect(page.getByRole("button", { name: "Shopping cart, 1 item", exact: true })).toBeVisible();
  state.access = "guest";
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: /^Shopping cart,/ })).toHaveCount(0);
  await expect(section.getByRole("link", { name: "Sign in to add", exact: true })).toBeVisible();
});

test("one in-flight addition cannot be submitted twice and a failed write is not success", async ({ page }) => {
  const state = await commerceFixture(page, { access: "nonmember" });
  let release;
  state.mutationGate = new Promise((resolve) => { release = resolve; });
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  await section.getByLabel("Count for Guest ticket", { exact: true }).fill("1");
  await section.getByRole("button", { name: "Add to Cart", exact: true }).click();
  await expect(section.getByRole("button", { name: "Updating cart...", exact: true })).toBeDisabled();
  await section.getByRole("button", { name: "Updating cart...", exact: true }).evaluate((button) => button.click());
  await expect.poll(() => state.writes.length).toBe(1);
  state.mutationError = "Cart temporarily unavailable."; state.mutationStatus = 503;
  release();
  await expect(section.getByRole("alert")).toContainText("Cart temporarily unavailable");
  await expect(section.getByText("Added to your cart.", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toBeVisible();
  state.mutationError = "";
  await section.getByRole("button", { name: "Add to Cart", exact: true }).click();
  await expect(page.getByRole("button", { name: "Shopping cart, 1 item", exact: true })).toBeVisible();
});

test("an unnamed signed-in buyer still has a cart and loading errors do not display a false zero", async ({ page, context, baseURL }) => {
  const state = await commerceFixture(page, { access: "nonmember" });
  await context.addCookies([{ name: "loginToken", value: commerceToken({ first_name: "" }), url: baseURL }]);
  state.contextError = "Cart loading unavailable.";
  await page.goto("/events/gallery_event");
  const button = page.getByRole("button", { name: "Shopping cart unavailable", exact: true });
  await expect(button).toBeVisible();
  await button.click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await expect(drawer.getByRole("alert")).toContainText("Cart loading unavailable");
  await expect(drawer.getByText("Your cart is empty.")).toHaveCount(0);
  state.contextError = "";
  await drawer.getByRole("button", { name: /Reload cart|Retry/ }).click();
  await expect(page.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toBeVisible();
});

test("late context from an old account cannot restore its cart count", async ({ page, context, baseURL }) => {
  await commerceFixture(page);
  let release, started, finished;
  const gate = new Promise((resolve) => { release = resolve; });
  const pending = new Promise((resolve) => { started = resolve; });
  const completed = new Promise((resolve) => { finished = resolve; });
  let reads = 0;
  await page.route("http://localhost:3000/account/commerce/context", async (route) => {
    const first = ++reads === 1;
    if (first) { started(); await gate; }
    await route.fulfill({ json: { Status: true, Result: { accountId: first ? 101 : 202, members: [],
      canPurchaseMemberProducts: false, csrf: "test-csrf", paymentsEnabled: false,
      cart: { version: first ? 50 : 0, lines: first ? [{ id: 1, quantity: 9 }] : [], subtotal_cents: 0 } } } });
    if (first) finished();
  });
  await page.goto("/events/gallery_event");
  await pending;
  await context.addCookies([{ name: "loginToken", value: commerceToken({ first_name: "Next" }), url: baseURL }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toBeVisible();
  release();
  await completed;
  await expect(page.getByRole("button", { name: "Shopping cart, 9 items", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Signed in as Next", { exact: true })).toBeVisible();
});

test("cross-tab invalidation reloads the server count and large badges do not crowd account controls", async ({ page, context, baseURL }) => {
  const state = await commerceFixture(page, { access: "nonmember" });
  await page.setViewportSize({ width: 390, height: 950 });
  await page.goto("/events/gallery_event");
  await expect(page.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toBeVisible();
  state.lines = Array.from({ length: 50 }, (_, id) => ({ id: id + 1, quantity: 99, unit_cents: 0 }));
  state.version++;
  const other = await context.newPage();
  await other.route(`${baseURL}/cart-sync-test`, (route) => route.fulfill({ contentType: "text/html", body: "<title>Cart synchronization test</title>" }));
  await other.goto(`${baseURL}/cart-sync-test`);
  await other.evaluate(() => { const channel = new BroadcastChannel("showcase-cart"); channel.postMessage("changed"); channel.close(); });
  await expect(page.getByRole("button", { name: "Shopping cart, 4950 items", exact: true })).toBeVisible();
  const badge = await page.getByRole("navigation").getByText("4950", { exact: true }).boundingBox();
  const identity = await page.getByLabel("Signed in as Test", { exact: true }).boundingBox();
  expect(badge.x + badge.width).toBeLessThanOrEqual(identity.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await other.close();
});

test("session expiry closes the drawer and clears visible quantities without deleting the saved cart", async ({ page, context, baseURL }) => {
  const now = Date.now();
  await page.clock.install({ time: new Date(now) });
  const state = await commerceFixture(page, { access: "nonmember" });
  await context.addCookies([{ name: "loginToken", value: commerceToken({ exp: Math.floor(now / 1000) + 60 }), url: baseURL }]);
  await page.goto("/events/gallery_event");
  await page.getByLabel("Count for Guest ticket", { exact: true }).fill("1");
  await page.getByRole("region", { name: "Event Products", exact: true }).getByRole("button", { name: "Add to Cart", exact: true }).click();
  await page.getByRole("button", { name: "Shopping cart, 1 item", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true })).toBeVisible();
  await page.clock.fastForward(61000);
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Shopping cart/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sign in to add", exact: true })).toBeVisible();
  expect(state.lines).toHaveLength(1);
});

test("a verified login in another tab replaces the previous account's cart and identity", async ({ page, context, baseURL }) => {
  const first = await commerceFixture(page, { access: "nonmember" });
  await page.goto("/events/gallery_event");
  await page.getByLabel("Count for Guest ticket", { exact: true }).fill("1");
  await page.getByRole("region", { name: "Event Products", exact: true }).getByRole("button", { name: "Add to Cart", exact: true }).click();
  await expect(page.getByRole("button", { name: "Shopping cart, 1 item", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Shopping cart, 1 item", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true }).getByText("Non-member product for Test Buyer", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  const other = await context.newPage();
  const second = await commerceFixture(other, { access: "nonmember" });
  second.lines = first.lines; second.version = first.version;
  await other.goto("/events/gallery_event");
  await expect(other.getByRole("button", { name: "Shopping cart, 1 item", exact: true })).toBeVisible();
  await page.getByLabel("Count for Guest ticket", { exact: true }).fill("3");
  first.accountId = second.accountId = 202;
  first.buyerName = second.buyerName = "Next Buyer";
  first.lines = second.lines = []; first.version = second.version = 0;
  await context.addCookies([{ name: "loginToken", value: commerceToken({ first_name: "Next" }), url: baseURL }]);
  await other.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(other.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toBeVisible();
  await expect(page.getByLabel("Signed in as Next", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Count for Guest ticket", { exact: true })).toHaveValue("0");
  await page.getByLabel("Count for Guest ticket", { exact: true }).fill("1");
  await page.getByRole("region", { name: "Event Products", exact: true }).getByRole("button", { name: "Add to Cart", exact: true }).click();
  await page.getByRole("button", { name: "Shopping cart, 1 item", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await expect(drawer.getByText("Non-member product for Next Buyer", { exact: true })).toBeVisible();
  await expect(drawer.getByText("Non-member product for Test Buyer", { exact: true })).toHaveCount(0);
  await other.close();
});

test("malformed server eligibility cannot become a successful empty cart", async ({ page }) => {
  await commerceFixture(page, { access: "nonmember" });
  await page.route("http://localhost:3000/account/commerce/context", (route) => route.fulfill({ json: { Status: true, Result: {
    accountId: 101, members: [], canPurchaseMemberProducts: "Member", csrf: "test-csrf", paymentsEnabled: false,
    cart: { version: 0, lines: [], subtotal_cents: 0 },
  } } }));
  await page.goto("/events/gallery_event");
  await expect(page.getByRole("button", { name: "Shopping cart unavailable", exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Invalid shopping session response");
  await expect(page.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toHaveCount(0);
});
