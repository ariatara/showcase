import test from "node:test";
import assert from "node:assert/strict";
import Express from "express";
import CookieParser from "cookie-parser";
import MySQL from "mysql2/promise";
import JWToken from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import { SECRETS } from "../Configurations/Secrets.js";
import { ROLES } from "../Configurations/Roles.js";
import { createPageUserAccess } from "../Controllers/PageAccess.js";
import { createAdminMainMenuRouter, createPublicMainMenuRouter } from "../Routes/MainMenuRoutes.js";
import { runSql } from "./CommerceFixtures.js";

test("main menu migration is idempotent and APIs enforce roles, persistence, versions, and published page links",
  { skip: process.env.EVENT_TEST_MYSQL !== "1" }, async (t) => {
    const options = {
      host: process.env.MYSQL_TEST_HOST || "localhost",
      port: Number(process.env.MYSQL_TEST_PORT || 3306),
      user: process.env.MYSQL_TEST_USER || "root",
      password: process.env.MYSQL_TEST_PASSWORD,
    };
    const db = await MySQL.createConnection(options);
    const database = `showcase_main_menu_${randomUUID().replaceAll("-", "")}`;
    let created = false;
    t.after(async () => {
      try {
        if (created) await db.query(`DROP DATABASE \`${database}\``);
      } finally {
        await db.end();
      }
    });

    await db.query(`CREATE DATABASE \`${database}\``);
    created = true;
    await db.changeUser({ database });
    await runSql(db, "./Fixtures/BackendBeforeCommerce.mysql.sql", database);

    const connectionFactory = () => MySQL.createConnection({ ...options, database });
    const app = Express();
    app.use(Express.json(), CookieParser());
    app.use("/auth/mainMenu", createAdminMainMenuRouter(connectionFactory));
    app.use("/user/mainMenu", createPublicMainMenuRouter(connectionFactory));
    app.get("/user/pages/:page_url", createPageUserAccess({
      query(sql, values, callback) {
        db.query(sql, values).then(([rows]) => callback(null, rows), callback);
      },
    }));
    const server = await new Promise((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    t.after(() => new Promise((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve())));

    const url = `http://127.0.0.1:${server.address().port}`;
    const token = (role) => JWToken.sign({ account_roles: [role] }, SECRETS.SITEKEY, { expiresIn: "5m" });
    const request = async (path, method = "GET", body, credential) => {
      const response = await fetch(`${url}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...(credential ? { Cookie: `loginToken=${credential}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { code: response.status, ...(await response.json()) };
    };
    const adminToken = token(ROLES.ADMINISTRATOR);
    const memberToken = token(ROLES.MEMBER);

    for (const result of [
      await request("/user/mainMenu"),
      await request("/auth/mainMenu", "GET", undefined, adminToken),
    ]) {
      assert.equal(result.code, 503);
      assert.match(result.Error, /migrations 031 and 032/);
    }

    await runSql(db, "../../datastore/Migrations/031_editable_main_menu.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/032_main_menu_item_links.mysql.sql", database);
    const seededPublicMenu = await request("/user/mainMenu");
    assert.equal(seededPublicMenu.code, 200);
    assert.equal(seededPublicMenu.Result.length, 7);
    assert.equal(seededPublicMenu.Result.flatMap((item) => item.children).length, 23);

    assert.equal((await request("/auth/mainMenu")).code, 400);
    assert.equal((await request("/auth/mainMenu", "GET", undefined, memberToken)).code, 403);
    const initial = await request("/auth/mainMenu", "GET", undefined, adminToken);
    assert.equal(initial.Status, true);
    assert.deepEqual(initial.Result.items.map((item) => item.title), [
      "Charter", "Membership", "Events", "Youth of Uttoron (YOU)", "Resources", "Fund Raising", "About Us",
    ]);
    assert.equal(initial.Result.items[1].children[0].label, "Membership Benefits");

    const [pageResult] = await db.query(
      "INSERT INTO pages (url, page_title, page_content, published) VALUES (?, ?, ?, TRUE)",
      ["menu_member_info", "Menu Member Info", "Member information"]
    );
    const save = await request("/auth/mainMenu", "PUT", {
      version: initial.Result.version,
      items: [{ title: "Membership", pageId: pageResult.insertId, children: [{ label: "Member info", pageId: pageResult.insertId }] }],
    }, adminToken);
    assert.equal(save.code, 200);
    assert.equal(save.Result.version, initial.Result.version + 1);

    const publicMenu = await request("/user/mainMenu");
    assert.deepEqual(publicMenu.Result, [{
      title: "Membership",
      pageUrl: "menu_member_info",
      children: [{ label: "Member info", pageUrl: "menu_member_info" }],
    }]);

    await db.query("UPDATE pages SET published = FALSE WHERE id = ?", [pageResult.insertId]);
    const unpublishedMenu = await request("/user/mainMenu");
    assert.equal(unpublishedMenu.Result[0].pageUrl, null);
    assert.deepEqual(unpublishedMenu.Result[0].children, [{ label: "Member info", pageUrl: null }]);
    const unpublishedPage = await request("/user/pages/menu_member_info");
    assert.equal(unpublishedPage.code, 404);

    const stale = await request("/auth/mainMenu", "PUT", {
      version: initial.Result.version,
      items: [],
    }, adminToken);
    assert.equal(stale.code, 409);

    const invalidTarget = await request("/auth/mainMenu", "PUT", {
      version: save.Result.version,
      items: [{ title: "Membership", children: [{ label: "Draft", pageId: pageResult.insertId }] }],
    }, adminToken);
    assert.equal(invalidTarget.code, 400);
    const invalidParent = await request("/auth/mainMenu", "PUT", {
      version: save.Result.version,
      items: [{ title: "Membership", pageId: pageResult.insertId, children: [] }],
    }, adminToken);
    assert.equal(invalidParent.code, 400);

    const unchanged = await request("/auth/mainMenu", "GET", undefined, adminToken);
    assert.equal(unchanged.Result.version, save.Result.version);
    assert.equal(unchanged.Result.items[0].pageId, pageResult.insertId);
    assert.equal(unchanged.Result.items[0].children[0].pageId, pageResult.insertId);
    await db.query("DELETE FROM pages WHERE id = ?", [pageResult.insertId]);
    const deletedTarget = await request("/auth/mainMenu", "GET", undefined, adminToken);
    assert.equal(deletedTarget.Result.items[0].pageId, null);
    assert.equal(deletedTarget.Result.items[0].pageTitle, "Menu Member Info");
    assert.equal(deletedTarget.Result.items[0].children[0].pageId, null);
    assert.equal(deletedTarget.Result.items[0].children[0].pageTitle, "Menu Member Info");
    const publicAfterDelete = await request("/user/mainMenu");
    assert.equal(publicAfterDelete.Result[0].children[0].pageUrl, null);

    await runSql(db, "../../datastore/Migrations/031_editable_main_menu.mysql.sql", database);
    const afterRerun = await request("/auth/mainMenu", "GET", undefined, adminToken);
    assert.equal(afterRerun.Result.items[0].children[0].label, "Member info");
  });
