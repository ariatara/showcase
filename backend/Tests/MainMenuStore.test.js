import test from "node:test";
import assert from "node:assert/strict";
import { MainMenuError } from "../Utilities/MainMenuValidation.js";
import { createMainMenuStore } from "../Utilities/MainMenuStore.js";

const joinedRows = [
  { menuId: 1, title: "Charter", menuOrder: 0, childId: null },
  { menuId: 2, title: "Membership", menuOrder: 1, childId: 1, label: "Benefits",
    pageId: 7, pageTitle: "Member Benefits", pageUrl: "member-benefits", pagePublished: 1, childOrder: 0 },
  { menuId: 2, title: "Membership", menuOrder: 1, childId: 2, label: "Draft page",
    pageId: 8, pageTitle: "Draft", pageUrl: "draft", pagePublished: 0, childOrder: 1 },
  { menuId: 2, title: "Membership", menuOrder: 1, childId: 3, label: "Deleted page",
    pageId: null, pageTitle: "Removed page title", pageUrl: null, pagePublished: null, childOrder: 2 },
];

function fakeConnection({ version = 1, rows = joinedRows, publishedPageIds = [7], failInsert = false } = {}) {
  const calls = [];
  const transactions = [];
  let insertedParentId = 100;
  const connection = {
    async beginTransaction() { transactions.push("begin"); },
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.includes("FROM main_menu_state s")) {
        return [sql.includes("p.published = TRUE")
          ? rows.map((row) => ({ ...row, version, pageUrl: row.pagePublished === 0 ? null : row.pageUrl }))
          : rows.map((row) => ({ ...row, version }))];
      }
      if (sql.includes("FROM main_menu_state")) return [[{ version }]];
      if (sql.includes("FROM pages WHERE published = TRUE")) {
        return [publishedPageIds.map((id) => ({ id, page_title: "Member Benefits" }))];
      }
      if (sql.startsWith("INSERT INTO main_menu_items")) return [{ insertId: ++insertedParentId }];
      if (sql.startsWith("INSERT INTO main_menu_children") && failInsert) throw new Error("database write failed");
      if (sql.startsWith("INSERT INTO main_menu_children")) return [{ insertId: 1 }];
      if (sql.startsWith("DELETE FROM main_menu_items")) return [{ affectedRows: 2 }];
      if (sql.startsWith("UPDATE main_menu_state")) return [{ affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    },
    async commit() { transactions.push("commit"); },
    async rollback() { transactions.push("rollback"); },
    async end() { transactions.push("end"); },
  };
  return { connection, calls, transactions };
}

test("admin menu reads preserve ordering and expose unavailable page metadata", async () => {
  const fixture = fakeConnection();
  const store = createMainMenuStore(async () => fixture.connection);
  const result = await store.getAdminMenu();

  assert.equal(result.version, 1);
  assert.deepEqual(result.items.map((item) => item.title), ["Charter", "Membership"]);
  assert.equal(result.items[0].children.length, 0);
  assert.deepEqual(result.items[1].children.map((child) => [child.label, child.published]), [
    ["Benefits", true],
    ["Draft page", false],
    ["Deleted page", null],
  ]);
  assert.equal(result.items[1].children[2].pageTitle, "Removed page title");
  assert.match(fixture.calls[0].sql, /ORDER BY i\.display_order, i\.id, c\.display_order, c\.id/);
  assert.deepEqual(fixture.transactions, ["end"]);
});

test("public menu reads keep labels but omit links to unpublished pages", async () => {
  const fixture = fakeConnection();
  const store = createMainMenuStore(async () => fixture.connection);
  const result = await store.getPublicMenu();

  assert.deepEqual(result, [
    { title: "Charter", pageUrl: null, children: [] },
    { title: "Membership", pageUrl: null, children: [
      { label: "Benefits", pageUrl: "member-benefits" },
      { label: "Draft page", pageUrl: null },
      { label: "Deleted page", pageUrl: null },
    ] },
  ]);
  assert.match(fixture.calls[0].sql, /p\.published = TRUE/);
  assert.equal(fixture.transactions.at(-1), "end");
});

test("menu save locks its version, accepts published page IDs, and atomically replaces ordered rows", async () => {
  const fixture = fakeConnection({ version: 4 });
  const store = createMainMenuStore(async () => fixture.connection);
  const result = await store.saveMenu({
    version: 4,
    items: [
      { title: "Membership", pageId: 7, children: [{ label: "Benefits", pageId: 7 }, { label: "FAQ", pageId: null }] },
      { title: "Charter", children: [] },
    ],
  });

  assert.deepEqual(result, { version: 5 });
  assert.match(fixture.calls[0].sql, /FOR UPDATE/);
  const pageCheck = fixture.calls.find(({ sql }) => sql.includes("FROM pages WHERE published = TRUE"));
  assert.deepEqual(pageCheck.values, [[7]]);
  assert.deepEqual(fixture.calls.filter(({ sql }) => sql.startsWith("INSERT INTO main_menu_items"))
    .map(({ values }) => values), [["Membership", 0, 7, "Member Benefits"], ["Charter", 1, null, null]]);
  assert.deepEqual(fixture.calls.filter(({ sql }) => sql.startsWith("INSERT INTO main_menu_children"))
    .map(({ values }) => values.slice(1)), [
    ["Benefits", 7, "Member Benefits", 0],
    ["FAQ", null, null, 1],
  ]);
  assert.deepEqual(fixture.transactions, ["begin", "commit", "end"]);
});

test("a menu at the maximum version cannot overflow its unsigned database column", async () => {
  const fixture = fakeConnection({ version: 0xffffffff });
  const store = createMainMenuStore(async () => fixture.connection);

  await assert.rejects(store.saveMenu({ version: 0xffffffff, items: [] }),
    (error) => error instanceof MainMenuError && error.status === 409);
  assert.equal(fixture.calls.some(({ sql }) => sql.startsWith("DELETE FROM main_menu_items")), false);
  assert.deepEqual(fixture.transactions, ["begin", "rollback", "end"]);
});

test("stale menu saves return a conflict and leave stored rows untouched", async () => {
  const fixture = fakeConnection({ version: 5 });
  const store = createMainMenuStore(async () => fixture.connection);

  await assert.rejects(store.saveMenu({ version: 4, items: [] }),
    (error) => error instanceof MainMenuError && error.status === 409);
  assert.equal(fixture.calls.some(({ sql }) => sql.startsWith("DELETE FROM main_menu_items")), false);
  assert.deepEqual(fixture.transactions, ["begin", "rollback", "end"]);
});

test("unpublished page targets are rejected and failed replacements roll back", async () => {
  const fixture = fakeConnection({ publishedPageIds: [] });
  const store = createMainMenuStore(async () => fixture.connection);

  await assert.rejects(store.saveMenu({
    version: 1,
    items: [{ title: "Membership", children: [{ label: "Benefits", pageId: 7 }] }],
  }), (error) => error instanceof MainMenuError && error.status === 400);
  assert.equal(fixture.calls.some(({ sql }) => sql.startsWith("DELETE FROM main_menu_items")), false);
  assert.deepEqual(fixture.transactions, ["begin", "rollback", "end"]);
});

test("database failures during replacement roll back and close the connection", async () => {
  const fixture = fakeConnection({ failInsert: true });
  const store = createMainMenuStore(async () => fixture.connection);

  await assert.rejects(store.saveMenu({
    version: 1,
    items: [{ title: "Membership", children: [{ label: "Benefits", pageId: null }] }],
  }), /database write failed/);
  assert.deepEqual(fixture.transactions, ["begin", "rollback", "end"]);
});
