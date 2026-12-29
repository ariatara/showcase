import { test, expect } from "@playwright/test";
import { Buffer } from "node:buffer";
import { expectActionIcon } from "./ActionIconAssertions.js";

const email = "target+members@example.test";
async function fixture(page, { admin = true, existingMemberRole = false, dashboard = false, accountError = false } = {}) {
  const members = dashboard ? [{ id: 7, account_email: email, first_name: "Existing", last_name: "Member", age_group: "18-45",
    member_email: "existing@example.test", membership_category: "Adult", membership_date: "2026-01-01T14:35:12.000Z", membership_status: "active", can_edit: true, can_delete: true }] : [];
  const state = { writes: [], members, lines: [], version: 0, roles: [{ id: 1, account_role: "Non-member" }], error: "", errorStatus: 409, networkError: false, lookupError: false, accountError, accountReads: 0, memberReads: 0, memberReadError: false, gate: null };
  const cart = () => ({ version: state.version, lines: state.lines, cartCount: state.lines.length,
    subtotal_cents: state.lines.reduce((sum, line) => sum + line.unit_cents, 0) });
  state.requests = [];
  if (!(await page.context().cookies()).some((cookie) => cookie.name === "loginToken")) {
    const payload = Buffer.from(JSON.stringify({ first_name: "Test", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    await page.context().addCookies([{ name: "loginToken", value: `header.${payload}.signature`, url: "http://127.0.0.1:5174" }]);
  }
  if (existingMemberRole) state.roles.push({ id: 2, account_role: "Member" });
  await page.addInitScript((roles) => sessionStorage.setItem("loginSession", JSON.stringify({
    expiry: Math.floor(Date.now() / 1000) + 3600, roles,
  })), [admin ? "Administrator" : "Non-member"]);
  await page.route(/^https:\/\/(?:fonts\.(?:googleapis|gstatic)\.com|use\.fontawesome\.com)\//, (route) => route.abort());
  await page.route("http://localhost:3000/**", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname), method = route.request().method();
    if (path === "/user/google/config" && route.request().method() === "GET") {
      return route.fulfill({ json: { enabled: false } });
    }
    if (path === "/user/mainMenu" && method === "GET") {
      return route.fulfill({ json: { Status: true, Result: [] } });
    }
    if (path === "/account/commerce/context") return route.fulfill({ json: { Status: true, Result: {
      accountId: 101, members: [], canPurchaseMemberProducts: false, csrf: "test-csrf", paymentsEnabled: false,
      cart: cart(), cartCount: state.lines.length,
    } } });
    if (["POST", "PUT", "DELETE"].includes(method)) {
      const requestBody = route.request().postData();
      const body = method === "DELETE" ? (requestBody ? route.request().postDataJSON() : null) : route.request().postDataJSON();
      state.requests.push({ method, csrf: route.request().headers()["x-commerce-csrf"], body }); state.writes.push({ path, body });
      if (state.gate) await state.gate;
      if (state.networkError) return route.abort("failed");
      if (state.error) return route.fulfill({ status: state.errorStatus, json: { Status: false, Error: state.error } });
      let result = { id: 1 };
      if (method === "DELETE" && path === "/auth/members/7") {
        state.members = state.members.filter((member) => member.id !== 7);
        result = { id: 7 };
      }
      else if (method === "DELETE" && path.startsWith("/account/members/")) {
        const id = Number(path.split("/").at(-1));
        state.members = state.members.filter((member) => member.id !== id);
        state.lines = state.lines.filter((line) => line.member_id !== id); state.version++;
        result = { id, cart: cart() };
      }
      else if (method === "PUT" && path === "/account/members/7") Object.assign(state.members[0], body);
      else if (path === "/account/registerMember") {
        const id = Math.max(0, ...state.members.map((member) => member.id)) + 1;
        state.members.push({ ...body, id, membership_date: "2026-11-24", membership_status: admin ? "active" : "inactive", can_edit: admin, can_delete: true });
        if (admin && !state.roles.some((role) => role.account_role === "Member")) state.roles.push({ id: 2, account_role: "Member" });
        if (!admin) {
          state.lines.push({ id, product_kind: "membership", membership_price_id: body.membership_category === "Senior" ? 3 : 1,
            member_id: id, first_name: body.first_name, last_name: body.last_name, membership_category: body.membership_category,
            name: `${body.membership_category} membership`, quantity: 1, unit_cents: body.membership_category === "Senior" ? 7500 : 10000, issue: "", removable: true });
          state.version++;
        }
        result = { id, membership_status: admin ? "active" : "inactive", ...(!admin ? { cart: cart() } : {}) };
      } else if (path === "/auth/addAccountRole/") state.roles.push({ id: 3, account_role: body.account_role });
      else throw new Error(`Unexpected member registration write: ${path}`);
      return route.fulfill({ json: { Status: true, Result: result } });
    }
    if (state.lookupError && path === "/account/ageGroups") return route.fulfill({ status: 503, json: { Status: false, Error: "Member options are temporarily unavailable." } });
    if (path === `/account/accountDetails/${email}`) {
      state.accountReads += 1;
      if (state.accountError) return route.fulfill({ status: 503, json: { Status: false, Error: "Account details are temporarily unavailable." } });
    }
    if (state.memberReadError && path === "/account/members/7") return route.fulfill({ status: 503, json: { Status: false, Error: "Unable to load member. Please try again." } });
    let result;
    if (path === "/auth/roleTypes") result = [{ id: 1, role: "Administrator" }, { id: 2, role: "Member" }, { id: 3, role: "Non-member" }, { id: 4, role: "Volunteer" }];
    else if (path === "/account/ageGroups") result = [{ id: 1, group: "18-45" }, { id: 2, group: "46-65" }];
    else if (path === "/account/membershipCategories") result = [{ id: 1, category: "Adult" }, { id: 2, category: "Senior" }];
    else if (path === `/auth/accountRoles/${email}`) result = state.roles;
    else if (path === `/account/accountDetails/${email}`) result = [{ first_name: "Target", last_name: "Account", account_email: email }];
    else if (path === `/account/${email}/accountMembers` || path === "/auth/members") {
      state.memberReads += 1;
      result = state.members;
    }
    else if (path === "/account/members/7") result = state.members[0];
    else throw new Error(`Unexpected member registration read: ${path}`);
    await route.fulfill({ json: { Status: true, Result: result } });
  });
  await page.goto(admin ? `/adminDashboard/addAccountRole/${encodeURIComponent(email)}` : `/accountDashboard/${encodeURIComponent(email)}${dashboard ? "" : "/registerMember"}`);
  return state;
}

async function openRegistration(page) {
  await expect(page.getByLabel("Select Role Type:")).toBeEnabled();
  await page.getByLabel("Select Role Type:").selectOption("Member");
  const form = page.getByRole("region", { name: "Register Member", exact: true, includeHidden: true });
  await expect(form).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add Role", exact: true })).toHaveCount(0);
  await expect(form.getByLabel("Account Email", { exact: true })).toHaveValue(email);
  await expect(form.getByLabel("Account Email", { exact: true })).toBeDisabled();
  return form;
}

async function enterMember(scope) {
  await scope.getByLabel("First Name", { exact: true }).fill("New");
  await scope.getByLabel("Last Name", { exact: true }).fill("Person");
  await scope.getByLabel("Member Email", { exact: true }).fill("person@example.test");
  await scope.getByLabel("Age Group", { exact: true }).selectOption("46-65");
  await scope.getByLabel("Membership Category", { exact: true }).selectOption("Senior");
}

async function expectCenteredMemberActions(form) {
  const register = form.getByRole("button", { name: "Register", exact: true });
  const cancel = form.getByRole("button", { name: "Cancel", exact: true });
  await expect(register).toBeVisible(); await expect(cancel).toBeVisible();
  await expectActionIcon(register, "person-plus");
  await expectActionIcon(cancel, "x-circle");
  const [registerBounds, cancelBounds, formBounds] = await form.evaluate((element) => {
    const submit = element.querySelector('button[type="submit"]');
    const cancel = [...element.querySelectorAll("button")].find((button) => button.textContent.trim() === "Cancel");
    return [submit, cancel, element].map((target) => {
      const { x, y, width } = target.getBoundingClientRect();
      return { x, y, width };
    });
  });
  expect(registerBounds.y).toBeCloseTo(cancelBounds.y, 0);
  expect(registerBounds.x + registerBounds.width).toBeLessThan(cancelBounds.x);
  expect((registerBounds.x + cancelBounds.x + cancelBounds.width) / 2).toBeCloseTo(formBounds.x + formBounds.width / 2, 0);
}

async function dismissRoleError(page, message, escape = false) {
  const dialog = page.getByRole("alertdialog", { name: "Account Role Error", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("p")).toHaveText(message);
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "OK", exact: true })).toBeFocused();
  if (escape) await page.keyboard.press("Escape");
  else await dialog.getByRole("button", { name: "OK", exact: true }).click();
  await expect(dialog).toBeHidden();
}

