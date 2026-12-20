import { expect, test } from "@playwright/test";
import { commerceFixture } from "./CommerceFixtures.js";

const firstOrder = { id: "11111111-1111-4111-8111-111111111111", buyerName: "Test Buyer",
  buyerEmail: "buyer@example.invalid", status: "paid", total: 1250, currency: "USD",
  createdAt: "2026-01-03T10:10:00.123456Z", eventNames: ["First event", "Second event"],
  eventProducts: [{ id: 1, eventId: 101, eventName: "First event", productName: "Admission", eventDate: "2026-04-01",
    quantity: 2, totalCents: 1250 }] };
const events = [{ id: 101, name: "First event" }, { id: 102, name: "Second event" }];

async function fixture(page) {
  await commerceFixture(page, { access: "buyer" });
  const state = { reads: 0, order: firstOrder, requests: [] };
  await page.route("http://localhost:3000/auth/commerce/orders**", async (route) => {
    const url = new URL(route.request().url());
    expect(route.request().method()).toBe("GET");
    expect([...url.searchParams.keys()].every((key) => ["limit", "cursor", "eventIds"].includes(key))).toBeTruthy();
    state.reads++;
    const eventIds = url.searchParams.get("eventIds");
    state.requests.push({ cursor: url.searchParams.get("cursor"), eventIds });
    const older = url.searchParams.get("cursor") === "older";
    const selectedIds = eventIds?.split(",") || [];
    const filteredOrder = { ...firstOrder, eventProducts: [
      ...(selectedIds.includes("101") ? firstOrder.eventProducts : []),
      ...(selectedIds.includes("102") ? [{ id: 3, eventId: 102, eventName: "Second event",
        productName: "Workshop ticket", eventDate: "2026-05-01", quantity: 1, totalCents: 500 }] : []),
    ] };
    return route.fulfill({ json: { Status: true, Result: {
      orders: eventIds ? [filteredOrder] : older ? [{ ...firstOrder, id: "older", buyerName: "Another Buyer", buyerEmail: "another@example.invalid",
        status: "completed", total: 0, eventNames: [], eventProducts: [{ id: 2, eventName: "Workshop",
          productName: "Workshop ticket", eventDate: "2026-05-01", quantity: 1, totalCents: 0 }] }] : [state.order],
      events,
      next: older ? null : "older",
    } } });
  });
  return state;
}

