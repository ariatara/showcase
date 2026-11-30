import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";
import { galleryFixture } from "./GalleryFixtures.js";
import { dismissPopup } from "./PopupAssertions.js";

const token = (name, expiry = Math.floor(Date.now() / 1000) + 3600) =>
  `header.${Buffer.from(JSON.stringify({ first_name: name, exp: expiry })).toString("base64url")}.signature`;

async function headerFixture(page) {
  await galleryFixture(page);
  await page.route("http://localhost:3000/account/commerce/context", (route) => route.fulfill({ json: { Status: true, Result: {
    accountId: 101, members: [], canPurchaseMemberProducts: false, csrf: "test-csrf", paymentsEnabled: false,
    cart: { version: 0, lines: [], subtotal_cents: 0 }, cartCount: 0,
  } } }));
}

for (const width of [390, 1280, 1440]) test(`shopping cart appears before the JWT first name and person icon at ${width}px`, async ({ page, context, baseURL }) => {
  await headerFixture(page);
  await context.addCookies([{ name: "loginToken", value: token("Alex"), url: baseURL }]);
  await page.setViewportSize({ width, height: 950 });
  await page.goto("/login");
  const nav = page.getByRole("navigation");
  const identity = nav.getByLabel("Signed in as Alex", { exact: true });
  await expect(identity).toBeVisible();
  await expect(identity.locator("svg").first()).toBeVisible();
  const logout = nav.getByRole("button", { name: "Logout", exact: true });
  await expect(logout).toBeVisible();
  await expect(logout.locator(".bi-power")).toBeVisible();
  await expect(logout).toHaveCSS("background-color", "rgb(255, 0, 0)");
  const firstName = identity.getByText("Alex", { exact: true });
  expect(await firstName.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  const firstNameBox = await firstName.boundingBox(), logoutBox = await logout.boundingBox();
  expect(logoutBox.x - (firstNameBox.x + firstNameBox.width)).toBeGreaterThanOrEqual(16);
  expect(logoutBox.x + logoutBox.width).toBeLessThanOrEqual(width);
  const cart = nav.getByRole("button", { name: "Shopping cart, 0 items", exact: true });
  await expect(cart).toBeVisible();
  await expect(logout).toBeVisible();
  const nameBox = await identity.boundingBox(), cartBox = await cart.boundingBox();
  expect(nameBox.x - (cartBox.x + cartBox.width)).toBeGreaterThanOrEqual(24);
  expect(nameBox.y + nameBox.height / 2).toBeCloseTo(cartBox.y + cartBox.height / 2, 1);
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (width < 1400) {
    const toggle = nav.getByRole("button", { name: "Toggle navigation", exact: true });
    await toggle.click();
    await expect(nav.getByRole("link", { name: "Charter", exact: true })).toBeVisible();
    await expect(identity).toBeVisible();
    await expect(cart).toBeVisible();
    await toggle.click();
    await expect(nav.getByRole("link", { name: "Charter", exact: true })).toBeHidden();
  }
  await context.addCookies([{ name: "loginToken", value: token("Alexandria".repeat(12)), url: baseURL }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(nav.getByText("Alexandria".repeat(12), { exact: true })).toBeVisible();
  await expect(cart).toBeVisible();
  const longNameBox = await nav.getByLabel(`Signed in as ${"Alexandria".repeat(12)}`, { exact: true }).boundingBox();
  const updatedCartBox = await cart.boundingBox();
  expect(longNameBox.x - (updatedCartBox.x + updatedCartBox.width)).toBeGreaterThanOrEqual(24);
  expect(longNameBox.x + longNameBox.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("header identity changes on sign-in navigation and disappears when the cookie is cleared", async ({ page, context, baseURL }) => {
  await headerFixture(page);
  await page.route("http://localhost:3000/user", async (route) => {
    await context.addCookies([{ name: "loginToken", value: token("Alex"), url: baseURL }]);
    await route.fulfill({ json: { login_status: true, account_roles: ["Member"], login_expiry: Math.floor(Date.now() / 1000) + 3600 } });
  });
  await page.goto("/login?returnTo=%2Fevents%2Fgallery_event");
  const nav = page.getByRole("navigation");
  const cart = nav.getByRole("button", { name: "Shopping cart, 0 items", exact: true });
  await expect(cart).toHaveCount(0);
  await expect(nav.getByLabel("Signed in as Alex", { exact: true })).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Logout", exact: true })).toHaveCount(0);
  await page.getByPlaceholder("Email").fill("member@example.test");
  await page.getByPlaceholder("Enter Password", { exact: true }).fill("Example#42");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await expect(page).toHaveURL(/\/events\/gallery_event$/);
  await expect(nav.getByLabel("Signed in as Alex", { exact: true })).toBeVisible();
  await expect(cart).toBeVisible();
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(nav.getByLabel("Signed in as Alex", { exact: true })).toHaveCount(0);
  await expect(nav.getByRole("button", { name: "Logout", exact: true })).toHaveCount(0);
  await expect(cart).toHaveCount(0);
});

for (const failureStatus of [200, 503]) test(`header logout handles a ${failureStatus} failure and clears the session only after success`, async ({ page, context, baseURL }) => {
  await headerFixture(page);
  await context.addCookies([{ name: "loginToken", value: token("Alex"), url: baseURL }]);
  let attempts = 0, finishLogout;
  const pending = new Promise((resolve) => { finishLogout = resolve; });
  await page.route("http://localhost:3000/account/logout", async (route) => {
    expect(route.request().method()).toBe("GET");
    if (++attempts === 1) return route.fulfill({ status: failureStatus, json: { Status: false, Error: "Logout unavailable. Please retry." } });
    await pending;
    await context.clearCookies();
    await route.fulfill({ json: { Status: true } });
  });
  await page.goto("/login");
  await page.evaluate(() => sessionStorage.setItem("loginSession", "active-session"));
  const nav = page.getByRole("navigation");
  const logout = nav.getByRole("button", { name: "Logout", exact: true });
  await logout.click();
  await dismissPopup(page, "Logout unavailable. Please retry.");
  await expect(logout).toBeEnabled();
  await expect(nav.getByLabel("Signed in as Alex", { exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Shopping cart, 0 items", exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("loginSession"))).toBe("active-session");
  expect((await context.cookies()).some((cookie) => cookie.name === "loginToken")).toBe(true);
  await logout.click();
  await expect(logout).toBeDisabled();
  await expect.poll(() => attempts).toBe(2);
  finishLogout();
  await expect(page).toHaveURL(`${baseURL}/`);
  await expect(logout).toHaveCount(0);
  await expect(nav.getByLabel("Signed in as Alex", { exact: true })).toHaveCount(0);
  await expect(nav.getByRole("button", { name: /^Shopping cart/ })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("loginSession"))).toBeNull();
  expect((await context.cookies()).some((cookie) => cookie.name === "loginToken")).toBe(false);
});

test("header hides expired or malformed tokens without breaking navigation", async ({ page, context, baseURL }) => {
  await headerFixture(page);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.clock.install();
  await context.addCookies([{ name: "loginToken", value: token("Alex", Math.floor(Date.now() / 1000) + 60), url: baseURL }]);
  await page.goto("/login");
  const identity = page.getByLabel("Signed in as Alex", { exact: true });
  await expect(identity).toBeVisible();
  await page.clock.fastForward(61000);
  await expect(identity).toHaveCount(0);
  await expect(page.getByRole("navigation").getByRole("button", { name: "Logout", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation").getByRole("button", { name: /^Shopping cart/ })).toHaveCount(0);
  await context.addCookies([{ name: "loginToken", value: "malformed", url: baseURL }]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(identity).toHaveCount(0);
  await expect(page.getByRole("navigation").getByRole("button", { name: /^Shopping cart/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
