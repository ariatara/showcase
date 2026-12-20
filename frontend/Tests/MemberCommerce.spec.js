import { test, expect } from "@playwright/test";
import { commerceFixture } from "./CommerceFixtures.js";
import { expectActionIcon } from "./ActionIconAssertions.js";

test("each membership has one item without quantity display through the drawer, cart and checkout", async ({ page }) => {
  const state = await commerceFixture(page, { access: "nonmember" });
  state.lines = [
    { id: 1, product_kind: "membership", membership_price_id: 3, member_id: 103, name: "Senior membership",
      first_name: "New", last_name: "Person", membership_category: "Senior", quantity: 1, unit_cents: 7500, issue: "", removable: true },
    { id: 2, product_kind: "non-member", non_member_product_id: 201, name: "Guest ticket", event_title: "First event",
      event_url: "gallery_event", quantity: 2, unit_cents: 2000, issue: "" },
    { id: 3, product_kind: "membership", membership_price_id: 3, member_id: 104, name: "Senior membership",
      first_name: "Another", last_name: "Person", membership_category: "Senior", quantity: 1, unit_cents: 7500, issue: "", removable: true },
  ];
  await page.goto("/shoppingArea");
  await expect(page.getByRole("heading", { name: "Memberships", exact: true })).toBeVisible();
  const fee = page.getByRole("article").filter({ hasText: "Membership fee for New Person" });
  await expect(page.getByRole("article").filter({ hasText: "Senior membership" })).toHaveCount(2);
  await expect(fee.getByText("Membership fee for New Person", { exact: true })).toBeVisible();
  await expect(fee.getByText("Category: Senior")).toBeVisible();
  await expect(fee.getByRole("spinbutton")).toHaveCount(0);
  await expect(fee.getByRole("button", { name: "Update", exact: true })).toHaveCount(0);
  await expect(fee.getByRole("img")).toHaveCount(0);
  await expect(fee).not.toContainText("Event unavailable");
  await expect(fee).not.toContainText(/Quantity|\beach\b/);
  await expect(page.getByRole("article").filter({ hasText: "Another Person" })).not.toContainText(/Quantity|\beach\b/);
  await expect(page.getByRole("spinbutton", { name: "Quantity for Guest ticket" })).toHaveValue("2");
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole("button", { name: "Shopping cart, 4 items", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await expect(drawer).toBeVisible();
  const fees = drawer.getByRole("article").filter({ hasText: "Senior membership" });
  await expect(fees).toHaveCount(2);
  for (const item of await fees.all()) {
    await expect(item).not.toContainText(/Quantity|\beach\b/);
    await expect(item.getByRole("spinbutton")).toHaveCount(0);
  }
  await drawer.getByRole("button", { name: "Checkout", exact: true }).click();
  for (const name of ["New Person", "Another Person"]) {
    const item = page.getByRole("article").filter({ hasText: `Membership fee for ${name}` });
    await expect(item.getByText("Category: Senior")).toBeVisible();
    await expect(item.getByText("Line total: $75.00")).toBeVisible();
    await expect(item).not.toContainText(/Quantity|\beach\b|No image/);
  }
  await expect(page.getByText("Quantity 2", { exact: true })).toBeVisible();
  await expect(page.getByText("Membership fees cannot be discounted.")).toBeVisible();
  await expect(page.getByLabel("Coupon code")).toHaveCount(0);
  await expect(page.getByText("Coupon discount")).toHaveCount(0);
  await expect(page.getByText("Total (USD)", { exact: true }).locator("+ dd")).toHaveText("$190.00");
  await page.getByRole("button", { name: "Complete Payment" }).click();
  await expect(page.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Sale QR code/ })).toBeVisible();
  await expect(page.getByText("Membership remains inactive. Activation is not available yet.")).toBeVisible();
  for (const name of ["New Person", "Another Person"]) await expect(page.getByText(`For ${name}`, { exact: true }).locator("..")).not.toContainText("Quantity");
  const membershipItems = Object.values(state.orders)[0].items.filter((item) => item.product_kind === "membership");
  expect(membershipItems.map((item) => [item.memberName, item.quantity])).toEqual([["New Person", 1], ["Another Person", 1]]);
  expect(state.lines).toHaveLength(0);
});

