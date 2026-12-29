import { test, expect } from "@playwright/test";
import { expectActionIcon } from "./ActionIconAssertions.js";

const tables = [
  { path: "", endpoint: "adminRecords", row: { account_email: "admin@example.test" } },
  { path: "accounts", row: { first_name: "Test", last_name: "Account", account_email: "account@example.test" } },
  { path: "members", row: { first_name: "Test", last_name: "Member", member_email: "member@example.test", membership_status: "active" } },
  { path: "roleTypes", row: { role: "Member" } },
  { path: "ageGroups", row: { group: "18-45" } },
  { path: "membershipCategories", row: { category: "Adult" } },
  { path: "membershipPrices", row: { category: "Adult", price: 25 } },
  { path: "productTypes", row: { type: "Ticket" } },
  { path: "events", row: { page_title: "Test Event", url: "test_event", published: true } },
  { path: "pages", row: { page_title: "Test Page", url: "test_page" } },
];

async function mockAdmin(page, results) {
  await page.addInitScript(() => sessionStorage.setItem("loginSession", JSON.stringify({
    expiry: Math.floor(Date.now() / 1000) + 3600, roles: ["Administrator"],
  })));
  await page.route(/^https:\/\/(?:fonts\.(?:googleapis|gstatic)\.com|use\.fontawesome\.com)\//, (route) => route.abort());
  await page.route("http://localhost:3000/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/user/google/config" && route.request().method() === "GET") {
      return route.fulfill({ json: { enabled: false } });
    }
    if (path === "/user/mainMenu" && route.request().method() === "GET") {
      return route.fulfill({ json: { Status: true, Result: [] } });
    }
    if (route.request().method() !== "GET" || !Object.hasOwn(results, path)) {
      throw new Error(`Unexpected action button request: ${route.request().method()} ${path}`);
    }
    await route.fulfill({ json: { Status: true, Result: results[path] } });
  });
}

for (const { path, endpoint = path, row } of tables) {
  test(`${path || "admin home"} Edit actions are green and Delete actions are red`, async ({ page }) => {
    await mockAdmin(page, {
      [`/auth/${endpoint}`]: [{ id: 1, ...row }],
      "/auth/adminCount": [{ count: 1 }],
      "/auth/accountCount": [{ count: 1 }],
      "/auth/memberCount": [{ count: 1 }],
    });
    await page.goto(`/adminDashboard/${path}`);
    const table = page.getByRole("table");
    const edit = table.getByRole(path ? "link" : "button", { name: "Edit", exact: true });
    const remove = table.getByRole("button", { name: "Delete", exact: true });
    await expectActionIcon(edit, "pencil-square");
    await expectActionIcon(remove, "trash");
    await expect(edit).toHaveCSS("background-color", "rgb(25, 135, 84)");
    await expect(edit).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(remove).toHaveCSS("background-color", "rgb(255, 0, 0)");
    await expect(remove).toHaveCSS("color", "rgb(255, 255, 255)");
  });
}

for (const { name, color, hover, destination } of [
  { name: "Roles", color: "rgb(128, 96, 173)", hover: "rgb(109, 82, 147)", destination: "/adminDashboard/accountRoles/" },
  { name: "Dashboard", color: "rgb(173, 82, 120)", hover: "rgb(147, 70, 102)", destination: "/accountDashboard/" },
]) {
  test(`${name} buttons use their own color and preserve account navigation`, async ({ page }) => {
    const account = tables.find(({ path }) => path === "accounts").row;
    await mockAdmin(page, { "/auth/accounts": [{ id: 1, ...account }] });
    await page.goto("/adminDashboard/accounts");
    const button = page.getByRole("link", { name, exact: true });
    await expectActionIcon(button, name === "Roles" ? "shield-lock" : "speedometer2");
    await expect(button).toHaveCSS("background-color", color);
    await expect(button).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(button).toHaveAttribute("href", destination + account.account_email);
    await button.hover();
    await expect(button).toHaveCSS("background-color", hover);
    await button.focus();
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("color", "rgb(255, 255, 255)");
  });
}

for (const { path, row } of tables.filter(({ path }) => ["events", "pages"].includes(path))) {
  test(`${path} Copy actions are brown, including on hover`, async ({ page }) => {
    await mockAdmin(page, { [`/auth/${path}`]: [{ id: 1, ...row }] });
    await page.goto(`/adminDashboard/${path}`);
    const copy = page.getByRole(path === "events" ? "button" : "link", { name: "Copy", exact: true });
    await expectActionIcon(copy, "copy");
    await expectActionIcon(page.getByRole("link", { name: "View", exact: true }), "eye");
    await expect(copy).toHaveCSS("background-color", "rgb(121, 85, 72)");
    await expect(copy).toHaveCSS("color", "rgb(255, 255, 255)");
    await copy.hover();
    await expect(copy).toHaveCSS("background-color", "rgb(93, 64, 55)");
  });
}

