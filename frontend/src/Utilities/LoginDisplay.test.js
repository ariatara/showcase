import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { loginDisplayFromCookies, loginSessionFromCookies } from "./LoginDisplay.js";

const now = 1700000000000;
const cookie = (claims) => `other=value; loginToken=header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;

test("cart session detection does not require a display name or treat decoded roles as authorization", () => {
  const session = loginSessionFromCookies(cookie({ exp: now / 1000 + 60 }), now);
  assert.equal(session.expiresAt, now + 60000);
  assert.equal(session.claims.first_name, undefined);
  assert.ok(session.token);
  assert.equal(loginSessionFromCookies(cookie({ exp: now / 1000 }), now), null);
});

test("navigation decodes the first_name JWT claim, including Unicode, without using other name fields", () => {
  assert.deepEqual(loginDisplayFromCookies(cookie({ first_name: "  Jos\u00e9  ", last_name: "Hidden", exp: now / 1000 + 60 }), now),
    { firstName: "Jos\u00e9", expiresAt: now + 60000 });
});

test("guests, expired tokens and tokens without a usable first name have no displayed identity", () => {
  assert.equal(loginDisplayFromCookies("", now), null);
  for (const claims of [{ first_name: "Alex", exp: now / 1000 }, { first_name: "Alex" },
    { first_name: " ", exp: now / 1000 + 60 }, { first_name: {}, exp: now / 1000 + 60 }]) {
    assert.equal(loginDisplayFromCookies(cookie(claims), now), null);
  }
});

test("malformed login cookies report a parsing error instead of returning a name", () => {
  for (const value of ["broken", "header.%%%.signature", "header.bm90LWpzb24.signature"]) {
    assert.throws(() => loginDisplayFromCookies(`loginToken=${value}`, now));
  }
});