test("admin menu opens the Event Order List with event products, refresh and paging", async ({ page }) => {
  const state = await fixture(page);
  await page.goto("/adminDashboard/orders");

  const menuItem = page.locator('a[href="/adminDashboard/orders"]').filter({ hasText: "Event Order List" });
  await expect(menuItem).toHaveAttribute("href", "/adminDashboard/orders");
  await expect(page.getByRole("heading", { name: "Event Order List", exact: true })).toBeVisible();
  const sidebar = page.locator(".row.flex-nowrap > .col-auto").first();
  const header = page.locator(".p-2.d-flex.justify-content-center.shadow.text-white").first();
  await expect(sidebar).toHaveCSS("box-shadow", await header.evaluate((element) => getComputedStyle(element).boxShadow));
  await expect(page.locator('a[href="/adminDashboard/accountReport"]').filter({ hasText: "Account Report" })).toBeVisible();
  await expect(page.locator('a[href="/adminDashboard/membershipReport"]').filter({ hasText: "Membership Report" })).toBeVisible();
  await expect(page.locator('a[href="/adminDashboard/eventOrderReport"]').filter({ hasText: "Event Order Report" })).toBeVisible();
  const eventFilter = page.locator("#event-order-filter-toggle");
  const filterCard = page.locator(".card").filter({ has: eventFilter });
  await expect(filterCard).toBeVisible();
  const [cardWidth, listWidth] = await filterCard.evaluate((card) => [
    card.getBoundingClientRect().width, card.parentElement.getBoundingClientRect().width,
  ]);
  expect(cardWidth / listWidth).toBeCloseTo(0.2, 2);
  await expect(page.getByText("Select Event", { exact: true })).toBeVisible();
  await expect(eventFilter).toHaveText("All events");

  const row = page.getByRole("row").filter({ hasText: firstOrder.id });
  await expect(row).toContainText("Test Buyer");
  await expect(row).toContainText("buyer@example.invalid");
  await expect(row.getByRole("cell", { name: "First event", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "Admission", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "2026-04-01", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "2", exact: true })).toBeVisible();
  await expect(row.getByRole("cell", { name: "Paid", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Unit Price", exact: true })).toHaveCount(0);
  await expect(row.getByRole("cell", { name: "$12.50 USD", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh orders", exact: true })).toBeEnabled();
  const leftOffset = await eventFilter.evaluate((button) => Math.round(button.getBoundingClientRect().left -
    button.closest(".mt-3").querySelector("table").getBoundingClientRect().left));
  expect(leftOffset).toBe(9);

  await page.getByRole("button", { name: "Older orders", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "another@example.invalid" })).toContainText("Completed");

  await eventFilter.click();
  const filters = page.getByRole("group", { name: "Event filters", exact: true });
  const firstEvent = filters.getByRole("checkbox", { name: "First event", exact: true });
  const secondEvent = filters.getByRole("checkbox", { name: "Second event", exact: true });
  await expect(firstEvent).toBeVisible();
  await expect(secondEvent).toBeVisible();
  const [optionColor, menuColor] = await page.evaluate(() => [
    getComputedStyle(document.querySelector("#event-order-filter-menu span")).color,
    getComputedStyle(document.querySelector("#event-order-filter-menu")).backgroundColor,
  ]);
  expect(optionColor).not.toBe(menuColor);
  const [buttonStyle, optionStyle] = await page.evaluate(() => [
    getComputedStyle(document.querySelector("#event-order-filter-toggle")),
    getComputedStyle(document.querySelector("#event-order-filter-menu span")),
  ]);
  expect(buttonStyle.color).toBe("rgb(255, 255, 255)");
  expect(buttonStyle.fontSize).toBe(optionStyle.fontSize);
  await firstEvent.check();
  await expect(eventFilter).toHaveText("First event");
  const filteredRow = page.getByRole("row").filter({ hasText: firstOrder.id });
  await expect(filteredRow.getByRole("cell", { name: "First event", exact: true })).toBeVisible();
  expect(state.requests.at(-1)).toEqual({ cursor: null, eventIds: "101" });
  await secondEvent.check();
  await expect(eventFilter).toHaveText("First event, Second event");
  await expect(filteredRow.getByRole("cell", { name: "First event", exact: true })).toBeVisible();
  await expect(filteredRow.getByRole("cell", { name: "Second event", exact: true })).toBeVisible();
  expect(state.requests.at(-1)).toEqual({ cursor: null, eventIds: "101,102" });
  await firstEvent.uncheck();
  await expect(eventFilter).toHaveText("Second event");
  await expect(filteredRow.getByRole("cell", { name: "Second event", exact: true })).toBeVisible();
  await expect(filteredRow.getByRole("cell", { name: "Workshop ticket", exact: true })).toBeVisible();
  await expect(filteredRow.getByRole("cell", { name: "First event", exact: true })).toHaveCount(0);
  expect(state.requests.at(-1)).toEqual({ cursor: null, eventIds: "102" });
  await filters.getByRole("checkbox", { name: "All events", exact: true }).check();
  await expect(eventFilter).toHaveText("All events");
  await expect(row).toBeVisible();
  expect(state.requests.at(-1)).toEqual({ cursor: null, eventIds: null });

  await page.getByRole("button", { name: "Older orders", exact: true }).click();
  await expect(page.getByRole("row").filter({ hasText: "another@example.invalid" })).toContainText("Completed");
  await page.getByRole("button", { name: "Newer orders", exact: true }).click();
  await expect(row).toBeVisible();

  state.order = { ...firstOrder, eventProducts: firstOrder.eventProducts.map((product) => ({
    ...product, totalCents: 1800,
  })) };
  const readsBeforeRefresh = state.reads;
  await page.getByRole("button", { name: "Refresh orders", exact: true }).click();
  await expect(row.getByRole("cell", { name: "$18.00 USD", exact: true })).toBeVisible();
  expect(state.reads).toBe(readsBeforeRefresh + 1);
});

test("Event Order Report summarizes settled products by type and filters by event", async ({ page }) => {
  await commerceFixture(page, { access: "buyer" });
  const requests = [];
  const events = [{ id: 101, name: "First event" }, { id: 102, name: "Second event" }];
  const orders = [
    { id: "paid", status: "paid", eventProducts: [
      { id: 1, eventId: 101, productType: "Admission", quantity: 2, totalCents: 2500 },
      { id: 2, eventId: 102, productType: "Merchandise", quantity: 1, totalCents: 1000 },
    ] },
    { id: "pending", status: "creating_payment", eventProducts: [
      { id: 3, eventId: 101, productType: "Admission", quantity: 9, totalCents: 9999 },
    ] },
    { id: "free", status: "completed", eventProducts: [
      { id: 4, eventId: 101, productType: "Admission", quantity: 1, totalCents: 0 },
    ] },
  ];
  await page.route("http://localhost:3000/auth/productTypes", (route) =>
    route.fulfill({ json: { Status: true, Result: [{ id: 1, type: "Admission" }, { id: 2, type: "Merchandise" }, { id: 3, type: "Unused" }] } }));
  await page.route("http://localhost:3000/auth/commerce/orders**", async (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get("cursor");
    const eventIds = url.searchParams.get("eventIds");
    requests.push({ cursor, eventIds });
    const selectedIds = eventIds?.split(",") || [];
    const matchingOrders = orders.map((order) => ({
      ...order,
      eventProducts: order.eventProducts.filter((product) =>
        selectedIds.length === 0 || selectedIds.includes(String(product.eventId))),
    })).filter((order) => order.eventProducts.length > 0);
    const pageOrders = cursor === "older" ? matchingOrders.slice(2) : matchingOrders.slice(0, 2);
    const next = cursor || eventIds === "102" ? null : "older";
    await route.fulfill({ json: { Status: true, Result: { orders: pageOrders, events, next } } });
  });
  await page.goto("/adminDashboard/eventOrderReport");

  await expect(page.getByRole("heading", { name: "Event Order Report", exact: true })).toBeVisible();
  const filter = page.locator("#event-order-report-filter-toggle");
  await expect(page.getByText("Select Event", { exact: true })).toBeVisible();
  await expect(filter).toHaveText("All events");
  const cards = page.locator(".p-3.d-flex.gap-4.text-white .w-25");
  await expect(cards).toHaveCount(4);
  const filterCard = page.locator(".card").filter({ has: filter });
  const filterLeft = await filterCard.evaluate((card) => card.getBoundingClientRect().left);
  const firstSummaryCardLeft = await cards.first().evaluate((card) => card.getBoundingClientRect().left);
  expect(firstSummaryCardLeft).toBeCloseTo(filterLeft, 0);
  const verticalGap = await page.evaluate(() => {
    const filterBottom = document.querySelector(".card").getBoundingClientRect().bottom;
    const firstCardTop = document.querySelector(".p-3.d-flex.gap-4.text-white .w-25").getBoundingClientRect().top;
    return firstCardTop - filterBottom;
  });
  expect(verticalGap).toBeLessThan(24);

  for (const [title, units] of [
    ["Total", "4 ($35.00)"], ["Admission", "3 ($25.00)"], ["Merchandise", "1 ($10.00)"], ["Unused", "0 ($0.00)"],
  ]) {
    const card = cards.filter({ has: page.locator("h4").getByText(title, { exact: true }) });
    await expect(card.locator("h5").last()).toHaveText(units);
  }
  expect(requests).toContainEqual({ cursor: "older", eventIds: null });

  await filter.click();
  const eventFilters = page.getByRole("group", { name: "Event report filters", exact: true });
  await eventFilters.getByRole("checkbox", { name: "First event", exact: true }).check();
  await expect(filter).toHaveText("First event");
  const filteredTotal = cards.filter({ has: page.locator("h4").getByText("Total", { exact: true }) });
  await expect(filteredTotal.locator("h5").last()).toHaveText("3 ($25.00)");
  expect(requests).toContainEqual({ cursor: null, eventIds: "101" });

  await eventFilters.getByRole("checkbox", { name: "Second event", exact: true }).check();
  await expect(filter).toHaveText("First event, Second event");
  await expect(filteredTotal.locator("h5").last()).toHaveText("4 ($35.00)");
  expect(requests).toContainEqual({ cursor: null, eventIds: "101,102" });
});

test("Admin report routes stay separate from list pages", async ({ page }) => {
  await fixture(page);
  const reportResults = {
    "/auth/roleTypes": [],
    "/auth/accounts": [],
    "/auth/membershipCategories": [],
    "/auth/members": [],
    "/auth/productTypes": [],
  };
  for (const [path, result] of Object.entries(reportResults)) {
    await page.route(`http://localhost:3000${path}`, (route) =>
      route.fulfill({ json: { Status: true, Result: result } }));
  }
  await page.route("http://localhost:3000/auth/commerce/orders**", (route) =>
    route.fulfill({ json: { Status: true, Result: { orders: [], events: [], next: null } } }));
  const reportPages = [
    { label: "Account Report", path: "/adminDashboard/accountReport" },
    { label: "Membership Report", path: "/adminDashboard/membershipReport" },
    { label: "Event Order Report", path: "/adminDashboard/eventOrderReport" },
  ];

  await page.goto("/adminDashboard/orders");
  for (const { label, path } of reportPages) {
    const reportLink = page.locator(`a[href="${path}"]`).filter({ hasText: label });
    await expect(reportLink).toBeVisible();
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator("table")).toHaveCount(0);
    await expect(page.locator("#account-role-filter-toggle, #membership-category-filter-toggle, #event-order-filter-toggle"))
      .toHaveCount(0);
  }
});
