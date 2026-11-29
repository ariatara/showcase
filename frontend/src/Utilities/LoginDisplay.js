// Decoded claims are for display only; authorization remains server-side.
export function loginDisplayFromCookies(cookies, now = Date.now()) {
  const cookie = cookies.split(";").map((value) => value.trim()).find((value) => value.startsWith("loginToken="));
  if (!cookie) return null;
  const parts = decodeURIComponent(cookie.slice("loginToken=".length)).split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) throw new Error("Invalid login token format.");
  const encoded = parts[1].replaceAll("-", "+").replaceAll("_", "/");
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const claims = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  const expiresAt = claims?.exp * 1000;
  if (typeof claims?.exp !== "number" || !Number.isFinite(expiresAt) || expiresAt <= now ||
      typeof claims?.first_name !== "string" || !claims.first_name.trim()) return null;
  return { firstName: claims.first_name.trim(), expiresAt };
}
