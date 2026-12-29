import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";
import { expectActionIcon } from "./ActionIconAssertions.js";

const email = "alex@gmail.com";
const googleButton = page => page.getByRole("button", { name: "Sign in with Google", exact: true });

async function fixture(page, { enabled = true, blocked = false, rememberAccount = false } = {}) {
  const state = { linked: false, requests: [], collision: false };
  const login = { id: 51, first_name: "Alex", account_email: email, account_roles: ["Non-member"],
    login_status: true, login_expiry: Math.floor(Date.now()/1000) + 3600 };
  await page.route("https://accounts.google.com/gsi/client", route => blocked ? route.abort() : route.fulfill({
    contentType: "application/javascript",
    body: `window.google = { accounts: { id: {
      initialize(options) { this.options = options; },
      renderButton(element, options) {
        if (options.text !== "signin_with" || !this.options.nonce || !this.options.client_id) throw Error("Missing GIS options");
        const button = document.createElement("button");
        button.dataset.theme = options.theme;
        button.dataset.shape = options.shape;
        const personalized = this.remembered && options.size === "large" && !(Number(options.width) < 200);
        button.textContent = personalized ? "Sign in as Alice" : "Sign in with Google";
        button.onclick = () => {
          this.remembered = ${rememberAccount};
          this.options.callback({credential: "mock-" + this.options.nonce});
        };
        element.append(button);
      }
    } } };`,
  }));
  await page.route("http://localhost:3000/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    const headers = { "Access-Control-Allow-Origin": "http://127.0.0.1:5174",
      "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,x-google-csrf",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
    const reply = (json, status = 200) => route.fulfill({ json, headers, status });
    if (req.method() === "OPTIONS") return route.fulfill({ headers, status: 204 });
    const body = req.postDataJSON();
    state.requests.push({ path, body });
    if (path === "/user/google/config") return reply({ enabled });
    if (path === "/user/mainMenu") return reply({ Status: true, Result: [] });
    if (path === "/account/google") return reply({ linked: state.linked, csrf: "form-token", email });
    if (path.startsWith("/account/google/")) expect(req.headers()["x-google-csrf"]).toBe("form-token");
    if (path.endsWith("/challenge")) return reply({ clientId: "web-client", nonce: "challenge" });
    if (path === "/account/google/link") {
      state.linked = true;
      return reply({ linked: true });
    }
    if (path === "/user/google/sign-in" && !state.linked) {
      if (state.collision) return reply({ Error: "Sign in with your password and link Google from Account Settings." }, 409);
      return reply({ intent: "pending", first_name: "Alice", last_name: "Person", account_email: email });
    }
    if (path === "/user" || path.startsWith("/user/google/sign-")) {
      const claims = Buffer.from(JSON.stringify({ ...login, exp: login.login_expiry })).toString("base64url");
      await page.context().addCookies([{ name: "loginToken", value: "header." + claims + ".signature", url: page.url() }]);
      return reply(login);
    }
    if (path === "/account/logout") {
      await page.context().clearCookies();
      return reply({ Status: true });
    }
    if (path.includes("accountDetails")) return reply({ Status: true, Result: [login] });
    if (path.endsWith("/context")) return reply({ Status: true, Result: { accountId: 51, members: [],
      csrf: "test", cart: { lines: [], version: 0, subtotal_cents: 0 }, cartCount: 0 } });
    return reply({ Status: true, Result: [] });
  });
  return state;
}