test("a pending membership fee has fixed quantity and cannot be removed", async ({ page }) => {
  const state = await commerceFixture(page, { access: "nonmember" });
  state.lines = [{ id: 1, product_kind: "membership", membership_price_id: 1, member_id: 103, name: "Adult membership",
    first_name: "New", last_name: "Person", membership_category: "Adult", quantity: 1, unit_cents: 10000, issue: "", removable: false }];
  await page.goto("/shoppingArea");
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toBeDisabled();
  await expect(page.getByText(/pending or completed payment/)).toBeVisible();
  expect(state.writes).toHaveLength(0);
});

for (const height of [600, 900]) test(`newest cart entries lead their groups and remain visible when the drawer reopens at ${height}px`, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height });
  const state = await commerceFixture(page);
  state.lines = [
    { id: 1, product_kind: "member", product_id: 102, member_id: 101, name: "Older member ticket", event_title: "Member event", event_url: "member-event", first_name: "Test", last_name: "Member" },
    { id: 6, product_kind: "membership", membership_price_id: 1, member_id: 104, name: "Newest membership", first_name: "Newest", last_name: "Person", membership_category: "Adult" },
    { id: 3, product_kind: "non-member", non_member_product_id: 202, name: "Older public ticket", event_title: "Public event", event_url: "public-event" },
    { id: 2, product_kind: "membership", membership_price_id: 3, member_id: 103, name: "Older membership", first_name: "Older", last_name: "Person", membership_category: "Senior" },
    { id: 5, product_kind: "non-member", non_member_product_id: 201, name: "Newest public ticket", event_title: "Public event", event_url: "public-event" },
    { id: 4, product_kind: "member", product_id: 101, member_id: 101, name: "Newest member ticket", event_title: "Member event", event_url: "member-event", first_name: "Test", last_name: "Member" },
  ].map((line) => ({ ...line, quantity: 1, unit_cents: 500, issue: "", removable: true }));
  const order = ["Newest membership", "Older membership", "Newest public ticket", "Older public ticket", "Newest member ticket", "Older member ticket"];
  await page.goto("/shoppingArea");
  await expect(page.getByRole("article").getByRole("heading")).toHaveText(order);
  await expect(page.getByRole("region", { name: "Memberships", exact: true }).getByRole("article")).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole("article").getByRole("heading")).toHaveText(order);
  await page.getByRole("button", { name: /^Shopping cart,/ }).click();
  const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
  await expect(drawer.getByRole("article").getByRole("heading")).toHaveText(order);
  const scrolled = await drawer.evaluate((dialog) => {
    const groups = dialog.querySelector("article").closest("section").parentElement;
    groups.scrollTop = groups.scrollHeight;
    dialog.scrollTop = dialog.scrollHeight;
    return Math.max(groups.scrollTop, dialog.scrollTop);
  });
  expect(scrolled).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  state.lines.push({ ...state.lines[4], id: 7, non_member_product_id: 203, name: "Just added ticket" }); state.version++;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("button", { name: "Shopping cart, 7 items", exact: true }).click();
  await expect(drawer.getByRole("article").first().getByRole("heading")).toHaveText("Just added ticket");
  await expect(drawer.getByRole("article").first().getByRole("heading")).toBeInViewport();
  expect(state.lines.map((line) => line.id)).toEqual([1, 6, 3, 2, 5, 4, 7]);
});