for (const admin of [false, true]) test(`${admin ? "admin" : "account"} sidebar uses header-only logout`, async ({ page, context, baseURL }) => {
  const payload = Buffer.from(JSON.stringify({ first_name: "Alex", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  await context.addCookies([{ name: "loginToken", value: `header.${payload}.signature`, url: baseURL }]);
  await fixture(page, { admin, dashboard: !admin });
  const sidebar = page.locator("#menu");
  await expect(sidebar).toBeVisible();
  await expect(sidebar.getByText("Logout", { exact: true })).toHaveCount(0);
  const logout = page.getByRole("navigation").getByRole("button", { name: "Logout", exact: true });
  await expect(logout).toBeVisible();
  await page.route("http://localhost:3000/account/logout", async (route) => {
    await context.clearCookies();
    await route.fulfill({ json: { Status: true } });
  });
  await logout.click();
  await expect(page).toHaveURL(`${baseURL}/`);
  await expect(sidebar).toHaveCount(0);
  await expect(logout).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("loginSession"))).toBeNull();
});

test("account role sections use three centered cards with a two-line gap below Email Address", async ({ page }) => {
  const state = await fixture(page);
  const details = page.getByRole("region", { name: "Account details", exact: true });
  for (const [label, value] of [["First Name", "Target"], ["Last Name", "Account"], ["Email Address", email]]) {
    await expect(details.getByText(label, { exact: true })).toBeVisible();
    await expect(details.getByText(value, { exact: true })).toBeVisible();
  }
  const emailBounds = await details.getByText(email, { exact: true }).boundingBox();
  const labelBounds = await page.getByText("Select Role Type:", { exact: true }).boundingBox();
  const lineHeight = await details.evaluate((element) => parseFloat(getComputedStyle(element).lineHeight));
  expect(labelBounds.y - emailBounds.y - emailBounds.height).toBeCloseTo(2 * lineHeight, 0);
  const accountReads = state.accountReads;
  const form = await openRegistration(page);
  const selectBounds = await page.getByLabel("Select Role Type:").boundingBox();
  const formBounds = await form.boundingBox();
  expect(formBounds.y).toBeGreaterThan(selectBounds.y + selectBounds.height);
  const roleCard = page.getByRole("form", { name: "Account role selection", exact: true });
  const contentCenter = await details.evaluate((element) => {
    const bounds = element.parentElement.parentElement.getBoundingClientRect();
    return bounds.x + bounds.width / 2;
  });
  const detailBounds = await details.boundingBox();
  for (const card of [details, roleCard, form]) {
    await expect(card).toHaveClass(/\bcard\b/);
    const bounds = await card.boundingBox();
    expect(bounds.x + bounds.width / 2).toBeCloseTo(contentCenter, 0);
    expect(bounds.width).toBeCloseTo(detailBounds.width, 0);
    expect(await card.evaluate((element) => parseFloat(getComputedStyle(element).borderRadius))).toBeGreaterThan(0);
    await expect(card).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
  await expect(form.getByLabel("First Name", { exact: true })).toHaveValue("Target");
  expect(state.accountReads).toBe(accountReads);
  expect(state.writes).toHaveLength(0);
  await expectCenteredMemberActions(form);
});

test("cancelling inline registration or switching roles leaves profiles and roles unchanged", async ({ page }) => {
  const state = await fixture(page);
  const form = await openRegistration(page);
  await enterMember(form);
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.getByLabel("Select Role Type:")).toHaveValue("Non-member");
  expect(state.writes).toHaveLength(0);
  await openRegistration(page);
  await expect(form.getByLabel("First Name", { exact: true })).toHaveValue("Target");
  await page.getByLabel("Select Role Type:").selectOption("Volunteer");
  await expect(form).toBeHidden();
  await expect(page.getByRole("button", { name: "Add Role", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("admin registration saves a profile with a new Member role", async ({ page }) => {
  const state = await fixture(page);
  const form = await openRegistration(page);
  await expect(form.getByLabel("First Name", { exact: true })).toHaveValue("Target");
  await expect(form.getByLabel("Last Name", { exact: true })).toHaveValue("Account");
  await expect(form.getByLabel("Member Email", { exact: true })).toHaveValue(email);
  await enterMember(form);
  await form.getByRole("button", { name: "Register", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Account Roles", exact: true })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Member registered and Member role assigned successfully.");
  await expect(page.getByRole("cell", { name: "Member", exact: true })).toHaveCount(1);
  expect(state.writes).toEqual([{ path: "/account/registerMember", body: {
    account_email: email, first_name: "New", last_name: "Person", age_group: "46-65", member_email: "person@example.test", membership_category: "Senior",
  } }]);
  await page.goto(`/accountDashboard/${encodeURIComponent(email)}`);
  const row = page.getByRole("row").filter({ hasText: "person@example.test" });
  await expect(row.getByRole("cell", { name: "New", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "Person", exact: true })).toBeVisible();
});

for (const role of ["Non-member", "Member"]) test(`already-assigned ${role} role displays a dismissible error without creating records`, async ({ page }) => {
  const state = await fixture(page, { existingMemberRole: role === "Member" });
  const select = page.getByLabel("Select Role Type:");
  await expect(select).toBeEnabled();
  if (role === "Member") await select.selectOption(role);
  else await page.getByRole("button", { name: "Add Role", exact: true }).click();
  await dismissRoleError(page, `This account already has the ${role} role.`);
  await expect(page.getByRole("region", { name: "Register Member", exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(0);
  await page.getByRole("button", { name: "Add Role", exact: true }).click();
  await dismissRoleError(page, `This account already has the ${role} role.`, true);
  await expect(select).toHaveValue(role);
  expect(state.writes).toHaveLength(0);
});

test("failed registration preserves details and in-flight saving cannot be cancelled or submitted twice", async ({ page }) => {
  const state = await fixture(page);
  state.error = "A member with this email address already exists.";
  const form = await openRegistration(page); await enterMember(form);
  await form.getByRole("button", { name: "Register", exact: true }).click();
  await dismissRoleError(page, state.error);
  await expect(form.getByRole("button", { name: "Register", exact: true })).toBeFocused();
  await expect(form.getByLabel("First Name", { exact: true })).toHaveValue("New");
  state.error = "";
  let finish; state.gate = new Promise((resolve) => { finish = resolve; });
  await form.getByRole("button", { name: "Register", exact: true }).click();
  await expect(form.getByRole("button", { name: "Saving...", exact: true })).toBeDisabled();
  await expect(form.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
  await expect(page.getByLabel("Select Role Type:")).toBeDisabled();
  await page.keyboard.press("Escape"); await expect(form).toBeVisible();
  finish();
  await expect(page.getByRole("heading", { name: "Account Roles", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(2);
});

test("other role selections continue through the existing admin role endpoint", async ({ page }) => {
  const state = await fixture(page);
  await expect(page.getByLabel("Select Role Type:")).toHaveValue("Non-member");
  await page.getByLabel("Select Role Type:").selectOption("Volunteer");
  const add = page.getByRole("button", { name: "Add Role", exact: true });
  await expectActionIcon(add, "plus-circle");
  const buttonBounds = await add.boundingBox();
  const cardBounds = await page.getByRole("form", { name: "Account role selection", exact: true }).boundingBox();
  expect(buttonBounds.width).toBeLessThan(cardBounds.width / 2);
  expect(buttonBounds.x + buttonBounds.width / 2).toBeCloseTo(cardBounds.x + cardBounds.width / 2, 0);
  await add.click();
  await expect(page.getByRole("heading", { name: "Account Roles", exact: true })).toBeVisible();
  expect(state.writes).toEqual([{ path: "/auth/addAccountRole/", body: { account_email: email, account_role: "Volunteer" } }]);
});

test("role save server and network errors use the same dialog and allow retry", async ({ page }) => {
  const state = await fixture(page);
  await page.getByLabel("Select Role Type:").selectOption("Volunteer");
  state.error = "Unable to add account role. Please try again."; state.errorStatus = 200;
  await page.getByRole("button", { name: "Add Role", exact: true }).click();
  await dismissRoleError(page, state.error);
  await expect(page.getByRole("button", { name: "Add Role", exact: true })).toBeFocused();
  state.error = ""; state.networkError = true;
  await page.getByRole("button", { name: "Add Role", exact: true }).click();
  await dismissRoleError(page, "Network Error", true);
  await expect(page.getByLabel("Select Role Type:")).toHaveValue("Volunteer");
  state.networkError = false;
  await page.getByRole("button", { name: "Add Role", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Account Roles", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(3);
});

for (const [width, height] of [[1440, 900], [1280, 720], [1280, 600], [390, 844]]) test(`Account Dashboard shows Victoria Memorial and fits the viewport at ${width}x${height}`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height });
  const state = await fixture(page, { admin: false, dashboard: true });
  const accountHolder = page.getByRole("heading", { name: `Target Account (${email})`, exact: true });
  await expect(accountHolder).toBeVisible();
  await expect(accountHolder).toHaveCSS(
    "font-size", await page.getByRole("heading", { name: "Member List", exact: true }).evaluate((element) => getComputedStyle(element).fontSize)
  );
  await expect(accountHolder).toHaveCSS("color", "rgb(255, 69, 0)");
  await expect(accountHolder.locator("..")).toHaveCSS(
    "background-color", await page.locator(".bg-dark").first().evaluate((element) => getComputedStyle(element).backgroundColor)
  );
  await expect(page.getByRole("heading", { name: "Account Dashboard", exact: true })).toHaveCount(0);
  const background = page.locator('[class*="background"]');
  await expect(background).toHaveCSS("background-image", /\/Images\/Victoria-Memorial\.jpg/);
  await expect(background).toHaveCSS("background-size", "cover");
  await expect(background).toHaveCSS("background-position", "50% 50%");
  await expect(background).toHaveCSS("background-repeat", "no-repeat");
  expect(await background.evaluate(async (element) => {
    const image = new Image();
    image.src = getComputedStyle(element).backgroundImage.match(/url\(["']?(.*?)["']?\)/)[1];
    await image.decode();
    return image.naturalWidth;
  })).toBeGreaterThan(0);
  await expect(page.getByRole("row").filter({ hasText: "existing@example.test" })).toBeVisible();
  const dimensions = await background.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return { top: bounds.top, bottom: bounds.bottom, documentHeight: document.documentElement.scrollHeight,
      navigationBottom: document.querySelector("#MainNavigation").getBoundingClientRect().bottom,
      footerTop: document.querySelector("footer").getBoundingClientRect().top };
  });
  expect(dimensions.documentHeight, JSON.stringify(dimensions)).toBeLessThanOrEqual(height);
  expect(dimensions.top).toBeGreaterThanOrEqual(dimensions.navigationBottom);
  expect(dimensions.bottom).toBeCloseTo(dimensions.footerTop, 0);
  await page.screenshot({ path: testInfo.outputPath(`account-dashboard-background-${width}.png`), fullPage: true });
  await page.locator('#menu a[href$="/registerMember"]').click();
  const registration = page.getByRole("heading", { name: "Add Member Details", exact: true }).locator("..").locator("..");
  await expect(registration).toHaveCSS("background-image", /\/Images\/Kolkata-Eden-Gardens\.jpg/);
  await expect(page.locator('[class*="background"]')).toHaveCount(0);
  await page.goBack();
  await expect(background).toHaveCSS("background-image", /\/Images\/Victoria-Memorial\.jpg/);
  expect(state.writes).toHaveLength(0);
});

for (const width of [390, 1440]) test(`Member List matches the Register Member window with a darker background and white button labels at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const state = await fixture(page, { admin: false, dashboard: true });
  await page.locator('#menu a[href$="/registerMember"]').click();
  const appearance = (element) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(["backgroundColor", "backdropFilter", "borderColor", "borderWidth", "borderRadius", "color",
      "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "cursor"]
      .map((property) => [property, style[property]]));
  };
  const reference = await page.getByRole("heading", { name: "Add Member Details", exact: true }).locator("..").evaluate(appearance);
  await page.goBack();
  const panel = page.getByRole("region", { name: "Member List", exact: true });
  await expect(panel).toBeVisible();
  const textColor = reference.color, buttonColor = "rgb(255, 255, 255)";
  expect(await panel.evaluate(appearance)).toEqual({ ...reference, backgroundColor: "rgba(0, 0, 0, 0.75)",
    paddingBottom: `${2 * parseFloat(reference.paddingBottom)}px`, borderRadius: "8px" });
  await expect(panel.getByRole("heading", { name: "Member List", exact: true })).toHaveCSS("color", textColor);
  const table = panel.getByRole("table"), scroller = table.locator("..");
  const panelBounds = await panel.boundingBox(), tableBounds = await scroller.boundingBox();
  expect(tableBounds.x - panelBounds.x).toBeGreaterThanOrEqual(24);
  expect(panelBounds.x + panelBounds.width - tableBounds.x - tableBounds.width).toBeGreaterThanOrEqual(24);
  expect((await panel.getByRole("heading", { name: "Member List", exact: true }).boundingBox()).y - panelBounds.y).toBeGreaterThanOrEqual(24);
  expect.soft(panelBounds.y + panelBounds.height - tableBounds.y - tableBounds.height).toBeGreaterThanOrEqual(48);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(table.getByRole("row").filter({ hasText: "existing@example.test" })).toBeVisible();
  await expect(table.getByRole("row").filter({ hasText: "existing@example.test" })
    .getByRole("cell", { name: "2026-01-01", exact: true })).toBeVisible();
  expect(await table.locator("th, td").evaluateAll((elements) => [...new Set(elements.map((element) => getComputedStyle(element).backgroundColor))])).toEqual(["rgba(0, 0, 0, 0)"]);
  expect.soft(await table.locator("thead, tbody, tr, th, td").evaluateAll((elements) => [...new Set(elements.map((element) => getComputedStyle(element).color))])).toEqual([textColor]);
  for (const action of await table.locator("a, button").all()) {
    await expect.soft(action).toHaveCSS("color", buttonColor);
    await action.hover();
    await expect.soft(action).toHaveCSS("color", buttonColor);
  }
  if (width === 390) {
    expect(await scroller.evaluate((element) => { element.scrollLeft = element.scrollWidth; return element.scrollLeft; })).toBeGreaterThan(0);
    await table.getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: "Delete Member", exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  expect(state.writes).toHaveLength(0);
});

test("Account Dashboard keeps long member lists scrollable above the footer", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const state = await fixture(page, { admin: false, dashboard: true });
  const member = state.members[0];
  state.members = Array.from({ length: 20 }, (_, index) => ({ ...member, id: index + 1, member_email: `member${index + 1}@example.test` }));
  await page.reload();
  const lastRow = page.getByRole("row").filter({ hasText: "member20@example.test" });
  await expect(lastRow).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(720);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const action = await lastRow.getByRole("button", { name: "Delete", exact: true }).boundingBox();
  const footer = await page.locator("footer").boundingBox();
  expect(action.y + action.height).toBeLessThanOrEqual(footer.y);
  expect(state.writes).toHaveLength(0);
});

test("Member List refreshes its rows when requested", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await expect(row).toContainText("Existing");
  const refresh = page.getByRole("button", { name: "Refresh members", exact: true });
  await expect(refresh).toHaveText("");
  await expect(refresh.locator("i")).toHaveClass("bi bi-arrow-clockwise");
  const readsBeforeRefresh = state.memberReads;
  state.members[0].first_name = "Updated";
  await refresh.click();
  await expect(row).toContainText("Updated");
  expect(state.memberReads).toBe(readsBeforeRefresh + 1);
});

for (const width of [390, 1440]) test(`Register Member matches Create Account styling over Kolkata Eden Gardens at ${width}px`, async ({ page }, testInfo) => {
  await page.setViewportSize({ width, height: 900 });
  await fixture(page, { admin: false });
  await page.goto("/createAccount");
  const appearance = (element) => {
    const style = getComputedStyle(element);
    return Object.fromEntries(["color", "backgroundColor", "borderRadius", "borderColor", "borderWidth",
      "fontFamily", "fontSize", "fontWeight", "backdropFilter", "cursor"]
      .map((property) => [property, style[property]]));
  };
  const referenceHeading = page.getByRole("heading", { name: "Create Account", exact: true });
  const reference = {
    heading: await referenceHeading.evaluate(appearance),
    card: await referenceHeading.locator("..").evaluate(appearance),
    label: await page.getByText("First Name", { exact: true }).evaluate(appearance),
    input: await page.getByLabel("First Name", { exact: true }).evaluate(appearance),
    button: await page.getByRole("button", { name: "Create Account", exact: true }).evaluate(appearance),
    fieldGap: (await page.getByText("Last Name", { exact: true }).boundingBox()).y -
      (await page.getByLabel("First Name", { exact: true }).boundingBox()).y -
      (await page.getByLabel("First Name", { exact: true }).boundingBox()).height,
  };
  await page.goto(`/accountDashboard/${encodeURIComponent(email)}/registerMember`);
  const accountHolder = page.getByRole("heading", { name: `Target Account (${email})`, exact: true });
  await expect(accountHolder).toBeVisible();
  await expect(accountHolder).toHaveCSS("color", "rgb(255, 69, 0)");
  const heading = page.getByRole("heading", { name: "Add Member Details", exact: true });
  const card = heading.locator(".."), background = card.locator("..");
  await expect(background).toHaveCSS("background-image", /\/Images\/Kolkata-Eden-Gardens\.jpg/);
  await expect(background).toHaveCSS("background-size", "cover");
  await expect(background).toHaveCSS("background-position", "50% 50%");
  await expect(background).toHaveCSS("background-repeat", "no-repeat");
  expect(await background.evaluate(async (element) => {
    const image = new Image();
    image.src = getComputedStyle(element).backgroundImage.match(/url\(["']?(.*?)["']?\)/)[1];
    await image.decode();
    return image.naturalWidth;
  })).toBeGreaterThan(0);
  expect(await heading.evaluate(appearance)).toEqual({ ...reference.heading, cursor: "auto" });
  expect(await card.evaluate(appearance)).toEqual({ ...reference.card, backgroundColor: "rgba(0, 0, 0, 0.75)", cursor: "auto" });
  await expect(card).toHaveCSS("opacity", "1");
  expect(await card.getByText("First Name", { exact: true }).evaluate(appearance)).toEqual(reference.label);
  expect(await card.getByLabel("First Name", { exact: true }).evaluate(appearance)).toEqual(reference.input);
  const register = card.getByRole("button", { name: "Add Member", exact: true });
  await expect(register).toBeDisabled();
  await enterMember(card);
  await expect(register).toBeEnabled();
  expect(await register.evaluate(appearance)).toEqual(reference.button);
  await expectActionIcon(register, "person-plus");
  const inputBounds = await card.getByLabel("First Name", { exact: true }).boundingBox();
  const nextLabelBounds = await card.getByText("Last Name", { exact: true }).boundingBox();
  const fieldGap = nextLabelBounds.y - inputBounds.y - inputBounds.height;
  expect(fieldGap).toBeGreaterThan(0);
  expect(fieldGap).toBeLessThanOrEqual(reference.fieldGap);
  await enterMember(card);
  await expect(card.getByRole("button", { name: "Add Member", exact: true })).toBeEnabled();
  const cardBounds = await card.boundingBox(), backgroundBounds = await background.boundingBox();
  const registerBounds = await register.boundingBox();
  expect(registerBounds.x + registerBounds.width / 2).toBeCloseTo(cardBounds.x + cardBounds.width / 2, 0);
  expect(registerBounds.width).toBeLessThan(cardBounds.width);
  expect(cardBounds.x).toBeGreaterThanOrEqual(backgroundBounds.x);
  expect(cardBounds.x + cardBounds.width).toBeLessThanOrEqual(backgroundBounds.x + backgroundBounds.width);
  expect(cardBounds.y + cardBounds.height).toBeLessThanOrEqual(backgroundBounds.y + backgroundBounds.height);
  expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`register-member-${width}.png`), fullPage: true });
});

for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [1280, 600], [390, 844]]) {
  test(`Register Member fits the available viewport without scrolling at ${width}x${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await fixture(page, { admin: false });
    const heading = page.getByRole("heading", { name: "Add Member Details", exact: true });
    const card = heading.locator("..");
    const register = card.getByRole("button", { name: "Add Member", exact: true });
    await expect(register).toBeDisabled();
    await expect(card.getByLabel("First Name", { exact: true })).toBeEnabled();
    await expect.soft(heading).toHaveCSS("text-align", "center");
    const headingBounds = await heading.boundingBox();
    const accountLabelBounds = await card.getByText("Account Email", { exact: true }).boundingBox();
    expect.soft(accountLabelBounds.y - headingBounds.y - headingBounds.height).toBeGreaterThanOrEqual(24);
    const dimensions = await card.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return { top: bounds.top, bottom: bounds.bottom, left: bounds.left, right: bounds.right, height: bounds.height,
        scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
        documentHeight: document.documentElement.scrollHeight, viewportHeight: innerHeight,
        navigationBottom: document.querySelector("#MainNavigation").getBoundingClientRect().bottom,
        footerTop: document.querySelector("footer").getBoundingClientRect().top };
    });
    expect(dimensions.documentHeight, JSON.stringify(dimensions)).toBeLessThanOrEqual(height);
    expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.clientHeight);
    expect(dimensions.top).toBeGreaterThanOrEqual(dimensions.navigationBottom);
    expect(dimensions.bottom).toBeLessThanOrEqual(dimensions.footerTop);
    expect(headingBounds.y - dimensions.top).toBeGreaterThanOrEqual(24);
    const registerBounds = await register.boundingBox();
    expect(dimensions.bottom - registerBounds.y - registerBounds.height).toBeGreaterThanOrEqual(24);
    for (const control of await card.locator("input, select, button").all()) {
      const bounds = await control.boundingBox();
      expect(bounds.x - dimensions.left).toBeGreaterThanOrEqual(24);
      expect(dimensions.right - bounds.x - bounds.width).toBeGreaterThanOrEqual(24);
      expect(bounds.y).toBeGreaterThanOrEqual(dimensions.top);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(dimensions.footerTop);
    }
    await enterMember(card);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`register-member-fit-${width}x${height}.png`), fullPage: true });
  });
}

test("account-holder registration requires valid details and opens the cart drawer without navigation", async ({ page }) => {
  const state = await fixture(page, { admin: false });
  await expect(page.getByRole("heading", { name: "Add Member Details", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /Register Member$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeDisabled();
  for (const label of ["First Name", "Last Name", "Member Email"]) await expect(page.getByLabel(label, { exact: true })).toHaveValue("");
  await enterMember(page);
  await page.getByLabel("First Name", { exact: true }).fill("   ");
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeDisabled();
  await page.getByLabel("First Name", { exact: true }).fill("New");
  await page.getByLabel("Member Email", { exact: true }).fill("invalid-email");
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeDisabled();
  await page.getByLabel("Member Email", { exact: true }).fill("person@invalid..example");
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeDisabled();
  await page.getByLabel("Member Email", { exact: true }).fill("person@example.test");
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeEnabled();
  let release;
  state.gate = new Promise((resolve) => { release = resolve; });
  await page.getByRole("button", { name: "Add Member", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await expect(page.getByRole("button", { name: "Saving...", exact: true })).toBeDisabled();
  await expect(drawer).toBeHidden();
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("New");
  await expect(page.getByLabel("Member Email", { exact: true })).toHaveValue("person@example.test");
  release();
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/\/registerMember$/);
  await expect(page.getByRole("heading", { name: "Your shopping cart", exact: true })).toHaveCount(0);
  await expect(drawer.getByRole("article")).toContainText("Senior membership");
  await expect(drawer.getByRole("article")).toContainText("$75.00");
  await drawer.getByRole("button", { name: "Close cart", exact: true }).click();
  await expect(drawer).toBeHidden();
  for (const label of ["First Name", "Last Name", "Member Email", "Age Group", "Membership Category"]) {
    await expect(page.getByLabel(label, { exact: true })).toHaveValue("");
  }
  await expect(page.getByLabel("Account Email", { exact: true })).toHaveValue(email);
  await expect(page.getByLabel("First Name", { exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Shopping cart, 1 item", exact: true })).toBeVisible();
  await page.goto(`/accountDashboard/${encodeURIComponent(email)}`);
  await expect(page.getByRole("heading", { name: "Member List", exact: true })).toBeVisible();
  const memberRow = page.getByRole("row").filter({ hasText: "person@example.test" });
  await expect(memberRow).toContainText("Senior");
  await expect(page.getByRole("cell", { name: "Inactive", exact: true })).toBeVisible();
  await expect(memberRow.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(memberRow.getByRole("link", { name: "Pay", exact: true })).toBeVisible();
  await expect(memberRow.getByRole("link", { name: "View Cart", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete", exact: true })).toHaveCSS("background-color", "rgb(255, 0, 0)");
  await expect(memberRow).not.toContainText("Remove this unpaid registration to change its details.");
  await memberRow.getByRole("link", { name: "Pay", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/accountDashboard/${encodeURIComponent(email)}/shoppingArea$`));
  await expect(page.getByRole("heading", { name: "Your shopping cart", exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toContainText("Senior membership");
  expect(state.writes).toHaveLength(1);
  expect(state.requests[0].csrf).toBe("test-csrf");
  expect(state.roles.map((role) => role.account_role)).toEqual(["Non-member"]);
});

test("the cleared registration form can add another member without changing the first cart item", async ({ page }) => {
  const state = await fixture(page, { admin: false });
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  for (const [index, name] of ["First", "Second"].entries()) {
    await enterMember(page);
    await page.getByLabel("First Name", { exact: true }).fill(name);
    await page.getByLabel("Member Email", { exact: true }).fill(`${name.toLowerCase()}@example.test`);
    await page.getByRole("button", { name: "Add Member", exact: true }).click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("article")).toHaveCount(index + 1);
    await expect(drawer.getByRole("article").first()).toContainText(`Membership fee for ${name} Person`);
    await expect(drawer.getByRole("article").first().getByRole("heading")).toBeInViewport();
    await drawer.getByRole("button", { name: "Close cart", exact: true }).click();
    await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("");
    await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeDisabled();
  }
  expect(state.members.map((member) => member.member_email)).toEqual(["first@example.test", "second@example.test"]);
  expect(state.lines.map((line) => [line.first_name, line.quantity])).toEqual([["First", 1], ["Second", 1]]);
  expect(state.writes).toHaveLength(2);
});

test("unpaid Member List deletion sends the cart version and removes both profile and badge count", async ({ page }) => {
  const state = await fixture(page, { admin: false });
  await enterMember(page);
  await page.getByRole("button", { name: "Add Member", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true })).toBeVisible();
  await page.goto(`/accountDashboard/${encodeURIComponent(email)}`);
  const row = page.getByRole("row").filter({ hasText: "person@example.test" });
  await expect(row.getByRole("link", { name: "Pay", exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete Member", exact: true });
  await expect(dialog).toContainText("membership fee will also be removed");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  expect(state.requests.at(-1)).toEqual({ method: "DELETE", csrf: "test-csrf", body: { cartVersion: 1 } });
  expect(state.members).toHaveLength(0); expect(state.lines).toHaveLength(0);
  await page.goto("/shoppingArea");
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
});

test("pending or paid inactive memberships disable edits and deletion including direct edit navigation", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  Object.assign(state.members[0], { membership_status: "inactive", can_edit: false, can_delete: false });
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await expect(row).toContainText("Inactive");
  await expect(row.getByRole("cell", { name: "2026-01-01", exact: true })).toBeVisible();
  for (const name of ["Edit", "Delete"]) await expect(row.getByRole("button", { name, exact: true })).toBeDisabled();
  await expect(row.getByRole("link", { name: "Pay", exact: true })).toHaveCount(0);
  await expect(row).not.toContainText("Pending or paid memberships cannot be changed or deleted.");
  await page.goto(`/accountDashboard/${encodeURIComponent(email)}/editMember/7`);
  await expect(page.getByRole("alert")).toContainText("Inactive member details cannot be edited");
  await expect(page.getByRole("button", { name: "Save Changes", exact: true })).toBeDisabled();
  expect(state.writes).toHaveLength(0);
});

test("administrator Member List shows inactive status without an enabled edit action", async ({ page }) => {
  const state = await fixture(page, { dashboard: true });
  Object.assign(state.members[0], { membership_status: "inactive", can_edit: false, can_delete: false });
  await page.goto("/adminDashboard/members");
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await expect(row).toContainText("Inactive");
  await expect(row.getByRole("cell", { name: "2026-01-01", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "Not paid", exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  await expect(row.getByRole("button", { name: "Delete", exact: true })).toBeEnabled();
  await expect(row).not.toContainText("Inactive details cannot be edited. The account holder can remove an unpaid registration from their cart.");
  expect(state.writes).toHaveLength(0);
});

test("administrator Member List refreshes its rows when requested", async ({ page }) => {
  const state = await fixture(page, { dashboard: true });
  await page.goto("/adminDashboard/members");
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await expect(row).toContainText("Existing");
  const refresh = page.getByRole("button", { name: "Refresh members", exact: true });
  await expect(refresh).toBeEnabled();
  const readsBeforeRefresh = state.memberReads;
  state.members[0].first_name = "Refreshed";
  await refresh.click();
  await expect(row).toContainText("Refreshed");
  expect(state.memberReads).toBe(readsBeforeRefresh + 1);
});

test("administrator Membership List filters rows by one or more assigned categories", async ({ page }) => {
  const state = await fixture(page, { dashboard: true });
  state.members.push({ id: 8, account_email: email, first_name: "Senior", last_name: "Member", age_group: "46-65",
    member_email: "senior@example.test", membership_category: "Senior", membership_date: "2026-02-01",
    membership_status: "active" });
  await page.goto("/adminDashboard/members");

  const filter = page.locator("#membership-category-filter-toggle");
  const filterCard = page.locator(".card").filter({ has: filter });
  await expect(filterCard).toBeVisible();
  const [cardWidth, listWidth] = await filterCard.evaluate((card) => [
    card.getBoundingClientRect().width, card.parentElement.getBoundingClientRect().width,
  ]);
  expect(cardWidth / listWidth).toBeCloseTo(0.2, 2);
  await expect(page.getByText("Select Categories", { exact: true })).toBeVisible();
  await expect(filter).toHaveText("All categories");
  await expect(page.getByRole("row")).toHaveCount(3);
  await filter.click();
  const categoryFilters = page.getByRole("group", { name: "Membership category filters", exact: true });
  const adult = categoryFilters.getByRole("checkbox", { name: "Adult", exact: true });
  const senior = categoryFilters.getByRole("checkbox", { name: "Senior", exact: true });
  await expect(categoryFilters.getByRole("checkbox", { name: "All categories", exact: true })).toBeVisible();
  await adult.check();
  await expect(filter).toHaveText("Adult");
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("existing@example.test")).toBeVisible();
  await expect(page.getByText("senior@example.test")).toHaveCount(0);
  await senior.check();
  await expect(filter).toHaveText("Adult, Senior");
  await expect(page.getByRole("row")).toHaveCount(3);
  await expect(page.getByText("senior@example.test")).toBeVisible();
  await adult.uncheck();
  await expect(filter).toHaveText("Senior");
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("existing@example.test")).toHaveCount(0);
  await expect(page.getByText("senior@example.test")).toBeVisible();
  await categoryFilters.getByRole("checkbox", { name: "All categories", exact: true }).check();
  await expect(filter).toHaveText("All categories");
  await expect(page.getByRole("row")).toHaveCount(3);
});

test("administrator Member List shows the amount paid for a membership", async ({ page }) => {
  const state = await fixture(page, { dashboard: true });
  state.members[0].membership_price_paid_cents = "12550";
  await page.goto("/adminDashboard/members");
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await expect(page.getByRole("columnheader", { name: "Category", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Purchase Date", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Price Paid", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "$125.50", exact: true })).toBeVisible();
});

test("administrator can confirm deletion of an inactive member", async ({ page }) => {
  const state = await fixture(page, { dashboard: true });
  Object.assign(state.members[0], { membership_status: "inactive", can_edit: false, can_delete: false });
  await page.goto("/adminDashboard/members");
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "Delete Member", exact: true });
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText("Existing Member");
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  expect(state.writes).toContainEqual({ path: "/auth/members/7", body: null });
});

test("uncertain registration preserves input and requests review without automatically repeating the write", async ({ page }) => {
  const state = await fixture(page, { admin: false });
  await enterMember(page); state.networkError = true;
  await page.getByRole("button", { name: "Add Member", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Review Member List and your cart before retrying");
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true })).toBeHidden();
  await expect(page.getByLabel("Member Email", { exact: true })).toHaveValue("person@example.test");
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("New");
  await expect(page.getByLabel("Membership Category", { exact: true })).toHaveValue("Senior");
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeEnabled();
  expect(state.writes).toHaveLength(1);
  await expect(page).toHaveURL(/registerMember$/);
});

test("an old-session registration response never navigates or restores its cart", async ({ page, context }) => {
  const state = await fixture(page, { admin: false });
  await enterMember(page);
  let release; state.gate = new Promise((resolve) => { release = resolve; });
  await page.getByRole("button", { name: "Add Member", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving...", exact: true })).toBeDisabled();
  await context.clearCookies();
  release();
  await expect(page.getByRole("alert").filter({ hasText: "Your session changed" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "Add Member", exact: true })).toBeDisabled();
  await expect(page).toHaveURL(/registerMember$/);
  expect(state.writes).toHaveLength(1);
});

test("resizing registration preserves entries and short screens can still reach errors and submit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const state = await fixture(page, { admin: false });
  await enterMember(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("New");
  await page.setViewportSize({ width: 390, height: 600 });
  const register = page.getByRole("button", { name: "Add Member", exact: true });
  await register.scrollIntoViewIfNeeded();
  const footer = await page.locator("footer").boundingBox(), button = await register.boundingBox();
  expect(button.y + button.height).toBeLessThanOrEqual(footer.y);
  state.error = "A member with this email address already exists.";
  await register.click();
  const error = page.getByRole("alert");
  await expect(error).toHaveText(state.error);
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true })).toBeHidden();
  await error.scrollIntoViewIfNeeded();
  const navigation = await page.locator("#MainNavigation").boundingBox(), alert = await error.boundingBox();
  expect(alert.y).toBeGreaterThanOrEqual(navigation.y + navigation.height);
  await expect(page.getByLabel("Member Email", { exact: true })).toHaveValue("person@example.test");
  state.error = "";
  await register.click();
  await expect(page.getByRole("dialog", { name: "Shopping cart", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/registerMember$/);
  expect(state.writes).toHaveLength(2);
});

test("admin account prefill can be retried and saved without changing the suggested details", async ({ page }) => {
  const state = await fixture(page, { accountError: true });
  await dismissRoleError(page, "Account details are temporarily unavailable.");
  await expect(page.getByLabel("Select Role Type:")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add Role", exact: true })).toBeDisabled();
  expect(state.writes).toHaveLength(0);
  state.accountError = false;
  await page.getByRole("button", { name: "Reload account details" }).click();
  const form = await openRegistration(page);
  await expect(form.getByLabel("First Name", { exact: true })).toHaveValue("Target");
  await expect(form.getByLabel("Last Name", { exact: true })).toHaveValue("Account");
  await expect(form.getByLabel("Member Email", { exact: true })).toHaveValue(email);
  await form.getByRole("button", { name: "Register", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Account Roles", exact: true })).toBeVisible();
  expect(state.writes).toEqual([{ path: "/account/registerMember", body: {
    account_email: email, first_name: "Target", last_name: "Account", age_group: "18-45", member_email: email, membership_category: "Adult",
  } }]);
});

test("registration options can be retried and the inline form fits a small viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const state = await fixture(page); state.lookupError = true;
  const form = await openRegistration(page);
  await dismissRoleError(page, "Member options are temporarily unavailable.");
  await expect(form.getByRole("button", { name: "Register", exact: true })).toBeDisabled();
  state.lookupError = false;
  await form.getByRole("button", { name: "Reload options" }).click();
  await enterMember(form);
  await expectCenteredMemberActions(form);
  const bounds = await form.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await form.screenshot({ path: "node_modules\\.cache\\member-registration-mobile.png" });
  const widths = await form.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth,
    fieldsetWidth: element.querySelector("fieldset").getBoundingClientRect().width }));
  expect(widths.scrollWidth, JSON.stringify(widths)).toBeLessThanOrEqual(widths.width);
  await form.getByRole("button", { name: "Register", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Account Roles", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(1);
});

test("account member Edit loads the saved profile and persists changes across reloads", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Edit Member", exact: true })).toBeVisible();
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("Existing");
  await expect(page.getByLabel("Last Name", { exact: true })).toHaveValue("Member");
  await expect(page.getByLabel("Member Email", { exact: true })).toHaveValue("existing@example.test");
  await expect(page.getByLabel("Account Email", { exact: true })).toHaveValue(email);
  await expect(page.getByLabel("Account Email", { exact: true })).toBeDisabled();
  await page.reload();
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("Existing");
  await enterMember(page);
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Member updated successfully.");
  expect(state.writes).toEqual([{ path: "/account/members/7", body: {
    first_name: "New", last_name: "Person", age_group: "46-65", member_email: "person@example.test", membership_category: "Senior",
  } }]);
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "person@example.test" });
  await expect(row.getByRole("cell", { name: "New", exact: true })).toBeVisible();
  await expect(row).toContainText("2026-01-01");
  await row.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("New");
  await expect(page.getByLabel("Membership Category", { exact: true })).toHaveValue("Senior");
});

test("cancelling member edits returns to the unchanged dashboard without a write", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await enterMember(page);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("cell", { name: "existing@example.test", exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

test("member edit failures preserve input and saving disables duplicate submission and cancellation", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await enterMember(page); state.error = "A member with this email address already exists.";
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(state.error);
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("New");
  expect(state.members[0].first_name).toBe("Existing");
  state.error = "";
  let finish; state.gate = new Promise((resolve) => { finish = resolve; });
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saving...", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
  finish();
  await expect(page.getByRole("status")).toHaveText("Member updated successfully.");
  expect(state.writes).toHaveLength(2);
});

test("member load errors block saving and allow a fresh read", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true }); state.memberReadError = true;
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Unable to load member. Please try again.");
  await expect(page.getByRole("button", { name: "Save Changes", exact: true })).toBeDisabled();
  state.memberReadError = false;
  await page.getByRole("button", { name: "Reload details", exact: true }).click();
  await expect(page.getByLabel("First Name", { exact: true })).toHaveValue("Existing");
  expect(state.writes).toHaveLength(0);
});

test("member Delete removes the selected record and it stays removed after reload", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  state.members.push({ ...state.members[0], id: 8, first_name: "Retained", member_email: "retained@example.test" });
  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "Delete Member", exact: true });
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText("Existing Member");
  await expect(confirmation).toContainText("existing@example.test");
  expect(state.writes).toHaveLength(0);
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(row).toHaveCount(0);
  await expect(page.getByText("Member deleted successfully.", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "retained@example.test", exact: true })).toBeVisible();
  expect(state.writes).toEqual([{ path: "/account/members/7", body: null }]);
  await page.reload();
  await expect(page.getByRole("cell", { name: "retained@example.test", exact: true })).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("failed member deletion keeps the row and retry waits for confirmed success", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  state.error = "This member is linked to a cart and cannot be deleted.";
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  const confirmation = page.getByRole("alertdialog", { name: "Delete Member", exact: true });
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(state.error);
  await expect(row).toBeVisible(); expect(state.members).toHaveLength(1);
  state.error = "";
  let finish; state.gate = new Promise((resolve) => { finish = resolve; });
  await row.getByRole("button", { name: "Delete", exact: true }).click();
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row.getByRole("button", { name: "Deleting...", exact: true })).toBeDisabled();
  await expect(row).toBeVisible();
  finish();
  await expect(row).toHaveCount(0);
  await expect(page.getByText("Member deleted successfully.", { exact: true })).toHaveCount(0);
  expect(state.writes).toHaveLength(2);
});

test("cancelling member deletion by button or Escape leaves the record unchanged", async ({ page }) => {
  const state = await fixture(page, { admin: false, dashboard: true });
  const row = page.getByRole("row").filter({ hasText: "existing@example.test" });
  const deleteButton = row.getByRole("button", { name: "Delete", exact: true });
  await deleteButton.click();
  const confirmation = page.getByRole("alertdialog", { name: "Delete Member", exact: true });
  await expect(confirmation.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(deleteButton).toBeFocused();
  expect(state.writes).toHaveLength(0);
  await deleteButton.click();
  await expect(confirmation).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirmation).toBeHidden();
  await expect(row).toBeVisible();
  expect(state.writes).toHaveLength(0); expect(state.members).toHaveLength(1);
});
