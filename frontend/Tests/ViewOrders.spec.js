import { expect, test } from "@playwright/test";
import { commerceFixture, commerceToken } from "./CommerceFixtures.js";
import { imageBytes } from "./GalleryFixtures.js";

const email = "test+buyer@example.invalid";
const path = `/accountDashboard/${encodeURIComponent(email)}/viewOrders`;
const row = { id: "11111111-1111-4111-8111-111111111111", status: "paid", total: 1025, currency: "USD",
  createdAt: "2020-01-01T10:10:00.123456Z", eventQr: "preparing", eventNames: ["First event"] };
const png = imageBytes(410, 410);

async function fixture(page) {
  const cart = await commerceFixture(page, { access: "buyer" });
  const state = { rows: [row], reads: 0, images: 0, status: 200, broken: false };
  state.signIn = async (account_email, id) => {
    cart.accountId = id;
    await page.context().addCookies([{ name: "loginToken", value: commerceToken({ account_email, id, account_roles: [] }),
      url: "http://127.0.0.1:5174" }]);
  };
  await state.signIn(email, 101);
  await page.route("http://localhost:3000/account/commerce/orders**", async (route) => {
    const url = new URL(route.request().url());
    expect(route.request().method()).toBe("GET");
    expect([...url.searchParams.keys()].every((key) => ["limit", "cursor"].includes(key))).toBeTruthy();
    if (url.pathname.endsWith("/event-qr.png")) {
      state.images++;
      return state.broken ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: "image/png", body: png });
    }
    state.reads++;
    if (state.status !== 200) return route.fulfill({ status: state.status, json: { Status: false, Error: "Order list unavailable." } });
    const older = url.searchParams.get("cursor") === "older";
    return route.fulfill({ json: { Status: true, Result: {
      orders: older ? [{ ...row, id: "older", status: "cancelled", eventQr: "ineligible", eventNames: [] }] : state.rows,
      next: older || !state.rows.length ? null : "older",
    } } });
  });
  return state;
}

test("buyer-only history refreshes pending codes, opens the image by keyboard and pages on mobile", async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/shoppingArea");
  // The shared gallery fixture seeds an administrator on every full navigation.
  await page.evaluate(() => sessionStorage.removeItem("loginSession"));
  await page.getByRole("link", { name: "My orders" }).click();
  const accountHolder = page.getByRole("heading", { name: `Test Buyer (${email})`, exact: true });
  await expect(accountHolder).toBeVisible();
  await expect(accountHolder).toHaveCSS("color", "rgb(255, 69, 0)");
  const background = page.locator("section[class*='page']");
  await expect(background).toHaveCSS("background-image", /\/Images\/Kolkata-Second-Hooghly-Bridge\.jpg/);
  const panel = page.getByRole("region", { name: "Order List", exact: true });
  await expect(panel).toHaveCSS("background-color", "rgba(0, 0, 0, 0.75)");
  await expect(panel).toHaveCSS("border-radius", "8px");
  await expect(panel.getByRole("heading", { name: "Order List", exact: true })).toBeVisible();
  await expect(page.getByText("Preparing QR")).toBeVisible();
  await expect(page.getByText("$10.25 USD")).toBeVisible();
  const refresh = page.getByRole("button", { name: "Refresh orders", exact: true });
  await expect(refresh.locator("i")).toHaveClass("bi bi-arrow-clockwise");
  await expect(refresh).toHaveText("");
  expect(state.images).toBe(0);
  state.rows = [{ ...row, eventQr: "ready", eventNames: ["First event", "Second event"] },
    { ...row, id: "failed", eventQr: "failed", eventNames: ["Third event"] }];
  await page.getByRole("button", { name: "Refresh orders" }).click();
  await expect(page.getByText("QR unavailable")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Events", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Events", exact: true })).toHaveCSS("color", "rgb(255, 69, 0)");
  await expect(page.getByRole("row").first().getByRole("columnheader"))
    .toHaveText(["Order ID", "Order Date", "Events", "Status", "Total", "Event QR"]);
  const orderRow = page.getByRole("row").filter({ hasText: row.id });
  await expect(orderRow.getByRole("cell", { name: "First event, Second event", exact: true })).toBeVisible();
  await expect(orderRow.getByRole("cell", { name: "Paid", exact: true })).toBeVisible();
  const open = page.getByRole("button", { name: `Open event QR for order ${row.id}` });
  await expect(open).toHaveCSS("padding", "0px");
  await expect(open).toHaveCSS("border-width", "0px");
  await expect(open).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(open.locator("img")).toHaveAttribute("loading", "lazy");
  await expect(open.locator("img")).toHaveAttribute("width", "16");
  await expect(open.locator("img")).toHaveAttribute("height", "16");
  await open.focus(); await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: /Event QR/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("img")).toHaveAttribute("src", await open.locator("img").getAttribute("src"));
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await page.getByRole("button", { name: "Older orders" }).click();
  await expect(page.getByText("Not applicable")).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "older" }).getByRole("cell", { name: "—", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Newer orders" }).click();
  await expect(open).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.locator('a[href$="/registerMember"]').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Add Member Details" })).toHaveCount(0);
});

test("administrators cannot view history under a different email and changing accounts clears images", async ({ page }) => {
  const state = await fixture(page);
  await page.goto("/accountDashboard/another@example.invalid/viewOrders");
  await expect(page.getByRole("alert")).toContainText("signed-in account");
  expect(state.reads).toBe(0);
  state.rows = [{ ...row, eventQr: "ready" }];
  await page.goto(path);
  await page.getByRole("link", { name: "View Orders", exact: true }).click();
  await page.getByRole("button", { name: /Open event QR/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await state.signIn("another@example.invalid", 102);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alert")).toContainText("signed-in account");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(row.id)).toHaveCount(0);
});

test("empty history, list errors, failed images and expired sessions are actionable", async ({ page }) => {
  const state = await fixture(page);
  state.rows = [];
  await page.goto(path);
  await expect(page.getByText("No orders yet.")).toBeVisible();
  const refresh = page.getByRole("button", { name: "Refresh orders" });
  state.status = 503; await refresh.click();
  await expect(page.getByRole("alert")).toContainText("Order list unavailable");
  state.status = 200; state.broken = true; state.rows = [{ ...row, eventQr: "ready" }];
  await refresh.click();
  await expect(page.getByText("QR unavailable")).toBeVisible();
  state.status = 401; await refresh.click();
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText(row.id)).toHaveCount(0);
});

test("a purchasing role outside dashboard roles reaches only its own orders and drops stale grants", async ({ page }) => {
  const state = await fixture(page);
  await page.context().clearCookies();
  await page.route("http://localhost:3000/user", async (route) => {
    await state.signIn(email, 101);
    await route.fulfill({ json: { login_status: true, account_email: email, account_roles: ["Volunteer"] } });
  });
  await page.goto("/login");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Enter Password", { exact: true }).fill("Example#42");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page.getByText(row.id)).toBeVisible();
  await page.getByRole("link", { name: "Register Member" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("a changed login cookie cannot put another buyer's response under the old URL", async ({ page }) => {
  const state = await fixture(page);
  await page.goto(path);
  await expect(page.getByText(row.id)).toBeVisible();
  await state.signIn("other@example.invalid", 102);
  state.rows = [{ ...row, id: "other-order", eventQr: "ready" }];
  await page.getByRole("button", { name: "Refresh orders" }).click();
  await expect(page.getByRole("alert")).toContainText("signed-in account");
  await expect(page.getByText("other-order")).toHaveCount(0);
  expect(state.images).toBe(0);
});
