import test from "node:test";
import assert from "node:assert/strict";
import Express from "express";
import CookieParser from "cookie-parser";
import BCrypt from "bcrypt";
import { commerceDatabase, mysqlEnabled, runSql } from "./CommerceFixtures.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";
import { googleRouters } from "../Routes/GoogleRoutes.js";
import { passwordLogin, passwordReset } from "../Controllers/PasswordAccess.js";

const origin = "http://localhost:5173";
const clientId = "test.apps.googleusercontent.com";
const migration = "../../datastore/Migrations/033_google_login.mysql.sql";
const fields = { first_name: "Alex", last_name: "Person", agreement: true };

test("migration matches the fresh password and Google tables and preserves existing accounts", { skip: !mysqlEnabled }, async t => {
  const { db } = await commerceDatabase(t);
  const schema = async () => Promise.all(["google_identities", "google_challenges", "accounts"].map(async table =>
    (await db.query("SHOW CREATE TABLE " + table))[0][0]["Create Table"].replace(/ AUTO_INCREMENT=\d+/, "")));
  const fresh = await schema();
  await db.query("DROP TABLE google_challenges,google_identities");
  await db.query("ALTER TABLE accounts MODIFY account_password VARCHAR(256) NOT NULL");
  await db.query("INSERT INTO accounts VALUES(550,'Test','User','local@example.org','existing')");
  const [[{ database }]] = await db.query("SELECT DATABASE() AS `database`");
  await runSql(db, migration, database);
  assert.deepEqual(await schema(), fresh);
  assert.equal((await db.query("SELECT account_password FROM accounts WHERE id=550"))[0][0].account_password, "existing");
});

async function fixture(t) {
  const { db, connect } = await commerceDatabase(t);
  const config = { clientId, origin, enabled: true, secure: false, signup: true };
  const client = { verifyIdToken: async ({ idToken }) => ({ getPayload: () => ({
    iss: "https://accounts.google.com", aud: clientId, exp: Math.floor(Date.now()/1000) + 300,
    sub: "abc", given_name: "Alice", family_name: "Person", email: "alex@gmail.com", email_verified: true,
    ...JSON.parse(idToken),
  }) }) };
  const app = Express();
  const routes = googleRouters(new CommerceStore(connect), config, client);
  app.use(CookieParser());
  app.use("/user/google", routes.public);
  app.use("/account/google", routes.account);
  app.use(Express.json());
  app.post("/password", passwordLogin(db.connection));
  const reset = passwordReset(db.connection);
  app.post("/reset", reset.generatePasswordCode);
  app.post("/finish", reset.resetAccountPassword);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  function browser() {
    const cookies = new Map();
    return async (path, data, headers = {}) => {
      const response = await fetch("http://127.0.0.1:" + server.address().port + path, {
        method: data ? "POST" : "GET",
        headers: { Origin: origin, "Content-Type": "application/json", Cookie: [...cookies.values()].join("; "), ...headers },
        body: JSON.stringify(data),
      });
      for (const cookie of response.headers.getSetCookie()) {
        if (!cookie.startsWith("loginToken=")) assert.match(cookie, /HttpOnly/i);
        cookies.set(cookie.split("=")[0], cookie.split(";")[0]);
      }
      return { status: response.status, ...await response.json() };
    };
  }
  return { db, browser, config };
}

const challenge = async request => (await request("/user/google/challenge", {})).nonce;
const signIn = async (request, claims = {}) => request("/user/google/sign-in", {
  credential: JSON.stringify({ nonce: await challenge(request), ...claims }),
});

test("browser-bound single-use Google signup creates only a Non-member and preserves the account on return", { skip: !mysqlEnabled }, async t => {
  const { db, browser, config } = await fixture(t);
  const request = browser();
  const pending = await signIn(request);
  assert.equal(pending.first_name, "Alice");
  assert.ok(pending.intent);
  const signup = { ...fields, intent: pending.intent, account_roles: ["Administrator"], account_email: "other@example.org" };
  assert.equal((await browser()("/user/google/sign-up", signup)).status, 401);
  assert.equal((await request("/user/google/sign-up", { ...signup, agreement: false })).status, 400);
  const created = await request("/user/google/sign-up", signup);
  assert.deepEqual(created.account_roles, ["Non-member"]);
  assert.equal(created.account_email, "alex@gmail.com");
  assert.equal(created.first_name, "Alex");
  assert.equal((await request("/user/google/sign-up", signup)).status, 401);
  assert.equal((await db.query("SELECT account_password FROM accounts WHERE id=?", [created.id]))[0][0].account_password, null);
  const local = { account_email: created.account_email, account_password: "test" };
  assert.equal((await request("/password", local)).login_status, false);
  assert.equal((await request("/reset", local)).Status, false);
  await db.execute("INSERT INTO password_reset(account_email, reset_code) VALUES(?,123456)", [created.account_email]);
  assert.equal((await request("/finish", { ...local, reset_code: 123456 })).Status, false);
  config.signup = false;
  assert.equal((await signIn(browser(), { sub: "new", email: "sam@gmail.com" })).status, 403);
  const returned = await signIn(browser(), { email: "changed@gmail.com" });
  assert.equal(returned.id, created.id);
  assert.equal(returned.account_email, created.account_email);
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES(?,'Administrator')", [created.account_email]);
  assert.equal((await signIn(browser())).status, 403);
});