test("a product changed to a draft has no misleading zero price and can be removed from the cart", async ({ page }) => {
  const state = await commerceFixture(page);
  state.lines = [{ id: 1, product_id: 101, member_id: 101, name: null, event_title: "First event", event_url: "gallery_event",
    first_name: "Test", last_name: "Member", quantity: 1, unit_cents: null, issue: "Product is no longer available.", changed: true }];
  await page.goto("/shoppingArea");
  await expect(page.getByRole("heading", { name: "Incomplete product", exact: true })).toBeVisible();
  await expect(page.getByText(/Price unavailable/)).toBeVisible();
  await expect(page.getByText("$0.00", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Checkout", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
});

for (const access of ["guest", "nonmember"]) test(`${access} cannot see member products or prices`, async ({ page }) => {
  const state = await commerceFixture(page, { access });
  await page.goto("/events/gallery_event");
  await expect(page.getByRole("tab", { name: "Non-Member Products", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Guest ticket", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Member Products", exact: true })).toHaveCount(0);
  expect(state.catalogReads).toBe(0);
  if (access === "guest") await expect(page.getByRole("button", { name: "Add to Cart" })).toHaveCount(0);
});

test("an existing multi-event member cart still reaches an authoritative confirmation", async ({ page }, testInfo) => {
  const state = await commerceFixture(page);
  state.lines = ["First", "Second"].map((label, index) => ({ id: index + 1, product_id: 101 + index, member_id: 101,
    name: `${label} ticket`, event_title: `${label} event`, event_url: index ? "second" : "gallery_event",
    first_name: "Test", last_name: "Member", quantity: 1, unit_cents: index ? 2000 : 1025, issue: "", available: 5 }));
  await page.goto("/shoppingArea");
  await expect(page.getByRole("heading", { name: "First event", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Second event", exact: true })).toBeVisible();
  await expectActionIcon(page.getByRole("button", { name: "Update", exact: true }).first(), "floppy");
  await expectActionIcon(page.getByRole("button", { name: "Remove", exact: true }).first(), "trash");
  const checkout = page.getByRole("button", { name: "Checkout", exact: true });
  await expectActionIcon(checkout, "credit-card");
  await expect(checkout).toHaveAttribute("type", "button");
  await expect(checkout).toHaveCSS("background-color", "rgb(255, 180, 135)");
  await expect(page.getByRole("link", { name: "Review checkout" })).toHaveCount(0);
  const headingContrast = await page.getByRole("heading", { name: "Your shopping cart" }).evaluate((heading) => {
    const luminance = (rgb) => rgb.map((value) => value / 255).map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const color = getComputedStyle(heading).color.match(/[\d.]+/g).map(Number);
    const background = getComputedStyle(heading.closest("main")).backgroundColor.match(/[\d.]+/g).map(Number);
    const foregroundLight = luminance(color.slice(0, 3));
    const backgroundLight = luminance(background[3] === 0 ? [255, 255, 255] : background.slice(0, 3));
    return (Math.max(foregroundLight, backgroundLight) + 0.05) / (Math.min(foregroundLight, backgroundLight) + 0.05);
  });

  expect(headingContrast).toBeGreaterThanOrEqual(4.5);
  const cartGeometry = await page.locator("main").evaluate((main) => {
    const title = main.querySelector("h1").getBoundingClientRect();
    const lines = [...main.querySelectorAll("article")];
    const groups = lines.map((line) => line.closest("section"));
    return {
      leadingGap: main.querySelector("h2").getBoundingClientRect().top - title.bottom,
      groupGap: groups[1].querySelector("h2").getBoundingClientRect().top - lines[0].getBoundingClientRect().bottom,
      heights: lines.map((line) => line.getBoundingClientRect().height),
      padding: groups.map((group) => [getComputedStyle(group).paddingTop, getComputedStyle(group).paddingBottom]),
    };
  });
  expect(cartGeometry.leadingGap).toBeGreaterThanOrEqual(0);
  expect(cartGeometry.leadingGap).toBeLessThanOrEqual(40);
  expect(cartGeometry.groupGap).toBeGreaterThanOrEqual(16);
  expect(cartGeometry.groupGap).toBeLessThanOrEqual(40);
  expect(cartGeometry.heights.every((height) => height <= 280)).toBe(true);
  expect(cartGeometry.padding).toEqual([["0px", "0px"], ["0px", "0px"]]);
  await page.screenshot({ path: testInfo.outputPath("multi-event-cart.png"), fullPage: true });
  await checkout.press("Enter");
  await expect(page).toHaveURL(/\/shoppingCheckout$/);
  await expect(page.getByText("$30.25", { exact: true })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("checkout.png"), fullPage: true });
  await expectActionIcon(page.getByRole("button", { name: "Complete Payment" }), "credit-card");
  await expectActionIcon(page.getByRole("button", { name: "Back To Cart" }), "arrow-left");
  await page.getByRole("button", { name: "Complete Payment" }).click();
  await expect(page.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("confirmation.png"), fullPage: true });
  expect(state.captures).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();
});

for (const longTitle of [false, true]) test(`full Cart Summary aligns with the first item with ${longTitle ? "wrapped" : "short"} event names`, async ({ page }) => {
  const state = await commerceFixture(page);
  const firstTitle = longTitle ? "Community celebration with a long event name that wraps across multiple lines in the shopping cart" : "First event";
  state.lines = [firstTitle, "Second event"].map((event_title, index) => ({ id: 2 - index, product_kind: "non-member",
    non_member_product_id: 201 + index, name: `Admission ${index + 1}`, event_title,
    event_url: index ? "second" : "gallery_event", quantity: 1, unit_cents: 500, issue: "" }));
  await page.goto("/shoppingArea");
  const summary = page.getByRole("complementary", { name: "Cart Summary", exact: true });
  await expect(summary.getByRole("heading", { name: "Cart Summary", exact: true })).toBeVisible();
  const expectAligned = async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(async () => {
      const first = await page.getByRole("article").first().boundingBox();
      const box = await summary.boundingBox();
      return Math.abs(first.y - box.y);
    }).toBeLessThanOrEqual(1);
  };
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 950 });
    await page.evaluate(() => window.scrollTo(0, 0));
    if (width > 900) {
      await expectAligned();
      const item = await page.getByRole("article").first().boundingBox(), box = await summary.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(item.x + item.width);
      if (longTitle && width === 1024) {
        const heading = page.getByRole("heading", { name: firstTitle, exact: true });
        expect(await heading.evaluate((node) => node.getBoundingClientRect().height > parseFloat(getComputedStyle(node).lineHeight))).toBe(true);
      }
    } else {
      const last = await page.getByRole("article").last().boundingBox(), box = await summary.boundingBox();
      expect(box.y - last.y - last.height).toBeGreaterThanOrEqual(24);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.getByRole("article").first().getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expectAligned();
  await page.getByRole("article").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("Your cart is empty.")).toBeVisible();
  await expect(summary).toBeVisible();
});

