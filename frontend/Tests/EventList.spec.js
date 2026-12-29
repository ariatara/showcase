import { test, expect } from "@playwright/test";
import { galleryFixture } from "./GalleryFixtures.js";

test("Event List keeps View disabled for drafts and enables navigation only when published", async ({ page }) => {
  const state = await galleryFixture(page);
  state.row.published = 0;
  await page.goto("/adminDashboard/events");
  const row = page.getByRole("table").locator("tbody tr").first();
  const disabledView = row.getByRole("button", { name: "View", exact: true });
  await expect(row.getByRole("cell", { name: "Draft", exact: true })).toBeVisible();
  await expect(disabledView).toBeVisible();
  await expect(disabledView).toBeDisabled();
  await expect(disabledView.locator(".bi-eye")).toBeVisible();
  await expect(row.getByRole("link", { name: "View", exact: true })).toHaveCount(0);
  await disabledView.evaluate((button) => button.click());
  await expect(page).toHaveURL(/\/adminDashboard\/events$/);
  await page.getByRole("region", { name: "Event list table", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(row.getByRole("link", { name: "Edit", exact: true })).toBeFocused();

  state.row.published = 1;
  await page.reload();
  await expect(row.getByRole("cell", { name: "Published", exact: true })).toBeVisible();
  await expect(disabledView).toHaveCount(0);
  const view = row.getByRole("link", { name: "View", exact: true });
  await expect(view).toBeEnabled();
  await expect(view).toHaveAttribute("href", "/events/gallery_event");
  await view.click();
  await expect(page).toHaveURL(/\/events\/gallery_event$/);

  state.row.published = 0;
  await page.goto("/adminDashboard/events");
  await expect(disabledView).toBeDisabled();
  await expect(row.getByRole("link", { name: "View", exact: true })).toHaveCount(0);
});

for (const width of [390, 768, 1440, 1920]) {
  test(`Event List wraps only Event and Venue at ${width}px`, async ({ page }) => {
    const state = await galleryFixture(page);
    const eventTitle = "Annual community celebration with music, performances and dinner for everyone";
    const venue = "Community Hall, 123 Celebration Avenue, Seattle, Washington, 98101";
    const rows = [
      { ...state.row, event_title: eventTitle, venue_address: venue },
      { ...state.row, id: 8, published: 0, event_title: null, page_title: "Draft_".repeat(25), venue_address: "LongVenueAddress".repeat(10) },
    ];
    await page.route("http://localhost:3000/auth/events", (route) => route.fulfill({ json: { Status: true, Result: rows } }));
    await page.setViewportSize({ width, height: 950 });
    await page.goto("/adminDashboard/events");
    const table = page.getByRole("table");
    await expect(table.getByRole("row")).toHaveCount(3);
    await expect(table.getByRole("columnheader")).toHaveText([
      "Event", "Venue", "Start Date", "Start Time", "End Date", "End Time", "Status", "Actions",
    ]);
    const cells = table.locator("tbody tr").first().getByRole("cell");
    await expect(cells).toHaveText([eventTitle, venue, "2026-04-01", "10:00:00", "2026-04-02", "17:00:00", "Published", "ViewEditCopyDelete"]);
    const eventBounds = await cells.nth(0).boundingBox(), venueBounds = await cells.nth(1).boundingBox();
    expect(Math.abs(eventBounds.width - venueBounds.width * 0.75)).toBeLessThanOrEqual(1);
    for (const row of await table.getByRole("row").all()) {
      for (const [index, cell] of (await row.locator("th, td").all()).entries()) {
        await expect(cell).toHaveCSS("white-space", index < 2 ? "normal" : "nowrap");
        expect(await cell.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        if (index >= 2 && index < 7) {
          expect(await cell.evaluate((node) => {
            const range = document.createRange(); range.selectNodeContents(node);
            return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
          })).toBe(1);
        }
      }
    }
    for (const cell of await table.locator("tbody tr:last-child td:nth-child(-n+2)").all()) {
      expect(await cell.evaluate((node) => {
        const range = document.createRange(); range.selectNodeContents(node);
        return range.getClientRects().length;
      })).toBeGreaterThan(1);
    }
    for (const row of await table.locator("tbody tr").all()) {
      const positions = await row.locator("td:last-child > a, td:last-child > button")
        .evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().top)));
      expect(new Set(positions).size).toBe(1);
    }
    const scrollRegion = page.getByRole("region", { name: "Event list table", exact: true });
    await expect(scrollRegion).toHaveAttribute("tabindex", "0");
    await expect(scrollRegion).toHaveCSS("overflow-x", "auto");
    await scrollRegion.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
    const lastCell = await table.locator("tbody tr:first-child td:last-child").boundingBox();
    const region = await scrollRegion.boundingBox();
    expect(lastCell.x + lastCell.width).toBeLessThanOrEqual(region.x + region.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`event-list-${width}.png`), fullPage: true });
  });
}
