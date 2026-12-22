import { expect, test } from "@playwright/test";

const initialMenu = {
  version: 4,
  items: [
    { id: 1, title: "Charter", displayOrder: 0, children: [] },
    { id: 2, title: "Membership", displayOrder: 1, children: [
      { id: 11, label: "Membership Benefits", pageId: null, pageTitle: null, pageUrl: null, published: null, displayOrder: 0 },
      { id: 12, label: "Become A Member", pageId: null, pageTitle: null, pageUrl: null, published: null, displayOrder: 1 },
    ] },
    { id: 3, title: "Events", displayOrder: 2, children: [
      { id: 13, label: "Event Calendar", pageId: null, pageTitle: null, pageUrl: null, published: null, displayOrder: 0 },
    ] },
  ],
};

const pages = [
  { id: 21, page_title: "Membership Benefits Page", url: "membership-benefits", published: 1 },
  { id: 22, page_title: "Draft page", url: "draft-page", published: 0 },
];

const corsHeaders = {
  "Access-Control-Allow-Origin": "http://127.0.0.1:5174",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET,PUT,OPTIONS",
};

async function menuFixture(page, { publicFailure = false } = {}) {
  await page.addInitScript(() => {
    sessionStorage.setItem("loginSession", JSON.stringify({
      expiry: Math.floor(Date.now() / 1000) + 3600,
      roles: ["Administrator"],
    }));
  });
  const state = {
    menu: structuredClone(initialMenu),
    saves: [],
    publicFailure,
    saveFailure: false,
  };
  const fulfill = (route, status, json) => route.fulfill({ status, json, headers: corsHeaders });
  const handleOptions = (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: corsHeaders })
    : null;

  await page.route("http://localhost:3000/auth/mainMenu", async (route) => {
    if (handleOptions(route)) return;
    if (route.request().method() === "GET") return fulfill(route, 200, { Status: true, Result: state.menu });
    if (route.request().method() !== "PUT") throw new Error("Unexpected main menu admin method.");
    if (state.saveFailure) {
      return fulfill(route, 409, { Status: false, Error: "Menu changed. Reload before saving." });
    }
    const body = route.request().postDataJSON();
    state.saves.push(body);
    state.menu = { ...state.menu, version: state.menu.version + 1, items: body.items };
    return fulfill(route, 200, { Status: true, Result: { version: state.menu.version } });
  });
  await page.route("http://localhost:3000/auth/pages", async (route) => {
    if (handleOptions(route)) return;
    if (route.request().method() !== "GET") throw new Error("Unexpected CMS page method.");
    return fulfill(route, 200, { Status: true, Result: pages });
  });
  await page.route("http://localhost:3000/user/mainMenu", async (route) => {
    if (handleOptions(route)) return;
    if (state.publicFailure) return fulfill(route, 503, { Status: false, Error: "Menu unavailable." });
    const publicItems = state.menu.items.map((item) => ({
      title: item.title,
      pageUrl: pages.find((candidate) => candidate.id === item.pageId && candidate.published)?.url ?? null,
      children: item.children.map((child) => ({
        label: child.label,
        pageUrl: child.pageId == null ? null : pages.find((candidate) =>
          candidate.id === child.pageId && candidate.published)?.url ?? null,
      })),
    }));
    return fulfill(route, 200, { Status: true, Result: publicItems });
  });
  await page.route("http://localhost:3000/user/pages/membership-benefits", async (route) =>
    fulfill(route, 200, { Status: true, Result: [{
      page_title: "Membership Benefits Page", page_content: "Benefits", url: "membership-benefits",
      published: 1, created_by: "Admin", created_date: "", modified_by: "Admin", modified_date: "",
    }] }));
  await page.route("http://localhost:3000/account/commerce/context", async (route) =>
    fulfill(route, 401, { Status: false, Error: "Sign in to use your cart." }));
  return state;
}