test("Google signup confirms editable names and agreement without any site password", async ({ page }) => {
  const state = await fixture(page, { rememberAccount: true });
  await page.goto("/login?returnTo=%2FshoppingCheckout");
  await expect(googleButton(page)).toBeVisible();
  await expect(googleButton(page)).toHaveAttribute("data-theme", "filled_black");
  await expect(googleButton(page)).toHaveAttribute("data-shape", "pill");
  const signIn = page.getByRole("button", { name: "Sign In", exact: true });
  const googleFrame = googleButton(page).locator("..");
  const radius = await googleFrame.evaluate(node => parseFloat(getComputedStyle(node).borderTopLeftRadius));
  expect(radius).toBeGreaterThanOrEqual((await googleFrame.boundingBox()).height / 2);
  for (const property of ["border-top", "background-color"]) {
    await expect(googleFrame).toHaveCSS(property, await signIn.evaluate((node, key) => getComputedStyle(node).getPropertyValue(key), property));
  }
  const signup = await page.getByRole("link", { name: "No account? Sign up here.", exact: true }).boundingBox();
  expect((await googleButton(page).boundingBox()).y).toBeGreaterThanOrEqual(signup.y + signup.height);
  await googleButton(page).click();
  await expect(page.getByLabel("First Name")).toHaveValue("Alice");
  const lastName = page.getByLabel("Last Name", { exact: true });
  const emailField = page.getByRole("textbox", { name: "Email", exact: true });
  await expect(emailField).toHaveValue(email);
  await expect(emailField).toHaveJSProperty("readOnly", true);
  await expect(lastName).toBeEditable();
  const appearance = field => {
    const { backgroundColor, border, borderRadius, color, font, padding } = getComputedStyle(field);
    return { backgroundColor, border, borderRadius, color, font, padding };
  };
  expect(await emailField.evaluate(appearance)).toEqual(await lastName.evaluate(appearance));
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  const submit = page.getByRole("button", { name: "Create Account", exact: true });
  await expectActionIcon(submit, "person-plus");
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toHaveText("");
  await expect(cancel).toHaveAttribute("title", "Cancel");
  await expect(cancel.locator(".bi-x-circle")).toBeVisible();
  await expect(cancel).toHaveCSS("border-radius", "50%");
  await expect(cancel).toHaveCSS("background-color", "rgba(255, 0, 0, 0.35)");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const lastBox = await lastName.boundingBox();
    const emailBox = await emailField.boundingBox();
    expect(emailBox.y).toBeGreaterThan(lastBox.y + lastBox.height);
    expect(emailBox).toMatchObject({ x: lastBox.x, width: lastBox.width, height: lastBox.height });
    const heading = page.getByRole("heading", { name: "Add Account", exact: true });
    const panel = await heading.locator("../..").boundingBox();
    const title = await heading.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const { x, width } = range.getBoundingClientRect();
      return { x, width };
    });
    expect(title.x + title.width / 2).toBeCloseTo(panel.x + panel.width / 2, 1);
    const submitBox = await submit.boundingBox();
    expect(submitBox.x + submitBox.width / 2).toBeCloseTo(panel.x + panel.width / 2, 1);
    const button = await cancel.boundingBox();
    expect(title.x + title.width).toBeLessThan(button.x);
    expect(button).toMatchObject({ width: 44, height: 44 });
    expect(button.y - panel.y).toBeCloseTo(17);
    expect(panel.x + panel.width - button.x - button.width).toBeCloseTo(17);
    await expect(cancel).toBeInViewport();
  }
  await cancel.click();
  await expect(page.getByPlaceholder("Enter Password")).toBeVisible();
  await expect(googleButton(page)).toBeVisible();
  await expect(page.getByText("Sign in as Alice")).toHaveCount(0);
  await expect(emailField).toHaveCount(0);
  expect(state.requests.some(request => request.path === "/user/google/sign-up")).toBe(false);
  await googleButton(page).click();
  await page.getByLabel("First Name").fill("Alex");
  await expect(submit).toBeDisabled();
  await page.getByRole("checkbox").check();
  await submit.click();
  await expect(page).toHaveURL(/\/shoppingCheckout$/);
  expect(state.requests.find(r => r.path.endsWith("/sign-up")).body).toEqual({
    intent: "pending", first_name: "Alex", last_name: "Person", agreement: true,
  });
  await expect(page.getByLabel("Signed in as Alex")).toBeVisible();
});

test("email collision requires password login, settings link and subsequent Google sign-in", async ({ page }) => {
  const state = await fixture(page);
  state.collision = true;
  await page.goto("/login");
  await googleButton(page).click();
  await expect(page.getByText(/link Google from Account Settings/)).toBeVisible();
  await page.getByPlaceholder("Enter Email").fill(email);
  await page.getByPlaceholder("Enter Password").fill("test password");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.getByRole("link", { name: "Account Settings" }).click();
  await page.getByLabel("Current password").fill("test password");
  await page.getByRole("button", { name: "Confirm password" }).click();
  await googleButton(page).click();
  await expect(page.getByText("Google is linked.")).toBeVisible();
  await page.getByRole("button", { name: "Logout" }).click();
  await expect(page).toHaveURL(/5174\/$/);
  await googleButton(page).click();
  await expect(page).toHaveURL(/accountDashboard\/alex%40gmail.com$/);
  expect(state.requests.find(r => r.path.endsWith("/link")).body).toEqual({ credential: "mock-challenge" });
});

for (const enabled of [true, false]) test(`password sign-in remains available with Google ${enabled ? "blocked" : "disabled"}`, async ({ page }) => {
  const state = await fixture(page, { enabled, blocked: true });
  await page.goto("/login");
  await expect.poll(() => state.requests.some(r => r.path.endsWith("/config"))).toBe(true);
  if (enabled) await expect(page.getByRole("button", { name: "Retry Google" })).toBeVisible();
  await expect(googleButton(page)).toHaveCount(0);
  await expect(page.getByPlaceholder("Enter Password")).toBeVisible();
});
