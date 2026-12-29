import test from "node:test";
import assert from "node:assert/strict";
import { googleConfig } from "../Configurations/Google.js";
import { verifyGoogle, authoritativeEmail } from "../Utilities/GoogleIdentity.js";

const clientId = "test.apps.googleusercontent.com";
const origin = "http://localhost:5173";
const profile = { sub: "012345", email: "alex@gmail.com", email_verified: true,
  nonce: "n".repeat(43), aud: clientId, exp: Math.floor(Date.now() / 1000) + 300, iss: "https://accounts.google.com" };

test("Google login and registration have independent opt-in gates and require a valid origin", () => {
  const env = { GOOGLE_CLIENT_ID: clientId, GOOGLE_SIGNUP_ENABLED: "true" };
  assert.equal(googleConfig(env, origin).enabled, false);
  env.GOOGLE_LOGIN_ENABLED = "true";
  assert.equal(googleConfig(env, origin).signup, true);
  assert.equal(googleConfig(env, "http://public.example").enabled, false);
  assert.equal(googleConfig({ ...env, GOOGLE_CLIENT_ID: "" }, origin).enabled, false);
  env.GOOGLE_SIGNUP_ENABLED = "false";
  assert.equal(googleConfig(env, origin).signup, false);
  assert.equal(googleConfig(env, origin).enabled, true);
});

test("Google verification passes the configured audience and returns only trusted identity fields", async () => {
  const client = { async verifyIdToken(options) {
    assert.deepEqual(options, { audience: clientId, idToken: "credential" });
    return { getPayload: () => ({ ...profile, account_roles: ["Administrator"] }) };
  } };
  const identity = await verifyGoogle(client, clientId, "credential");
  assert.equal(identity.sub, profile.sub);
  assert.equal(identity.nonce, profile.nonce);
  assert.equal(identity.account_roles, undefined);
  assert.equal(authoritativeEmail(identity), true);
  assert.equal(authoritativeEmail({ email: "alex@example.org" }), false);
  assert.equal(authoritativeEmail({ email: "alex@example.org", hd: "example.org" }), true);
});

test("reject missing, expired, unverified, misdirected and invalid credentials without disclosing provider errors", async () => {
  for (const changes of [{ exp: 0 }, { aud: "other" }, { iss: "other" }, { nonce: undefined },
    { email_verified: false }, { sub: "" }, { email: "x".repeat(129) }]) {
    const client = { verifyIdToken: async () => ({ getPayload: () => ({ ...profile, ...changes }) }) };
    await assert.rejects(verifyGoogle(client, clientId, "credential"), { status: 401 });
  }
  const client = { verifyIdToken: async () => { throw new Error("sensitive provider detail"); } };
  await assert.rejects(verifyGoogle(client, clientId, ""), { status: 400 });
  await assert.rejects(verifyGoogle(client, clientId, "credential"), { status: 401, message: "Google sign-in failed. Please retry." });
});