test("checkout shows the cart's event details and quoted prices without editing controls", async ({ page }) => {
  const state = await commerceFixture(page);
  state.lines = [
    { id: 1, product_kind: "member", name: "Member admission", image_name: "portrait.png", first_name: "Test",
      last_name: "Member", event_title: "First event", event_date: "2026-04-01", quantity: 2, unit_cents: 1025 },
    { id: 2, product_kind: "non-member", name: "Guest admission", event_title: "Second event",
      event_date: "2026-04-02", quantity: 3, unit_cents: 500 },
  ];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/shoppingCheckout");
  const member = page.getByRole("article").filter({ hasText: "Member admission" });
  const guest = page.getByRole("article").filter({ hasText: "Guest admission" });
  await expect(member.getByRole("img", { name: "Member admission" })).toBeVisible();
  await expect(member.getByText("Member product for Test Member")).toBeVisible();
  await expect(member.getByText("First event: Wednesday, April 1, 2026")).toBeVisible();
  await expect(member.getByText("$10.25 each")).toBeVisible();
  await expect(member.getByText("Quantity 2")).toBeVisible();
  await expect(member.getByText("Line total: $20.50")).toBeVisible();
  await expect(guest.getByText("No image")).toBeVisible();
  await expect(guest.getByText("Non-member product for Test Buyer")).toBeVisible();
  await expect(guest.getByText("Second event: Thursday, April 2, 2026")).toBeVisible();
  await expect(guest.getByText("Line total: $15.00")).toBeVisible();
  await expect(page.getByRole("article").locator("button, input")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Review total|Refresh total/i })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  state.lines[0].unit_cents = 1200;
  state.version++;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("alert")).toContainText("Your cart changed");
  await expect(page.getByRole("button", { name: "Complete Payment" })).toHaveCount(0);
  await page.getByRole("button", { name: "Refresh total" }).click();
  await expect(member.getByText("Line total: $24.00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh total" })).toHaveCount(0);
});

