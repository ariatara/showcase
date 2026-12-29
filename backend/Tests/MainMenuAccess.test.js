import test from "node:test";
import assert from "node:assert/strict";
import { createMainMenuHandlers } from "../Controllers/MainMenuAccess.js";
import { MainMenuError } from "../Utilities/MainMenuValidation.js";

function invoke(handler, request = {}) {
  return handler(request, {
    code: 200,
    status(code) { this.code = code; return this; },
    json(data) { return { code: this.code, ...data }; },
  });
}

test("menu handlers return the repository response envelope for admin and public reads", async () => {
  const adminMenu = { version: 3, items: [{ title: "Membership", children: [] }] };
  const publicMenu = [{ title: "Membership", children: [] }];
  const handlers = createMainMenuHandlers({
    getAdminMenu: async () => adminMenu,
    getPublicMenu: async () => publicMenu,
    saveMenu: async () => ({ version: 4 }),
  });

  assert.deepEqual(await invoke(handlers.getAdminMenu), { code: 200, Status: true, Result: adminMenu });
  assert.deepEqual(await invoke(handlers.getPublicMenu), { code: 200, Status: true, Result: publicMenu });
});

test("menu save handler forwards the body and returns the incremented version", async () => {
  const payload = { version: 3, items: [] };
  let received;
  const handlers = createMainMenuHandlers({
    getAdminMenu: async () => ({ version: 3, items: [] }),
    getPublicMenu: async () => [],
    saveMenu: async (body) => { received = body; return { version: 4 }; },
  });

  assert.deepEqual(await invoke(handlers.saveMenu, { body: payload }),
    { code: 200, Status: true, Result: { version: 4 } });
  assert.equal(received, payload);
});

test("menu handlers preserve validation and concurrency error statuses", async () => {
  for (const error of [
    new MainMenuError(400, "Invalid menu."),
    new MainMenuError(409, "Menu changed. Reload before saving."),
  ]) {
    const handlers = createMainMenuHandlers({
      getAdminMenu: async () => { throw error; },
      saveMenu: async () => { throw error; },
      getPublicMenu: async () => { throw error; },
    });

    test("menu reads give an actionable error when the database schema is missing", async () => {
      const missingTable = Object.assign(new Error("Table does not exist"), { code: "ER_NO_SUCH_TABLE" });
      const read = async () => { throw missingTable; };
      const handlers = createMainMenuHandlers({ getAdminMenu: read, getPublicMenu: read, saveMenu: read });

      for (const handler of [handlers.getAdminMenu, handlers.getPublicMenu]) {
        const result = await invoke(handler);
        assert.equal(result.code, 503);
        assert.equal(result.Status, false);
        assert.match(result.Error, /migrations 031 and 032/);
      }
    });
    const result = await invoke(handlers.saveMenu, { body: {} });
    assert.equal(result.code, error.status);
    assert.deepEqual({ Status: result.Status, Error: result.Error }, { Status: false, Error: error.message });
  }
});