test("Create Event matches Create Page colors and preserves the event creation route", async ({ page }) => {
  await mockAdmin(page, { "/auth/events": [], "/auth/pages": [] });
  await page.goto("/adminDashboard/pages");
  const createPage = page.getByRole("link", { name: "Create Page", exact: true });
  await expect(createPage).toBeVisible();
  await expectActionIcon(createPage, "plus-circle");
  const colors = await createPage.evaluate((element) => {
    const style = getComputedStyle(element);
    return { "background-color": style.backgroundColor, color: style.color, "border-top-color": style.borderTopColor };
  });

  await page.goto("/adminDashboard/events");
  const createEvent = page.getByRole("link", { name: "Create Event", exact: true });
  await expectActionIcon(createEvent, "plus-circle");
  await expect(createEvent).toHaveAttribute("href", "/adminDashboard/addEvent");
  for (const [property, color] of Object.entries(colors)) await expect(createEvent).toHaveCSS(property, color);
});

test("Account List filters accounts by one or more assigned roles", async ({ page }) => {
  const accounts = [
    { id: 1, first_name: "Admin", last_name: "Member", account_email: "admin@example.test",
      assigned_roles: "Administrator,Member" },
    { id: 2, first_name: "Regular", last_name: "Member", account_email: "member@example.test",
      assigned_roles: "Member" },
    { id: 3, first_name: "Event", last_name: "Volunteer", account_email: "volunteer@example.test",
      assigned_roles: "Volunteer" },
  ];
  await mockAdmin(page, { "/auth/accounts": accounts });
  await page.goto("/adminDashboard/accounts");

  const filter = page.locator("#account-role-filter-toggle");
  const filterCard = page.locator(".card").filter({ has: filter });
  await expect(filterCard).toBeVisible();
  const [cardWidth, listWidth] = await filterCard.evaluate((card) => [
    card.getBoundingClientRect().width, card.parentElement.getBoundingClientRect().width,
  ]);
  expect(cardWidth / listWidth).toBeCloseTo(0.2, 2);
  await expect(page.getByText("Select Roles", { exact: true })).toBeVisible();
  await expect(filter).toHaveText("All roles");
  await expect(page.getByRole("row")).toHaveCount(4);
  await filter.click();
  const roleFilters = page.getByRole("group", { name: "Account role filters", exact: true });
  const administrator = roleFilters.getByRole("checkbox", { name: "Administrator", exact: true });
  const volunteer = roleFilters.getByRole("checkbox", { name: "Volunteer", exact: true });
  await expect(roleFilters.getByRole("checkbox", { name: "All roles", exact: true })).toBeVisible();
  await administrator.check();
  await expect(filter).toHaveText("Administrator");
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("admin@example.test")).toBeVisible();
  await volunteer.check();
  await expect(filter).toHaveText("Administrator, Volunteer");
  await expect(page.getByRole("row")).toHaveCount(3);
  await expect(page.getByText("volunteer@example.test")).toBeVisible();
  await expect(page.getByText("member@example.test")).toHaveCount(0);
  await administrator.uncheck();
  await expect(filter).toHaveText("Volunteer");
  await expect(page.getByRole("row")).toHaveCount(2);
  await expect(page.getByText("admin@example.test")).toHaveCount(0);
  await expect(page.getByText("volunteer@example.test")).toBeVisible();
  await roleFilters.getByRole("checkbox", { name: "All roles", exact: true }).check();
  await expect(filter).toHaveText("All roles");
  await expect(page.getByRole("row")).toHaveCount(4);
});

test("Account Report shows the account count for each role type", async ({ page }) => {
  const roles = [
    { id: 1, role: "Administrator" },
    { id: 2, role: "Member" },
    { id: 3, role: "Volunteer" },
    { id: 4, role: "Non-member" },
    { id: 5, role: "Unused" },
  ];
  const accounts = [
    { id: 1, assigned_roles: "Administrator,Member" },
    { id: 2, assigned_roles: "Member" },
    { id: 3, assigned_roles: "Volunteer" },
    { id: 4, assigned_roles: "Non-member" },
    { id: 5, assigned_roles: "" },
  ];
  await mockAdmin(page, {
    "/auth/roleTypes": roles,
    "/auth/accounts": accounts,
    "/auth/adminRecords": [{ id: 1, account_email: "admin@example.test" }],
    "/auth/adminCount": [{ count: 1 }],
    "/auth/accountCount": [{ count: 5 }],
    "/auth/memberCount": [{ count: 0 }],
  });
  await page.goto("/adminDashboard");
  const homeCard = page.locator(".p-3.d-flex.justify-content-around.mt-3.text-white .w-25").first();
  await expect(homeCard).toBeVisible();
  const homeCardSize = await homeCard.evaluate((card) => ({
    width: card.getBoundingClientRect().width,
    height: card.getBoundingClientRect().height,
  }));
  await page.goto("/adminDashboard/accountReport");

  await expect(page.getByRole("heading", { name: "Account Report", exact: true })).toBeVisible();
  const rows = page.locator(".p-3.d-flex.gap-4.mt-3.text-white");
  await expect(rows).toHaveCount(2);
  const cards = rows.locator(".w-25");
  await expect(cards).toHaveCount(5);
  await expect(rows.nth(0).locator(".w-25")).toHaveCount(3);
  await expect(rows.nth(1).locator(".w-25")).toHaveCount(2);
  const accountCardLeft = await cards.first().evaluate((card) =>
    card.getBoundingClientRect().left - card.parentElement.getBoundingClientRect().left);
  expect(accountCardLeft).toBeCloseTo(16, 0);
  expect(await cards.locator("h4").allTextContents())
    .toEqual(["Accounts", "Administrators", "Members", "Volunteers", "Unused"]);
  const reportCardSize = await cards.first().evaluate((card) => ({
    width: card.getBoundingClientRect().width,
    height: card.getBoundingClientRect().height,
  }));
  expect(reportCardSize.width).toBeCloseTo(homeCardSize.width, 0);
  expect(reportCardSize.height).toBeCloseTo(homeCardSize.height, 0);

  for (const [role, count] of [
    ["Accounts", "1"], ["Administrators", "1"], ["Members", "2"], ["Volunteers", "1"], ["Unused", "0"],
  ]) {
    const card = cards
      .filter({ has: page.getByRole("heading", { name: role, exact: true }) });
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading", { name: "Total:", exact: true })).toBeVisible();
    await expect(card.getByRole("heading", { name: count, exact: true })).toBeVisible();
  }
});

