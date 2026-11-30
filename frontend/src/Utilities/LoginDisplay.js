// Decoded claims are for display only; authorization remains server-side.
export function loginSessionFromCookies(cookies, now = Date.now()) {
  const cookie = cookies.split(";").map((value) => value.trim()).find((value) => value.startsWith("loginToken="));
  if (!cookie) return null;
  const token = decodeURIComponent(cookie.slice("loginToken=".length));
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) throw new Error("Invalid login token format.");
  const encoded = parts[1].replaceAll("-", "+").replaceAll("_", "/");
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const claims = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  const expiresAt = claims?.exp * 1000;
  if (typeof claims?.exp !== "number" || !Number.isFinite(expiresAt) || expiresAt <= now) return null;
  return { token, claims, expiresAt };
}

export function loginDisplayFromCookies(cookies, now = Date.now()) {
  const session = loginSessionFromCookies(cookies, now);
  if (!session || typeof session.claims.first_name !== "string" || !session.claims.first_name.trim()) return null;
  return { firstName: session.claims.first_name.trim(), expiresAt: session.expiresAt };
}
