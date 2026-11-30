import { test, expect } from "@playwright/test";
import { commerceFixture } from "./CommerceFixtures.js";

for (const viewTemplate of ["signature", "classic", "festive"]) {
  for (const access of ["guest", "nonmember", "member"]) test(`${viewTemplate} Event Products exposes only the allowed tabs for ${access}`, async ({ page }) => {
    await commerceFixture(page, { access, viewTemplate });
    await page.goto("/events/gallery_event");
    const section = page.getByRole("region", { name: "Event Products", exact: true });
    await expect(section.getByRole("heading", { name: "Event Products", exact: true })).toBeVisible();
    const member = section.getByRole("tab", { name: "Member Products", exact: true });
    await expect(member).toHaveCount(access === "member" ? 1 : 0);
    if (access === "member") {
      await member.click();
      await expect(section.getByRole("heading", { name: "First ticket", exact: true })).toBeVisible();
      await expect(section.getByRole("img", { name: "First ticket", exact: true })).toHaveAttribute("src", "http://localhost:3000/Uploads/member%20ticket.png");
      await expect(section.getByText("$10.25", { exact: true })).toBeVisible();
      await section.getByLabel("Count for First ticket", { exact: true }).fill("3");
    } else {
      await expect(section.getByText("First ticket", { exact: true })).toHaveCount(0);
      await expect(section.getByRole("img", { name: "First ticket", exact: true })).toHaveCount(0);
    }
    const nonmember = section.getByRole("tab", { name: "Non-Member Products", exact: true });
    await nonmember.click();
    await expect(section.getByRole("heading", { name: "Guest ticket", exact: true })).toBeVisible();
    await expect(section.getByText("$0.00", { exact: true })).toBeVisible();
    const panel = section.getByRole("tabpanel", { name: "Non-Member Products", exact: true });
    await expect(panel.getByText("April 1, 2026", { exact: true })).toBeVisible();
    await panel.getByLabel("Count for Guest ticket", { exact: true }).fill("2");
    await expect(panel.getByRole("spinbutton")).toHaveCount(1);
    await expect(panel.getByRole("img", { name: "Guest ticket", exact: true })).toHaveAttribute("src", "http://localhost:3000/Uploads/guest.png");
    await expect(section.getByRole("combobox")).toHaveCount(0);
    await expect(section.getByRole("button", { name: "Add to cart", exact: true })).toHaveCount(0);
    await expect(section.getByText(/available|Adult|Sold out/)).toHaveCount(0);
    if (access === "member") {
      await member.click();
      await expect(section.getByLabel("Count for First ticket", { exact: true })).toHaveValue("3");
      await member.press("ArrowRight");
      await expect(nonmember).toBeFocused();
      await expect(panel.getByLabel("Count for Guest ticket", { exact: true })).toHaveValue("2");
    }
  });
}

test("member access expiry removes member data while keeping public products available", async ({ page }) => {
  const state = await commerceFixture(page);
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  await expect(section.getByRole("heading", { name: "First ticket", exact: true })).toBeVisible();
  state.access = "guest";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(section.getByRole("tab", { name: "Member Products", exact: true })).toHaveCount(0);
  await expect(section.getByRole("heading", { name: "First ticket", exact: true })).toHaveCount(0);
  await expect(section.getByRole("img", { name: "First ticket", exact: true })).toHaveCount(0);
  await expect(section.getByRole("heading", { name: "Guest ticket", exact: true })).toBeVisible();
});

test("public products report load failures and can retry without granting member access", async ({ page }) => {
  await commerceFixture(page, { access: "guest" });
  let fail = true;
  await page.route("**/user/events/gallery_event/non-member-products*", (route) => fail
    ? route.fulfill({ status: 503, json: { Status: false, Error: "Public products unavailable." } })
    : route.fulfill({ json: { Status: true, Result: { products: [], next: null } } }));
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  await expect(section.getByRole("alert")).toContainText("Public products unavailable.");
  fail = false;
  await section.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(section.getByText("No non-member products are available for this event.")).toBeVisible();
  await expect(section.getByRole("tab", { name: "Member Products", exact: true })).toHaveCount(0);
});

