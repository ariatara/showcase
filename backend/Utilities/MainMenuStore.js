import { MAX_MENU_VERSION, MainMenuError, validateMenuPayload } from "./MainMenuValidation.js";

const STATE_QUERY = "SELECT version FROM main_menu_state WHERE id = 1";
const MENU_QUERY = `
  SELECT s.version AS version, i.id AS menuId, i.title, i.display_order AS menuOrder,
    i.page_id AS menuPageId, COALESCE(mp.page_title, i.page_title_snapshot) AS menuPageTitle,
    mp.url AS menuPageUrl, mp.published AS menuPagePublished,
    c.id AS childId, c.label, c.page_id AS pageId, c.display_order AS childOrder,
    COALESCE(p.page_title, c.page_title_snapshot) AS pageTitle,
    p.url AS pageUrl, p.published AS pagePublished
  FROM main_menu_state s
  LEFT JOIN main_menu_items i ON 1 = 1
  LEFT JOIN pages mp ON mp.id = i.page_id
  LEFT JOIN main_menu_children c ON c.parent_id = i.id
  LEFT JOIN pages p ON p.id = c.page_id
  WHERE s.id = 1
`;
const PUBLIC_MENU_QUERY = `
  SELECT s.version AS version, i.id AS menuId, i.title, i.display_order AS menuOrder,
    mp.url AS menuPageUrl,
    c.id AS childId, c.label, c.display_order AS childOrder,
    p.url AS pageUrl
  FROM main_menu_state s
  LEFT JOIN main_menu_items i ON 1 = 1
  LEFT JOIN pages mp ON mp.id = i.page_id AND mp.published = TRUE
  LEFT JOIN main_menu_children c ON c.parent_id = i.id
  LEFT JOIN pages p ON p.id = c.page_id AND p.published = TRUE
  WHERE s.id = 1
`;

function mapRows(rows, publicMenu = false) {
  const items = [];
  const itemsById = new Map();
  for (const row of rows) {
    if (row.menuId == null) continue;
    let item = itemsById.get(row.menuId);
    if (!item) {
      item = publicMenu
        ? { title: row.title, pageUrl: row.menuPageUrl ?? null, children: [] }
        : {
          id: Number(row.menuId),
          title: row.title,
          displayOrder: Number(row.menuOrder),
          pageId: row.menuPageId == null ? null : Number(row.menuPageId),
          pageTitle: row.menuPageTitle ?? null,
          pageUrl: row.menuPageUrl ?? null,
          published: row.menuPagePublished == null ? null : Boolean(row.menuPagePublished),
          children: [],
        };
      itemsById.set(row.menuId, item);
      items.push(item);
    }

    if (row.childId == null) continue;
    if (publicMenu) {
      item.children.push({ label: row.label, pageUrl: row.pageUrl ?? null });
      continue;
    }
    item.children.push({
      id: Number(row.childId),
      label: row.label,
      pageId: row.pageId == null ? null : Number(row.pageId),
      pageTitle: row.pageTitle ?? null,
      pageUrl: row.pageUrl ?? null,
      published: row.pagePublished == null ? null : Boolean(row.pagePublished),
      displayOrder: Number(row.childOrder),
    });
  }
  return items;
}

export function createMainMenuStore(connectionFactory) {
  if (typeof connectionFactory !== "function") {
    throw new TypeError("A database connection factory is required.");
  }

  async function withConnection(operation) {
    const connection = await connectionFactory();
    try {
      return await operation(connection);
    } finally {
      await connection.end();
    }
  }

  async function currentVersion(connection, lock = false) {
    const sql = `${STATE_QUERY}${lock ? " FOR UPDATE" : ""}`;
    const [rows] = await connection.query(sql);
    if (rows.length !== 1) throw new Error("Main menu state is missing; apply the menu schema migration.");
    const version = Number(rows[0].version);
    if (!Number.isSafeInteger(version) || version < 1) throw new Error("Main menu version is invalid.");
    return version;
  }

  async function readMenu(connection, publicMenu = false) {
    const query = publicMenu
      ? `${PUBLIC_MENU_QUERY} ORDER BY i.display_order, i.id, c.display_order, c.id`
      : `${MENU_QUERY} ORDER BY i.display_order, i.id, c.display_order, c.id`;
    const [rows] = await connection.query(query);
    if (!rows.length) throw new Error("Main menu state is missing; apply the menu schema migration.");
    const version = Number(rows[0].version);
    if (!Number.isSafeInteger(version) || version < 1) throw new Error("Main menu version is invalid.");
    return publicMenu ? mapRows(rows, true) : { version, items: mapRows(rows) };
  }

  async function getAdminMenu() {
    return withConnection((connection) => readMenu(connection));
  }

  async function getPublicMenu() {
    return withConnection((connection) => readMenu(connection, true));
  }

  async function saveMenu(payload) {
    const menu = validateMenuPayload(payload);
    return withConnection(async (connection) => {
      await connection.beginTransaction();
      let committed = false;
      try {
        const version = await currentVersion(connection, true);
        if (version !== menu.version) {
          throw new MainMenuError(409, "Menu changed since it was loaded. Reload before saving.");
        }
        if (version === MAX_MENU_VERSION) {
          throw new MainMenuError(409, "Menu version cannot be incremented further.");
        }

        const pageIds = [...new Set(menu.items.flatMap((item) =>
          [item.pageId, ...item.children.map((child) => child.pageId)]).filter((pageId) => pageId !== null))];
        const pageTitles = new Map();
        if (pageIds.length) {
          const [publishedPages] = await connection.query(
            "SELECT id, page_title FROM pages WHERE published = TRUE AND id IN (?) FOR UPDATE",
            [pageIds]
          );
          for (const page of publishedPages) pageTitles.set(Number(page.id), page.page_title);
          if (pageIds.some((pageId) => !pageTitles.has(pageId))) {
            throw new MainMenuError(400, "Menu links must target published CMS pages.");
          }
        }

        await connection.query("DELETE FROM main_menu_items");
        const pageTitle = ({ pageId, unavailablePageTitle }) =>
          pageId === null ? unavailablePageTitle ?? null : pageTitles.get(pageId);
        for (const [menuOrder, item] of menu.items.entries()) {
          const [insertedItem] = await connection.query(
            "INSERT INTO main_menu_items (title, display_order, page_id, page_title_snapshot) VALUES (?, ?, ?, ?)",
            [item.title, menuOrder, item.pageId, pageTitle(item)]
          );
          for (const [childOrder, child] of item.children.entries()) {
            await connection.query(
              `INSERT INTO main_menu_children
                (parent_id, label, page_id, page_title_snapshot, display_order) VALUES (?, ?, ?, ?, ?)`,
              [
                insertedItem.insertId,
                child.label,
                child.pageId,
                pageTitle(child),
                childOrder,
              ]
            );
          }
        }

        await connection.query("UPDATE main_menu_state SET version = version + 1 WHERE id = 1");
        await connection.commit();
        committed = true;
        return { version: version + 1 };
      } catch (error) {
        if (!committed) await connection.rollback();
        throw error;
      }
    });
  }

  return { getAdminMenu, getPublicMenu, saveMenu };
}
