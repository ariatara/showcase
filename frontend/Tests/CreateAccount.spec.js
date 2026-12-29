import { test, expect } from "@playwright/test";
import { expectActionIcon } from "./ActionIconAssertions.js";

const agreement = page => page.getByRole("checkbox", { name: "I have read the Uttoron Account Agreement", exact: true });

async function registrationPage(page, respond) {
  await page.route(/^https:\/\/(?:fonts\.(?:googleapis|gstatic)\.com|use\.fontawesome\.com)\//,
    (route) => route.abort());
  await page.route("http://localhost:3000/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/user/google/config" && route.request().method() === "GET") {
      return route.fulfill({ json: { enabled: false } });
    }
    if (path === "/user/mainMenu" && route.request().method() === "GET") {
      return route.fulfill({ json: { Status: true, Result: [] } });
    }
    if (path === "/user/createAccount") return respond(route);
    throw new Error(`Unexpected registration request: ${route.request().url()}`);
  });
  await page.goto("/createAccount");
  await page.getByLabel("First Name", { exact: true }).fill("Test");
  await page.getByLabel("Last Name", { exact: true }).fill("Member");
  await page.getByLabel("Email", { exact: true }).fill("member@example.test");
  await page.getByLabel("Password", { exact: true }).fill("Example#42");
}

async function movePanel(page, panel, x, y) {
  const bounds = await panel.boundingBox();
  await page.mouse.move(bounds.x + 16, bounds.y + 16);
  await page.mouse.down();
  await expect(panel).toHaveCSS("cursor", "grabbing");
  await page.mouse.move(x, y, { steps: 8 });
  await page.mouse.up();
  await expect(panel).toHaveCSS("cursor", "grab");
  return panel.boundingBox();
}