test("Membership Report shows a total followed by counts for every membership category", async ({ page }) => {
  const categories = [
    { id: 1, category: "Adult" },
    { id: 2, category: "Senior" },
    { id: 3, category: "Youth" },
  ];
  const members = [
    { id: 1, membership_category: "Adult", membership_price_paid_cents: 1250 },
    { id: 2, membership_category: "Adult", membership_price_paid_cents: 500 },
    { id: 3, membership_category: "Senior", membership_price_paid_cents: 4500 },
    { id: 4, membership_category: "Adult", membership_price_paid_cents: null },
  ];
  await mockAdmin(page, { "/auth/membershipCategories": categories, "/auth/members": members });
  await page.goto("/adminDashboard/membershipReport");

  await expect(page.getByRole("heading", { name: "Membership Report", exact: true })).toBeVisible();
  const rows = page.locator(".p-3.d-flex.gap-4.mt-3.text-white");
  await expect(rows).toHaveCount(2);
  const cards = rows.locator(".w-25");
  await expect(cards).toHaveCount(4);
  await expect(rows.nth(0).locator(".w-25")).toHaveCount(3);
  await expect(rows.nth(1).locator(".w-25")).toHaveCount(1);
  const membershipCardLeft = await cards.first().evaluate((card) =>
    card.getBoundingClientRect().left - card.parentElement.getBoundingClientRect().left);
  expect(membershipCardLeft).toBeCloseTo(16, 0);
  expect(await cards.locator("h4").allTextContents()).toEqual(["Total", "Adult", "Senior", "Youth"]);

  for (const [title, label, count] of [
    ["Total", "Members:", "4 ($62.50)"], ["Adult", "Members:", "3 ($17.50)"],
    ["Senior", "Members:", "1 ($45.00)"], ["Youth", "Members:", "0 ($0.00)"],
  ]) {
    const card = cards.filter({ has: page.locator("h4").getByText(title, { exact: true }) });
    await expect(card.locator("h5").first()).toHaveText(label);
    await expect(card.locator("h5").last()).toHaveText(count);
  }
});

test("Product Type add controls are blue and retain their icons and route", async ({ page }) => {
  await mockAdmin(page, { "/auth/productTypes": [] });
  await page.goto("/adminDashboard/productTypes");
  const link = page.getByRole("link", { name: "Add Product Type", exact: true });
  await expect(link).toHaveCSS("background-color", "rgb(59, 113, 202)");
  await expectActionIcon(link, "plus-circle");
  await expect(link).toHaveAttribute("href", "/adminDashboard/addProductType");
  await link.click();
  const button = page.getByRole("button", { name: "Add Product Type", exact: true });
  await expect(button).toHaveCSS("background-color", "rgb(59, 113, 202)");
  await expect(button).toHaveCSS("color", "rgb(255, 255, 255)");
  await expectActionIcon(button, "plus-circle");
  await button.hover();
  await expect(button).toHaveCSS("background-color", "rgb(44, 90, 160)");
});

test("coupon Edit is green despite panel styling and still loads the selected coupon", async ({ page }) => {
  await mockAdmin(page, {
    "/auth/commerce/settings": { version: 1, fee_enabled: false, fee_basis_points: 0, fee_fixed_cents: 0, csrf: "test-csrf" },
    "/auth/commerce/coupons": { coupons: [{ id: 1, code: "WELCOME", kind: "percent", amount: 1000, active: true }], next: null },
  });
  await page.goto("/adminDashboard/commerce");
  const edit = page.getByRole("button", { name: "Edit WELCOME", exact: true });
  await expectActionIcon(edit, "pencil-square");
  await expect(edit).toHaveCSS("background-color", "rgb(25, 135, 84)");
  await expect(edit).toHaveCSS("color", "rgb(255, 255, 255)");
  await edit.click();
  await expect(page.getByLabel("Code", { exact: true })).toHaveValue("WELCOME");
});