test("admin editor preserves the plus card and saves ordered menu entries linked to published pages", async ({ page }) => {
  const state = await menuFixture(page);
  await page.goto("/adminDashboard/editMainMenu");

  await expect(page.getByRole("link", { name: "Main Menu", exact: true }))
    .toHaveAttribute("href", "/adminDashboard/editMainMenu");
  await expect(page.getByRole("heading", { name: "Edit Main Menu", exact: true })).toBeVisible();
  const cards = page.getByTestId("main-menu-card");
  await expect(cards).toHaveCount(3);
  const titleField = cards.nth(1).getByLabel("Main menu", { exact: true });
  await titleField.fill("Membership and More");
  const submenuBox = cards.nth(1).getByTestId("submenu-box");
  await expect(submenuBox).toHaveCSS("border-top-style", "solid");
  const submenuRows = submenuBox.getByTestId("submenu-row");
  await expect(submenuRows).toHaveCount(2);
  const benefits = submenuRows.first();
  await expect(benefits).toHaveCSS("border-top-width", "0px");
  for (const caption of ["Submenu", "Link"]) {
    await expect(submenuBox.getByText(caption, { exact: true })).toHaveCount(1);
    await expect(benefits.getByText(caption, { exact: true })).toBeVisible();
  }
  await expect(submenuRows.nth(1).getByLabel("Link", { exact: true })).toBeVisible();
  const [titleBounds, submenuBounds] = await Promise.all([titleField.boundingBox(), benefits.boundingBox()]);
  expect(submenuBounds.y).toBeGreaterThan(titleBounds.y + titleBounds.height);
  const [labelBounds, pageBounds, removeBounds, mainLinkBounds] = await Promise.all([
    benefits.getByRole("textbox", { name: "Submenu", exact: true }).boundingBox(),
    benefits.getByLabel("Link").boundingBox(),
    benefits.getByRole("button", { name: "Remove submenu item", exact: true }).boundingBox(),
    cards.nth(1).getByTestId("menu-item-controls").getByLabel("Link", { exact: true }).boundingBox(),
  ]);
  expect(Math.abs(titleBounds.x - labelBounds.x)).toBeLessThan(2);
  expect(Math.abs(mainLinkBounds.x - pageBounds.x)).toBeLessThan(2);
  expect(Math.abs(labelBounds.y - pageBounds.y)).toBeLessThan(2);
  expect(Math.abs(labelBounds.y + labelBounds.height - removeBounds.y - removeBounds.height)).toBeLessThan(2);
  await benefits.getByRole("textbox", { name: "Submenu", exact: true }).fill("Membership Benefits");
  await benefits.getByLabel("Link").selectOption("21");
  await expect(benefits.getByLabel("Link").locator('option[value="22"]')).toHaveCount(0);
  await cards.nth(1).getByTestId("submenu-row").nth(1)
    .getByRole("button", { name: "Move up", exact: true }).click();
  await expect(cards.nth(1).getByTestId("submenu-row").first().getByRole("textbox", { name: "Submenu", exact: true }))
    .toHaveValue("Become A Member");

  await page.getByRole("button", { name: "Add main menu item", exact: true }).click();
  const newCard = cards.nth(3);
  await newCard.getByLabel("Main menu", { exact: true }).fill("Resources");
  await newCard.getByRole("button", { name: "Add Submenu", exact: true }).click();
  const newSubmenu = newCard.getByTestId("submenu-row").first();
  await newSubmenu.getByRole("textbox", { name: "Submenu", exact: true }).fill("Publications");
  await newSubmenu.getByLabel("Link").selectOption("21");
  await newCard.getByTestId("menu-item-controls").getByRole("button", { name: "Move up", exact: true }).click();
  await expect(cards.nth(2).getByLabel("Main menu", { exact: true })).toHaveValue("Resources");
  await cards.nth(3).getByTestId("submenu-row").first()
    .getByRole("button", { name: "Remove submenu item", exact: true }).click();

  const addCard = page.getByTestId("add-menu-card");
  expect(await addCard.evaluate((element) => element === element.parentElement.lastElementChild)).toBe(true);
  await cards.nth(0).getByRole("button", { name: "Delete menu item", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Delete Menu Item", exact: true })
    .getByRole("button", { name: "Delete", exact: true }).click();

  await page.getByRole("button", { name: "Save menu", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Menu saved.");
  expect(state.saves).toHaveLength(1);
  expect(state.saves[0].items.map((item) => item.title)).toEqual(["Membership and More", "Resources", "Events"]);
  expect(state.saves[0].items[0].children[0]).toEqual({ label: "Become A Member", pageId: null });
  expect(state.saves[0].items[0].children[1]).toEqual({ label: "Membership Benefits", pageId: 21 });
  expect(state.saves[0].items[1].children[0]).toEqual({ label: "Publications", pageId: 21 });
  expect(state.saves[0].items[2].children).toEqual([]);
});

test("save stays above the fixed footer without an unsaved changes message", async ({ page }) => {
  await menuFixture(page);
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto("/adminDashboard/editMainMenu");
  await page.getByLabel("Main menu", { exact: true }).first().fill("Updated Charter");

  const save = page.getByRole("button", { name: "Save menu", exact: true });
  await expect(save).toBeEnabled();
  await expect(page.getByText("Unsaved changes.", { exact: true })).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(async () => {
    const [button, footer] = await Promise.all([save.boundingBox(), page.locator("footer").boundingBox()]);
    return footer.y - (button.y + button.height);
  }).toBeGreaterThanOrEqual(0);
});

test("menu deletion uses the shared confirmation dialog and cancel preserves the card", async ({ page }) => {
  await menuFixture(page);
  await page.goto("/adminDashboard/editMainMenu");
  const card = page.getByTestId("main-menu-card").nth(1);
  const remove = card.getByRole("button", { name: "Delete menu item", exact: true });
  await remove.click();
  const popup = page.getByRole("alertdialog", { name: "Delete Menu Item", exact: true });
  await expect(popup).toContainText("Delete Membership and its submenu?");
  await expect(popup.getByRole("button", { name: "Delete", exact: true }))
    .toHaveCSS("background-color", "rgb(255, 0, 0)");
  const cancel = popup.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeFocused();
  await cancel.click();
  await expect(popup).toBeHidden();
  await expect(remove).toBeFocused();
  await expect(card.getByTestId("submenu-row")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Save menu", exact: true })).toBeDisabled();
});

test("admin editor identifies deleted page targets and preserves or clears their unavailable state", async ({ page }) => {
  const state = await menuFixture(page);
  state.menu.items[1].children[0].pageTitle = "Deleted page";
  await page.goto("/adminDashboard/editMainMenu");

  const firstChild = page.getByTestId("main-menu-card").nth(1).getByTestId("submenu-row").first();
  const pageSelect = firstChild.getByLabel("Link");
  await expect(pageSelect).toHaveValue("unavailable");
  await expect(pageSelect.locator('option[value="unavailable"]')).toHaveText("Deleted page (unavailable)");
  await firstChild.getByRole("textbox", { name: "Submenu", exact: true }).fill("Old page link");
  await page.getByRole("button", { name: "Save menu", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Menu saved.");
  expect(state.saves[0].items[1].children[0]).toEqual({
    label: "Old page link", pageId: null, unavailablePageTitle: "Deleted page",
  });

  await pageSelect.selectOption("");
  await page.getByRole("button", { name: "Save menu", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Menu saved.");
  expect(state.saves[1].items[1].children[0]).toEqual({ label: "Old page link", pageId: null });
});

test("admin editor reports a stale menu version instead of claiming the save succeeded", async ({ page }) => {
  const state = await menuFixture(page);
  await page.goto("/adminDashboard/editMainMenu");
  await expect(page.getByRole("heading", { name: "Edit Main Menu", exact: true })).toBeVisible();
  await page.getByLabel("Main menu", { exact: true }).first().fill("Updated Charter");
  state.saveFailure = true;
  await page.getByRole("button", { name: "Save menu", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Menu changed. Reload before saving.");
  await expect(page.getByRole("status")).not.toContainText("Menu saved.");
});

test("top-level links can be saved, followed, and used alongside a submenu", async ({ page }) => {
  const state = await menuFixture(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/adminDashboard/editMainMenu");
  const cards = page.getByTestId("main-menu-card");
  const charterCard = cards.nth(0);
  const charterTitle = charterCard.getByLabel("Main menu", { exact: true });
  const charter = charterCard.getByLabel("Link", { exact: true });
  const titleLabel = charterCard.getByText("Main menu", { exact: true });
  await expect(titleLabel).toBeVisible();
  expect((await titleLabel.boundingBox()).y).toBeLessThan((await charterTitle.boundingBox()).y);
  const [titleBounds, linkBounds, moveBounds] = await Promise.all([
    charterTitle.boundingBox(),
    charter.boundingBox(),
    charterCard.getByRole("button", { name: "Move up", exact: true }).boundingBox(),
  ]);
  expect(Math.abs(titleBounds.y + titleBounds.height - linkBounds.y - linkBounds.height)).toBeLessThan(2);
  expect(Math.abs(titleBounds.y + titleBounds.height - moveBounds.y - moveBounds.height)).toBeLessThan(2);
  await expect(charterCard.getByText("Main menu link", { exact: true })).toHaveCount(0);
  const membership = cards.nth(1).getByTestId("menu-item-controls").getByLabel("Link", { exact: true });
  await charter.selectOption("21");
  await membership.selectOption("21");
  await expect(membership.locator('option[value="22"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Save menu", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Menu saved.");
  expect(state.saves[0].items.slice(0, 2).map((item) => item.pageId)).toEqual([21, 21]);

  const nav = page.getByRole("navigation");
  const charterLink = nav.getByRole("link", { name: "Charter", exact: true });
  const membershipLink = nav.getByRole("link", { name: "Membership", exact: true });
  await expect(charterLink).toHaveAttribute("href", "/pages/membership-benefits");
  const toggle = nav.getByRole("button", { name: "Membership submenu", exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByText("Membership Benefits", { exact: true })).toBeVisible();
  await membershipLink.click();
  await expect(page).toHaveURL("/pages/membership-benefits");

  await page.goto("/adminDashboard/editMainMenu");
  await expect(membership).toHaveValue("21");
  await membership.selectOption("");
  await page.getByRole("button", { name: "Save menu", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Menu saved.");
  expect(state.saves[1].items[1].pageId).toBeNull();
  await expect(nav.getByRole("button", { name: "Membership", exact: true })).toBeVisible();
});

test("public navbar renders page links from the API and leaves unassigned labels unlinked", async ({ page }) => {
  const state = await menuFixture(page);
  state.menu.items[1].children[0].pageId = 21;
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/login");

  const nav = page.getByRole("navigation");
  await nav.getByRole("button", { name: "Toggle navigation", exact: true }).click();
  await expect(nav.getByRole("button", { name: "Toggle navigation", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByText("Charter", { exact: true })).toBeVisible();
  const membership = nav.getByRole("button", { name: "Membership", exact: true });
  await membership.click();
  const benefits = nav.getByRole("link", { name: "Membership Benefits", exact: true });
  await expect(benefits).toBeVisible();
  await expect(benefits).toHaveAttribute("href", "/pages/membership-benefits");
  await expect(nav.getByText("Become A Member", { exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Become A Member", exact: true })).toHaveCount(0);
  await benefits.click();
  await expect(page).toHaveURL("/pages/membership-benefits");
  await expect(nav.getByRole("button", { name: "Toggle navigation", exact: true })).toHaveAttribute("aria-expanded", "false");
});

test("public navbar reports menu loading errors without losing the brand or navigation controls", async ({ page }) => {
  await menuFixture(page, { publicFailure: true });
  await page.goto("/login");

  const nav = page.getByRole("navigation");
  await expect(nav.getByRole("link", { name: "Uttoron home", exact: true })).toBeVisible();
  await expect(nav.getByRole("status", { includeHidden: true })).toHaveText("Main menu is temporarily unavailable.");
  await expect(nav.getByRole("button", { name: "Toggle navigation", exact: true })).toBeVisible();
  await expect(nav.getByText("Charter", { exact: true })).toHaveCount(0);
});