for (const width of [390, 1440]) for (const [path, title] of [["/createAccount", "Create Account"], ["/login", "Account Login"]]) {
  test(`${title} can be dragged safely at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1100 });
    const requests = [];
    await registrationPage(page, async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ json: { Status: true } });
    });
    if (path === "/login") await page.goto(path);
    const heading = page.getByRole("heading", { name: title, exact: true });
    const panel = heading.locator("..");
    await expect(panel).toHaveCSS("cursor", "grab");
    const initial = await panel.boundingBox();
    const titleBox = await heading.locator("span").boundingBox();
    expect(titleBox.x + titleBox.width / 2).toBeCloseTo(initial.x + initial.width / 2, 1);
    const viewportWidth = await page.evaluate(() => document.documentElement.clientWidth);
    const moved = await movePanel(page, panel, initial.x + 136, initial.y + 76);
    expect(moved.x).toBeCloseTo(Math.min(initial.x + 120, viewportWidth - initial.width), 0);
    expect(moved.y).toBeCloseTo(Math.min(initial.y + 60, 1100 - initial.height), 0);
    const topLeft = await movePanel(page, panel, 0, 0);
    const navigation = await page.locator("#MainNavigation").boundingBox();
    expect(topLeft.x).toBeCloseTo(0, 0);
    expect(topLeft.y).toBeCloseTo(navigation.y + navigation.height, 0);
    const bottomRight = await movePanel(page, panel, width - 1, 1099);
    expect(bottomRight.x + bottomRight.width).toBeCloseTo(viewportWidth, 0);
    expect(bottomRight.y + bottomRight.height).toBeCloseTo(1100, 0);
    const field = page.getByPlaceholder(path === "/login" ? "Enter Email" : "Enter First Name", { exact: true });
    const fieldValue = path === "/login" ? "member@example.test" : "Changed";
    await field.fill(fieldValue);
    const transform = await panel.evaluate((element) => getComputedStyle(element).transform);
    const protectedTargets = [field, heading.locator("[data-no-drag]")];
    if (path === "/createAccount") protectedTargets.push(page.getByText("First Name", { exact: true }));
    for (const target of protectedTargets) {
      const bounds = await target.boundingBox();
      await page.mouse.move(bounds.x + 8, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds.x + 38, bounds.y + bounds.height / 2);
      await page.mouse.up();
      await expect(panel).toHaveCSS("transform", transform);
    }
    await expect(field).toHaveValue(fieldValue);
    await page.setViewportSize({ width: 1280, height: 1000 });
    await expect(panel).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
    const resized = await panel.boundingBox();
    expect(resized.x + resized.width / 2).toBeCloseTo(640, 0);
    await expect(field).toHaveValue(fieldValue);
    if (path === "/createAccount") {
      await page.getByLabel("Re-enter Password", { exact: true }).fill("Example#42");
      await agreement(page).check();
      await page.getByRole("button", { name: "Create Account", exact: true }).click();
      await expect(page.getByRole("status")).toContainText("Account created successfully.");
      expect(requests).toHaveLength(1);
      expect(requests[0].first_name).toBe(fieldValue);
      await page.getByRole("link", { name: "Sign in here.", exact: true }).click();
      await expect(page).toHaveURL(/\/login$/);
    } else {
      await page.getByRole("button", { name: "Show password", exact: true }).click();
      await expect(page.getByPlaceholder("Enter Password", { exact: true })).toHaveAttribute("type", "text");
      expect(requests).toHaveLength(0);
    }
  });
}

test("Cancel returns to login without validating or submitting registration", async ({ page }) => {
  let submitted = false;
  await registrationPage(page, route => {
    submitted = true;
    return route.abort();
  });
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toHaveText("");
  await expect(cancel).toHaveAttribute("title", "Cancel");
  await expect(cancel.locator(".bi-x-circle")).toBeVisible();
  await expect(cancel).toHaveCSS("border-radius", "50%");
  await expect(cancel).toHaveCSS("background-color", "rgba(255, 0, 0, 0.35)");
  await expect(cancel).toHaveCSS("color", "rgb(255, 255, 255)");
  await cancel.hover();
  await expect(cancel).toHaveCSS("background-color", "rgba(255, 0, 0, 0.55)");
  await cancel.click();
  await expect(page).toHaveURL(/\/login$/);
  expect(submitted).toBe(false);
});

test("registration requires the account agreement even with matching passwords", async ({ page }) => {
  const requests = [];
  await registrationPage(page, route => {
    requests.push(route.request().url());
    return route.abort();
  });
  const confirmation = page.getByLabel("Re-enter Password", { exact: true });
  await confirmation.fill("Example#42");
  const submit = page.getByRole("button", { name: "Create Account", exact: true });
  await expect(submit).toBeDisabled();
  const checkbox = agreement(page);
  await expect(checkbox).not.toBeChecked();
  const bounds = await checkbox.boundingBox();
  expect(bounds.y + bounds.height).toBeLessThan((await submit.boundingBox()).y);
  await checkbox.check();
  await expect(submit).toBeEnabled();
  await checkbox.uncheck();
  await expect(submit).toBeDisabled();
  await confirmation.press("Enter");
  expect(requests).toHaveLength(0);
});

test("registration requires matching passwords and shows success only after creation", async ({ page }) => {
  const requests = [];
  let finish;
  const responseReady = new Promise((resolve) => { finish = resolve; });
  await registrationPage(page, async (route) => {
    requests.push(route.request().postDataJSON());
    await responseReady;
    await route.fulfill({ json: { Status: true } });
  });
  const confirmation = page.getByLabel("Re-enter Password", { exact: true });
  await expect(confirmation).toHaveAttribute("type", "password");
  await agreement(page).check();
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  expect(await confirmation.evaluate((input) => input.validity.valueMissing)).toBe(true);
  expect(requests).toHaveLength(0);
  await confirmation.fill("example#42");
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  const mismatchDialog = page.getByRole("alertdialog", { name: "Create Account", exact: true });
  await expect(mismatchDialog).toBeVisible();
  await expect(mismatchDialog.getByText("Passwords do not match.", { exact: true })).toBeVisible();
  const dismiss = mismatchDialog.getByRole("button", { name: "OK", exact: true });
  await expect(dismiss).toBeFocused();
  await expectActionIcon(dismiss, "check-circle");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await dismiss.click();
  await expect(mismatchDialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Create Account", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  await expect(mismatchDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mismatchDialog).toBeHidden();
  expect(requests).toHaveLength(0);
  await confirmation.fill("Example#42");
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  await expect(page.getByRole("button", { name: "Creating account...", exact: true })).toBeDisabled();
  await expect(agreement(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
  await expect(page.getByRole("status")).toHaveCount(0);
  finish();
  await expect(page.getByRole("status")).toContainText("Account created successfully.");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(requests).toEqual([{ first_name: "Test", last_name: "Member", account_email: "member@example.test", account_password: "Example#42" }]);
  await expect(page.getByRole("button", { name: "Create Account", exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Sign in here.", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
});

for (const failure of ["rejection", "network"]) test(`registration displays ${failure} errors without claiming success and allows retry`, async ({ page }) => {
  let attempts = 0;
  await registrationPage(page, async (route) => {
    attempts++;
    if (attempts > 1) return route.fulfill({ json: { Status: true } });
    if (failure === "network") return route.abort("failed");
    return route.fulfill({ json: { Status: false, Error: "Create account failed." } });
  });
  await page.getByLabel("Re-enter Password", { exact: true }).fill("Example#42");
  await agreement(page).check();
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(failure === "network" ? "Unable to create account. Please try again." : "Create account failed.");
  await expect(page.getByRole("status")).toHaveCount(0);
  await page.getByRole("button", { name: "Create Account", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Account created successfully.");
  expect(attempts).toBe(2);
});

for (const width of [390, 1440]) test(`registration keeps login styling over the Kolkata night background at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 900 });
  await registrationPage(page, (route) => route.abort());
  await page.goto("/login");
  const loginPanel = page.getByRole("heading", { name: "Account Login", exact: true }).locator("..");
  await expect(loginPanel).toHaveCSS("background-color", "rgba(0, 0, 0, 0.75)");
  await expect(loginPanel).toHaveCSS("opacity", "1");
  const appearance = (element) => {
    const style = getComputedStyle(element);
    return { color: style.color, backgroundColor: style.backgroundColor, borderRadius: style.borderRadius,
      borderColor: style.borderColor, fontFamily: style.fontFamily, fontWeight: style.fontWeight };
  };
  const loginHeading = await page.getByRole("heading", { name: "Account Login", exact: true }).evaluate(appearance);
  const loginButton = await page.getByRole("button", { name: "Sign In", exact: true }).evaluate(appearance);
  await expectActionIcon(page.getByRole("button", { name: "Sign In", exact: true }), "box-arrow-in-right");
  const loginInput = await page.getByPlaceholder("Enter Email", { exact: true }).evaluate(appearance);
  const loginRadius = await loginPanel.evaluate((element) => getComputedStyle(element).borderRadius);
  await page.goto("/createAccount");
  const heading = page.getByRole("heading", { name: "Create Account", exact: true });
  const card = heading.locator("..");
  await expectActionIcon(page.getByRole("button", { name: "Create Account", exact: true }), "person-plus");
  await expect(page.getByRole("main")).toHaveCSS("background-image", /\/Images\/Kolkata-Night\.jpg/);
  await expect(page.getByRole("main")).toHaveCSS("background-size", "cover");
  await expect(page.getByRole("main")).toHaveCSS("background-position", "50% 50%");
  await expect(page.getByRole("main")).toHaveCSS("background-repeat", "no-repeat");
  expect(await page.evaluate(async () => {
    const background = new Image();
    background.src = "/Images/Kolkata-Night.jpg";
    await background.decode();
    return background.naturalWidth;
  })).toBeGreaterThan(0);
  await expect(page.getByRole("main")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(await heading.evaluate(appearance)).toEqual(loginHeading);
  expect(await page.getByRole("button", { name: "Create Account", exact: true }).evaluate(appearance)).toEqual(loginButton);
  expect(await page.getByLabel("Email", { exact: true }).evaluate(appearance)).toEqual(loginInput);
  await expect(card).toHaveCSS("border-radius", loginRadius);
  await expect(card).toHaveCSS("background-color", "rgba(0, 0, 0, 0.75)");
  await expect(card).toHaveCSS("opacity", "1");
  await expect(heading).toHaveCSS("text-align", "center");
  const headingBounds = await heading.boundingBox();
  const firstNameBounds = await page.getByText("First Name", { exact: true }).boundingBox();
  expect(firstNameBounds.y - headingBounds.y - headingBounds.height).toBeGreaterThanOrEqual(24);
  const bounds = await card.boundingBox();
  const cancelButton = page.getByRole("button", { name: "Cancel", exact: true });
  const cancel = await cancelButton.boundingBox();
  expect(cancel).toMatchObject({ width: 44, height: 44 });
  const icon = await cancelButton.locator(".bi-x-circle").boundingBox();
  expect(icon.width).toBe(icon.height);
  expect(icon.x + icon.width / 2).toBeCloseTo(cancel.x + cancel.width / 2);
  expect(icon.y + icon.height / 2).toBeCloseTo(cancel.y + cancel.height / 2);
  expect(cancel.y - bounds.y).toBeLessThanOrEqual(24);
  expect(bounds.x + bounds.width - cancel.x - cancel.width).toBeLessThanOrEqual(24);
  const title = await heading.locator("span").boundingBox();
  expect(title.x + title.width).toBeLessThan(cancel.x);
  const navigation = await page.locator("#MainNavigation").boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
  expect(bounds.y).toBeGreaterThanOrEqual(navigation.y + navigation.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await expect(page.getByLabel("Re-enter Password", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath(`create-account-${width}.png`), fullPage: true });
  await page.goto("/resetPassword");
  await expect(page.getByRole("heading", { name: "Reset your password", exact: true }).locator("..")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});