test("loading another public page preserves counts and event navigation starts new selections", async ({ page }) => {
  await commerceFixture(page, { access: "guest" });
  await page.route("**/user/events/gallery_event/non-member-products*", (route) => {
    const after = new URL(route.request().url()).searchParams.get("after");
    return route.fulfill({ json: { Status: true, Result: { products: [{ id: after ? 202 : 201,
      name: after ? "Second guest ticket" : "Guest ticket", unit_cents: 0, event_date: "2026-04-01" }], next: after ? null : 201 } } });
  });
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  await section.getByLabel("Count for Guest ticket", { exact: true }).fill("4");
  await section.getByRole("button", { name: "More products", exact: true }).click();
  await expect(section.getByLabel("Count for Second guest ticket", { exact: true })).toBeVisible();
  await expect(section.getByLabel("Count for Guest ticket", { exact: true })).toHaveValue("4");
  await expect(section.getByRole("button", { name: "More products", exact: true })).toHaveCount(0);
  await page.goto("/events/second");
  await expect(section.getByLabel("Count for Guest ticket", { exact: true })).toHaveValue("1");
});

for (const width of [390, 768, 1440]) test(`Event Products pictures come first and fields fit at ${width}px`, async ({ page }) => {
  await commerceFixture(page);
  await page.setViewportSize({ width, height: 950 });
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  for (const audience of ["Member", "Non-Member"]) {
    await section.getByRole("tab", { name: `${audience} Products`, exact: true }).click();
    const panel = section.getByRole("tabpanel", { name: `${audience} Products`, exact: true });
    await expect(panel.getByRole("spinbutton")).toBeVisible();
    const baselines = await panel.getByRole("article").evaluate((node) => ["h3", "p"].map((selector) => {
      const marker = document.createElement("span");
      marker.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline";
      node.querySelector(selector).prepend(marker);
      const baseline = marker.getBoundingClientRect().top;
      marker.remove();
      return baseline;
    }));
    expect(Math.abs(baselines[0] - baselines[1])).toBeLessThanOrEqual(1);
    const image = panel.getByRole("img");
    await expect(image).toBeVisible();
    await expect(image).toHaveJSProperty("complete", true);
    expect(await image.evaluate((node) => node.naturalWidth)).toBeGreaterThan(0);
    expect(await image.evaluate((node) => {
      const style = getComputedStyle(node.parentElement);
      return { background: style.backgroundColor, border: style.borderWidth };
    })).toEqual({ background: "rgba(0, 0, 0, 0)", border: "0px" });
    expect(await panel.getByRole("article").evaluate((node) => node.firstElementChild.contains(node.querySelector("img")))).toBe(true);
    const picture = await image.boundingBox(), name = await panel.getByRole("heading", { level: 3 }).boundingBox();
    expect(picture.y).toBeLessThanOrEqual(name.y);
    if (width > 700) {
      expect(picture.x + picture.width).toBeLessThanOrEqual(name.x);
      const row = await panel.getByRole("article").boundingBox();
      expect(Math.abs(picture.y + picture.height / 2 - row.y - row.height / 2)).toBeLessThanOrEqual(1);
      const positions = await panel.getByRole("article").evaluate((node) =>
        Array.from(node.children, (field) => field.getBoundingClientRect().x));
      const spacing = (positions.at(-1) - positions[0]) / (positions.length - 1);
      for (let index = 1; index < positions.length; index++) {
        expect(Math.abs(positions[index] - positions[index - 1] - spacing)).toBeLessThanOrEqual(1);
      }
    }
    else expect(picture.y + picture.height).toBeLessThanOrEqual(name.y);
    expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await panel.screenshot({ path: test.info().outputPath(`${audience.toLowerCase()}-products-${width}.png`) });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("missing and broken product pictures keep both catalogs readable", async ({ page }) => {
  await commerceFixture(page);
  const products = [null, "", "broken.png"].map((image_name, index) => ({ id: index + 1,
    name: `Ticket ${index + 1}`, image_name, unit_cents: 0, event_date: "2026-04-01" }));
  for (const endpoint of ["account/commerce/events/gallery_event/products", "user/events/gallery_event/non-member-products"]) {
    await page.route(`http://localhost:3000/${endpoint}`, (route) => route.fulfill({ json: { Status: true, Result: { products, next: null } } }));
  }
  await page.goto("/events/gallery_event");
  const section = page.getByRole("region", { name: "Event Products", exact: true });
  for (const audience of ["Member", "Non-Member"]) {
    await section.getByRole("tab", { name: `${audience} Products`, exact: true }).click();
    const panel = section.getByRole("tabpanel", { name: `${audience} Products`, exact: true });
    await expect(panel.getByText("No image", { exact: true })).toHaveCount(2);
    await expect(panel.getByText("Image unavailable", { exact: true })).toBeVisible();
    await expect(panel.locator("img")).toHaveCount(0);
    await expect(panel.getByRole("heading", { level: 3 })).toHaveCount(3);
    await panel.getByLabel("Count for Ticket 3", { exact: true }).fill("2");
  }
});
