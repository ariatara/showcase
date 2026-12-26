import Express from "express";
import { rateLimit } from "express-rate-limit";
import { OAuth2Client } from "google-auth-library";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import BCrypt from "bcrypt";
import AuthenticateToken from "../Middlewares/TokenValidation.js";
import { csrfToken } from "../Middlewares/CommerceAuthorization.js";
import { GoogleStore } from "../Utilities/GoogleStore.js";
import { GoogleError, verifyGoogle, authoritativeEmail } from "../Utilities/GoogleIdentity.js";
import { sendLogin } from "../Utilities/LoginSession.js";

const random = () => randomBytes(32).toString("base64url");
const validCode = value => typeof value === "string" && /^[\w-]{43}$/.test(value);
const fail = (res, status, message) => res.status(status).json({ login_status: false, Error: message });

function handle(action) {
  return async (req, res) => {
    try {
      await action(req, res);
    } catch (error) {
      if (error instanceof GoogleError) return fail(res, error.status, error.message);
      if (error.code === "ER_DUP_ENTRY" || error.status === 409) {
        return fail(res, 409, "An account or link already exists. Sign in and check Account Settings.");
      }
      return fail(res, 503, "Google sign-in is temporarily unavailable. Please retry.");
    }
  };
}

function binding(req, purpose, cookie) {
  const hash = createHash("sha256").update(cookie);
  if (purpose === "link") hash.update(":" + req.principal.id + ":" + req.cookies.loginToken);
  return hash.digest();
}

function name(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 128) {
    throw new GoogleError(400, "Enter a first and last name of up to 128 characters each.");
  }
  return value.trim();
}

export function googleRouters(store, config, client = new OAuth2Client()) {
  const google = new GoogleStore(store);
  const user = Express.Router(), account = Express.Router();
  const limiter = rateLimit({ windowMs: 60000, limit: 30, standardHeaders: true, legacyHeaders: false,
    handler: (req, res) => fail(res, 429, "Too many requests. Please retry later.") });
  const parse = Express.json({ limit: "16kb" });
  const cookieName = purpose => (config.secure ? "__Host-" : "") + "google_" + purpose;

  async function issue(req, res, purpose, identity) {
    const cookie = random(), nonce = random();
    await google.issue(nonce, binding(req, purpose, cookie), purpose, identity);
    res.cookie(cookieName(purpose), cookie, { httpOnly: true, sameSite: "lax", secure: config.secure,
      path: "/", maxAge: 300000 });
    return nonce;
  }

  async function consume(req, purpose, nonce) {
    const cookie = req.cookies[cookieName(purpose)];
    if (!validCode(cookie) || !validCode(nonce)) throw new GoogleError(401, "Please start again.");
    return google.consume(nonce, binding(req, purpose, cookie), purpose);
  }

  user.get("/config", (req, res) => res.set("Cache-Control", "no-store").json({ enabled: config.enabled }));
  for (const router of [user, account]) {
    router.use((req, res, next) => {
      res.set("Cache-Control", "no-store");
      if (!config.enabled) return fail(res, 404, "Google sign-in is disabled.");
      if (req.method === "GET" || req.method === "HEAD") return next();
      if (req.get("Origin") !== config.origin) return fail(res, 403, "Invalid request origin.");
      if (!req.is("application/json")) return fail(res, 400, "JSON required.");
      limiter(req, res, limitError => {
        if (limitError) return fail(res, 503, "Google sign-in is temporarily unavailable.");
        parse(req, res, error => {
          if (error || !req.body || Array.isArray(req.body)) {
            return fail(res, error?.status === 413 ? 413 : 400, "Invalid Google request.");
          }
          next();
        });
      });
    });
  }

  user.post("/challenge", handle(async (req, res) => {
    res.json({ nonce: await issue(req, res, "signin"), clientId: config.clientId });
  }));
  user.post("/sign-in", handle(async (req, res) => {
    const identity = await verifyGoogle(client, config.clientId, req.body.credential);
    await consume(req, "signin", identity.nonce);
    const session = await google.resolve(identity);
    if (session) return sendLogin(res, session.account, session.roles);
    if (!config.signup || !authoritativeEmail(identity)) {
      throw new GoogleError(403, "Google signup is unavailable for this address. Use password signup.");
    }
    res.json({ intent: await issue(req, res, "signup", identity), account_email: identity.email,
      first_name: identity.given_name || "", last_name: identity.family_name || "" });
  }));
  user.post("/sign-up", handle(async (req, res) => {
    if (!config.signup) throw new GoogleError(403, "Google signup is paused.");
    if (req.body.agreement !== true) throw new GoogleError(400, "Accept the account agreement.");
    const first = name(req.body.first_name), last = name(req.body.last_name);
    const proof = await consume(req, "signup", req.body.intent);
    const session = await google.register(proof, first, last);
    sendLogin(res, session.account, session.roles);
  }));

  account.use(AuthenticateToken);
  account.get("/", handle(async (req, res) => {
    const { linked, account: current } = await google.status(req.principal);
    res.json({ linked, csrf: csrfToken(req), email: current.account_email });
  }));
  account.use((req, res, next) => {
    const csrf = req.get("X-Google-CSRF");
    if (!/^[a-f0-9]{64}$/.test(csrf || "") || !timingSafeEqual(Buffer.from(csrf), Buffer.from(csrfToken(req)))) {
      return fail(res, 403, "Reload Account Settings and try again.");
    }
    next();
  });
  account.post("/challenge", handle(async (req, res) => {
    const { account: current, linked } = await google.status(req.principal);
    const password = req.body.account_password;
    if (linked || !current.account_password || typeof password !== "string" || !password ||
        !await BCrypt.compare(password, current.account_password)) {
      throw new GoogleError(403, "Unable to confirm your password.");
    }
    res.json({ nonce: await issue(req, res, "link"), clientId: config.clientId });
  }));
  account.post("/link", handle(async (req, res) => {
    const identity = await verifyGoogle(client, config.clientId, req.body.credential);
    await consume(req, "link", identity.nonce);
    await google.link(req.principal, identity);
    res.json({ linked: true });
  }));
  return { public: user, account };
}