test("mixed cart lines retain recipients, pictures and authoritative totals through edits", async ({ page }) => {
    const state = await commerceFixture(page);
    state.lines = [
      { id: 1, product_kind: "member", product_id: 101, member_id: 101, name: "Member admission", image_name: "portrait.png",
        event_title: "First event", event_url: "gallery_event", first_name: "Test", last_name: "Member", quantity: 2, unit_cents: 1025, issue: "" },
      { id: 2, product_kind: "non-member", non_member_product_id: 101, product_id: null, member_id: null, name: "Guest admission",
        image_name: "guest.png", event_title: "Second event", event_url: "second", quantity: 3, unit_cents: 500, issue: "" },
    ];
    await page.goto("/shoppingArea");
    const member = page.getByRole("article").filter({ hasText: "Member admission" });
    const guest = page.getByRole("article").filter({ hasText: "Guest admission" });
    await expect(member.getByRole("img", { name: "Member admission" })).toBeVisible();
    await expect(member.getByText("Member product for Test Member", { exact: true })).toBeVisible();
    await expect(guest.getByText("Non-member product for Test Buyer", { exact: true })).toBeVisible();
    await expect(guest).not.toContainText("for Test Member");
    await expect(page.getByRole("complementary", { name: "Cart Summary" })).toContainText("$35.50");
    await member.getByLabel("Quantity for Member admission").fill("1");
    await member.getByRole("button", { name: "Update", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Cart Summary" })).toContainText("$25.25");
    await guest.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(guest).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Cart Summary" })).toContainText("$10.25");
    expect(state.lines).toHaveLength(1);
    await page.reload();
    await expect(page.getByLabel("Quantity for Member admission")).toHaveValue("1");
  });

  test("cart loading and failed reads stay distinct from an empty cart and can retry", async ({ page }) => {
    await commerceFixture(page);
    let finish;
    const gate = new Promise((resolve) => { finish = resolve; });
    await page.route("http://localhost:3000/account/commerce/context", async (route) => {
      await gate;
      await route.fulfill({ status: 503, json: { Status: false, Error: "Cart temporarily unavailable." } });
    });
    await page.goto("/shoppingArea");
    await expect(page.getByText(/Loading (?:cart|shopping)/)).toBeVisible();
    await expect(page.getByText("Your cart is empty.")).toHaveCount(0);
    finish();
    await expect(page.getByRole("alert")).toContainText("Cart temporarily unavailable.");
    await page.unroute("http://localhost:3000/account/commerce/context");
    await page.getByRole("button", { name: /Retry|Reload cart/ }).click();
    await expect(page.getByText("Your cart is empty.")).toBeVisible();
  });

  test("failed cart edits retain the acknowledged snapshot and pending orders block checkout", async ({ page }) => {
    const state = await commerceFixture(page);
    state.lines = [{ id: 1, product_kind: "member", product_id: 101, member_id: 101, name: "First ticket",
      event_title: "First event", event_url: "gallery_event", first_name: "Test", last_name: "Member", quantity: 2, unit_cents: 1025, issue: "" }];
    await page.route("http://localhost:3000/account/commerce/cart/items/1", (route) => route.fulfill({
      status: 409, json: { Status: false, Error: "Stock changed. Review your cart." },
    }));
    await page.goto("/shoppingArea");
    await page.getByLabel("Quantity for First ticket").fill("3");
    await page.getByRole("button", { name: "Update", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Stock changed");
    await expect(page.getByRole("complementary", { name: "Cart Summary" })).toContainText("$20.50");
    expect(state.lines[0].quantity).toBe(2);
    const id = "11111111-1111-4111-8111-111111111111";
    state.orders[id] = { id, status: "awaiting_approval", paymentMethod: "paypal", items: [], amounts: { subtotal: 2050, discount: 0, fee: 0, total: 2050 } };
    await page.reload();
    await expect(page.getByRole("link", { name: "Open pending order" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Checkout", exact: true })).toHaveCount(0);
  });

  for (const width of [390, 1440]) test(`cart shows each product's event date beside the event name and keeps drawer recipients on one line at ${width}px`, async ({ page }) => {
    const state = await commerceFixture(page);
    const recipient = "Alexandra Very Long Family Name With Multiple Parts";
    state.lines = [
      { id: 1, product_kind: "member", product_id: 101, member_id: 101, name: "Member admission",
        event_title: "First event", event_url: "gallery_event", event_date: "2026-04-01T00:00:00.000Z", first_name: "Alexandra",
        last_name: "Very Long Family Name With Multiple Parts", quantity: 1, unit_cents: 1025, issue: "" },
      { id: 2, product_kind: "non-member", non_member_product_id: 201, member_id: null, name: "Guest admission",
        event_title: "First event", event_url: "gallery_event", event_date: "2026-04-02", quantity: 1, unit_cents: 500, issue: "" },
    ];
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/shoppingArea");
    const fullCart = page.locator("main");
    await expect(fullCart.getByRole("link", { name: "View event", exact: true })).toHaveCount(0);
    const fullMember = fullCart.getByRole("article").filter({ hasText: "Member admission" });
    await expect(fullMember.getByText(`Member product for ${recipient}`, { exact: true })).toBeVisible();
    await expect(fullCart.getByText("Non-member product for Test Buyer", { exact: true })).toBeVisible();
    const eventLabels = ["First event: Wednesday, April 1, 2026", "First event: Thursday, April 2, 2026"];
    for (const [index, item] of state.lines.entries()) {
      const details = fullCart.getByRole("heading", { level: 3, name: item.name, exact: true }).locator("..");
      await expect(details.locator(":scope > :nth-child(3)")).toHaveText(eventLabels[index]);
    }
    await page.getByRole("button", { name: /^Shopping cart,/ }).click();
    const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
    await expect(drawer.getByRole("link", { name: "View event", exact: true })).toHaveCount(0);
    for (const [index, description] of [[0, `Member product for ${recipient}`], [1, "Non-member product for Test Buyer"]]) {
      const line = drawer.getByRole("article").filter({ has: page.getByRole("heading", { name: state.lines[index].name, exact: true }) });
      const details = line.getByRole("heading", { level: 3 }).locator("..");
      await expect(details.locator(":scope > :nth-child(1)")).toHaveText(state.lines[index].name);
      const audience = details.locator(":scope > :nth-child(2)");
      await expect(audience).toHaveText(description);
      await expect(audience).toHaveAttribute("title", description);
      await expect(audience).toHaveCSS("white-space", "nowrap");
      await expect(audience).toHaveCSS("text-overflow", "ellipsis");
      const eventName = details.locator(":scope > :nth-child(3)");
      await expect(eventName).toHaveText(eventLabels[index]);
      const height = await audience.evaluate((node) => ({ actual: node.getBoundingClientRect().height, line: parseFloat(getComputedStyle(node).lineHeight) }));
      expect(height.actual).toBeLessThanOrEqual(height.line + 1);
      const audienceBox = await audience.boundingBox(), eventBox = await eventName.boundingBox();
      expect(eventBox.y).toBeGreaterThanOrEqual(audienceBox.y + audienceBox.height);
      expect(await line.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    expect(await drawer.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await drawer.screenshot({ path: test.info().outputPath(`cart-drawer-details-${width}.png`) });
  });

  test("a missing buyer name is explicit and never borrows a member recipient", async ({ page }) => {
    const state = await commerceFixture(page);
    state.buyerName = "";
    state.lines = [{ id: 1, product_kind: "non-member", non_member_product_id: 201, member_id: null,
      name: "Guest admission", event_title: "First event", event_url: "gallery_event", quantity: 1, unit_cents: 500, issue: "" }];
    await page.goto("/shoppingArea");
    await expect(page.getByText("Non-member product - Account name unavailable", { exact: true })).toBeVisible();
    await expect(page.getByText("Non-member product for Test Member", { exact: true })).toHaveCount(0);
    state.buyerName = "Verified Buyer";
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByText("Non-member product for Verified Buyer", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Shopping cart,/ }).click();
    const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
    await expect(drawer.getByText("Non-member product for Verified Buyer", { exact: true })).toBeVisible();
  });

  for (const width of [390, 768, 1280, 1440]) test(`cart drawer restores focus and keeps long lines usable at ${width}px`, async ({ page }, testInfo) => {
    const state = await commerceFixture(page);
    state.lines = Array.from({ length: 8 }, (_, index) => ({ id: index + 1, product_kind: "non-member", non_member_product_id: index + 1,
      name: `Admission ${index + 1} ${"Long product description ".repeat(4)}`, image_name: index ? null : "portrait.png",
      event_title: "First event", event_url: "gallery_event", quantity: 1, unit_cents: 500, issue: "" }));
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/shoppingArea");
    const open = page.getByRole("button", { name: /^Shopping cart,/ });
    await open.click();
    const drawer = page.getByRole("dialog", { name: "Shopping cart", exact: true });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole("heading", { name: "Cart Summary", exact: true })).toBeVisible();
    const openCart = drawer.getByRole("button", { name: "Open Cart", exact: true });
    await expect(openCart).toBeVisible();
    await expect(openCart).toHaveCSS("background-color", "rgb(255, 180, 135)");
    await expect(openCart).toHaveCSS("border-top-width", "1px");
    await expect(openCart.locator(".bi-cart")).toHaveAttribute("aria-hidden", "true");
    const icon = await openCart.locator(".bi-cart").boundingBox();
    const label = await openCart.getByText("Open Cart", { exact: true }).boundingBox();
    expect(icon.x + icon.width).toBeLessThanOrEqual(label.x);
    const checkout = drawer.getByRole("button", { name: "Checkout", exact: true });
    await expect(checkout).toBeVisible();
    await expect(checkout).toHaveAttribute("type", "button");
    await expect(checkout).toHaveCSS("background-color", "rgb(255, 180, 135)");
    await expectActionIcon(checkout, "credit-card");
    await expect(drawer.getByRole("link", { name: "Review checkout" })).toHaveCount(0);
    const buttonBox = await openCart.boundingBox();
    const checkoutBox = await checkout.boundingBox();
    const summaryRight = await drawer.getByRole("complementary", { name: "Cart Summary" }).evaluate((node) => {
      const style = getComputedStyle(node);
      return node.getBoundingClientRect().right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
    });
    expect(Math.abs(buttonBox.x + buttonBox.width - summaryRight)).toBeLessThanOrEqual(1);
    expect(checkoutBox.x + checkoutBox.width).toBeLessThanOrEqual(buttonBox.x);
    expect(Math.abs(buttonBox.y + buttonBox.height / 2 - checkoutBox.y - checkoutBox.height / 2)).toBeLessThanOrEqual(1);
    await expect(page.locator("body")).toHaveCSS("overflow", "hidden");
    const firstLine = drawer.getByRole("article").first();
    await expect(firstLine.locator("label")).toHaveText("Quantity");
    await expect(firstLine.getByRole("spinbutton", { name: `Quantity for ${state.lines.at(-1).name}`, exact: true })).toBeVisible();
    const geometry = await drawer.evaluate((dialog) => {
      const lines = [...dialog.querySelectorAll("article")];
      const first = lines[0].getBoundingClientRect();
      const group = lines[0].closest("section");
      const heading = group.querySelector("h2").getBoundingClientRect();
      const eventDetail = lines[0].querySelector("h3").nextElementSibling.nextElementSibling;
      return {
        leadingGap: heading.top - dialog.querySelector(":scope > header").getBoundingClientRect().bottom,
        rowHeight: first.height,
        eventDetailHeight: eventDetail.getBoundingClientRect().height + parseFloat(getComputedStyle(eventDetail).marginTop),
        rowGap: lines[1].getBoundingClientRect().top - first.bottom,
        textAlignment: getComputedStyle(lines[0].querySelector("h3")).textAlign,
        groupPadding: [getComputedStyle(group).paddingTop, getComputedStyle(group).paddingBottom],
      };
    });
    expect(geometry.leadingGap).toBeGreaterThanOrEqual(0);
    expect(geometry.leadingGap).toBeLessThanOrEqual(32);
    expect(geometry.rowHeight - geometry.eventDetailHeight).toBeLessThanOrEqual(360);
    expect(geometry.rowGap).toBeGreaterThanOrEqual(8);
    expect(geometry.rowGap).toBeLessThanOrEqual(16);
    expect(geometry.textAlignment).toBe("left");
    expect(geometry.groupPadding).toEqual(["0px", "0px"]);
    const close = drawer.getByRole("button", { name: "Close cart", exact: true });
    await expect(close).toHaveText("");
    await expect(close).toHaveAttribute("title", "Close cart");
    await expect(close.locator(".bi-x-circle")).toBeVisible();
    await expect(close).toHaveCSS("background-color", "rgb(255, 0, 0)");
    await expect(close).toHaveCSS("color", "rgb(255, 255, 255)");
    await close.focus();
    await page.keyboard.press("Shift+Tab");
    expect(await drawer.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    expect(await drawer.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`cart-drawer-${width}.png`), fullPage: true });
    await close.click();
    await expect(drawer).toBeHidden();
    await expect(open).toBeFocused();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    await open.click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(open).toBeFocused();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await open.click();
    await openCart.click();
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/shoppingArea$/);
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
    await open.click();
    await checkout.press("Enter");
    await expect(page).toHaveURL(/\/shoppingCheckout$/);
    await expect(drawer).toBeHidden();
    await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
  });
test("a pending return never displays payment success and can recover by refreshing status", async ({ page }) => {
  const state = await commerceFixture(page);
  const id = "11111111-1111-4111-8111-111111111111";
  state.captureStatus = "payment_pending";
  state.orders[id] = { id, status: "awaiting_approval", paymentMethod: "paypal", amounts: { subtotal: 1000, discount: 0, fee: 0, total: 1000 }, items: [] };
  await page.goto(`/shoppingCheckout?order=${id}&action=return`);
  await expect(page.getByText("Payment pending", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Payment confirmed" })).toHaveCount(0);
  state.captureStatus = "paid";
  await expectActionIcon(page.getByRole("button", { name: "Refresh order status" }), "arrow-clockwise");
  await page.getByRole("button", { name: "Refresh order status" }).click();
  await expect(page.getByRole("heading", { name: "Payment confirmed" })).toBeVisible();
});

test("a stock error blocks payment until explicitly reviewed again", async ({ page }) => {
  const state = await commerceFixture(page);
  state.lines = [{ id: 1, product_kind: "member", product_id: 101, member_id: 101, name: "First ticket",
    event_title: "First event", event_url: "gallery_event", first_name: "Test", last_name: "Member", quantity: 1, unit_cents: 1025, issue: "" }];
  state.quoteError = "Stock changed. Review your cart.";
  await page.goto("/shoppingCheckout");
  await expect(page.getByRole("alert")).toContainText("Stock changed");
  await expect(page.getByRole("button", { name: "Complete Payment" })).toHaveCount(0);
  state.quoteError = "";
  await page.getByRole("button", { name: "Refresh total", exact: true }).click();
  await expect(page.getByRole("button", { name: "Complete Payment" })).toBeVisible();
});

test("administrators save a disclosed fee and a bounded fixed-USD coupon", async ({ page }) => {
  await commerceFixture(page);
  const writes = [];
  await page.route("http://localhost:3000/auth/commerce/**", async (route) => {
    const path = new URL(route.request().url()).pathname, method = route.request().method();
    let result;
    if (method === "GET") result = path.endsWith("/settings") ? { version: 1, fee_enabled: 0, fee_basis_points: 0, fee_fixed_cents: 0, csrf: "admin-csrf" } :
      { coupons: new URL(route.request().url()).searchParams.has("after") ?
        [{ id: 2, code: "WELCOME", kind: "fixed", amount: 300, active: true }] :
        [{ id: 1, code: "EARLY", kind: "fixed", amount: 100, active: true }], next: new URL(route.request().url()).searchParams.has("after") ? null : 1 };
    else {
      const body = route.request().postDataJSON();
      writes.push({ path, body, csrf: route.request().headers()["x-commerce-csrf"] });
      result = { ...body, id: 2, version: 2 };
    }
    await route.fulfill({ json: { Status: true, Result: result } });
  });
  await page.goto("/adminDashboard/commerce");
  await page.getByLabel("Enable payment fee").check();
  await page.getByLabel("Percentage (basis points)", { exact: true }).fill("200");
  await page.getByLabel("Fixed fee (USD)").fill("0.30");
  await page.getByRole("button", { name: "Save payment fee", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Payment fee saved.");
  await page.getByLabel("Code", { exact: true }).fill("WELCOME");
  await page.getByLabel("Discount type").selectOption("fixed");
  await page.getByLabel("Discount amount", { exact: true }).fill("3.29");
  await page.getByLabel("Global usage limit (blank for unlimited)").fill("10");
  await page.getByLabel("Per-account limit (blank for unlimited)").fill("1");
  await page.getByRole("button", { name: "Save coupon", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit WELCOME" })).toBeVisible();
  expect(writes[0].body).toMatchObject({ fee_enabled: true, fee_basis_points: 200, fee_fixed_cents: 30, version: 1 });
  expect(writes[1].body).toMatchObject({ kind: "fixed", amount: 329, max_uses: 10, per_account: 1 });
  await page.getByRole("button", { name: "Edit WELCOME" }).click();
  await expect(page.getByLabel("Discount amount", { exact: true })).toHaveValue("3.29");
  expect(writes.every((write) => write.csrf === "admin-csrf")).toBe(true);
  await expectActionIcon(page.getByRole("button", { name: "More coupons" }), "arrow-right");
  await page.getByRole("button", { name: "More coupons" }).click();
  await expect(page.getByRole("button", { name: "More coupons" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit WELCOME" })).toHaveCount(1);
});