test("existing accounts require explicit password-confirmed linking with session CSRF and matching email", { skip: !mysqlEnabled }, async t => {
  const { db, browser } = await fixture(t);
  const request = browser();
  const local = { account_email: "alex@gmail.com", account_password: "example-test-only" };
  await db.query("INSERT INTO accounts VALUES(501,'A','Person',?,?)", [local.account_email, await BCrypt.hash(local.account_password, 4)]);
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES(?,'Member')", [local.account_email]);
  assert.equal((await signIn(request)).status, 409);
  const reset = await request("/reset", local);
  assert.equal(reset.Status, true);
  assert.equal((await request("/finish", { ...local, reset_code: reset.reset_code })).Status, true);
  assert.equal((await request("/password", local)).id, 501);
  const csrf = { "X-Google-CSRF": (await request("/account/google")).csrf };
  const start = () => request("/account/google/challenge", local, csrf);
  const link = (nonce, email = local.account_email) => request("/account/google/link", {
    credential: JSON.stringify({ nonce, email }), id: 1234,
  }, csrf);
  assert.equal((await request("/account/google/challenge", local)).status, 403);
  assert.equal((await request("/account/google/challenge", { account_password: "wrong" }, csrf)).status, 403);
  assert.equal((await link((await start()).nonce, "other@gmail.com")).status, 403);
  const prior = await start();
  await request("/password", local);
  csrf["X-Google-CSRF"] = (await request("/account/google")).csrf;
  assert.equal((await link(prior.nonce)).status, 401);
  const pending = await start();
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES(?,'Administrator')", [local.account_email]);
  assert.equal((await link(pending.nonce)).status, 403);
  await db.query("DELETE FROM account_roles WHERE account_role='Administrator' AND account_email=?", [local.account_email]);
  assert.equal((await link((await start()).nonce)).linked, true);
  assert.equal((await request("/account/google")).linked, true);
  const result = await signIn(browser());
  assert.equal(result.id, 501);
  assert.deepEqual(result.account_roles, ["Member"]);
});

test("reject wrong origin, wrong browser, expired, wrong-purpose and replayed challenges", { skip: !mysqlEnabled }, async t => {
  const { db, browser } = await fixture(t);
  const request = browser();
  assert.equal((await request("/user/google/challenge", {}, { Origin: "https://other.example" })).status, 403);
  assert.equal((await request("/user/google/sign-in", { credential: "a".repeat(17000) })).status, 413);
  assert.equal((await signIn(request, { email: "external@example.org" })).status, 403);
  const proof = { credential: JSON.stringify({ nonce: await challenge(request) }) };
  assert.equal((await browser()("/user/google/sign-in", proof)).status, 401);
  assert.equal((await request("/user/google/sign-in", proof)).status, 200);
  assert.equal((await request("/user/google/sign-in", proof)).status, 401);
  const expired = { credential: JSON.stringify({ nonce: await challenge(request) }) };
  await db.query("UPDATE google_challenges SET expires_at=NOW() - INTERVAL 1 HOUR");
  assert.equal((await request("/user/google/sign-in", expired)).status, 401);
  const wrong = { credential: JSON.stringify({ nonce: await challenge(request) }) };
  await db.query("UPDATE google_challenges SET purpose='link'");
  assert.equal((await request("/user/google/sign-in", wrong)).status, 401);
});

test("concurrent confirmations and duplicate subjects never leave orphan accounts or roles", { skip: !mysqlEnabled }, async t => {
  const { db, browser } = await fixture(t);
  const a = browser(), b = browser(), c = browser();
  const intents = await Promise.all([signIn(a), signIn(b), signIn(c, { email: "other@gmail.com" })]);
  const finish = (request, i) => request("/user/google/sign-up", { ...fields, intent: intents[i].intent });
  assert.deepEqual((await Promise.all([finish(a, 0), finish(b, 1)])).map(r => r.status).sort(), [200, 409]);
  assert.equal((await finish(c, 2)).status, 409);
  for (const table of ["accounts", "account_roles", "google_identities"]) {
    const [rows] = await db.query("SELECT * FROM " + table + (table === "google_identities" ? "" : " WHERE account_email LIKE '%@gmail.com'"));
    assert.equal(rows.length, 1);
  }
});
