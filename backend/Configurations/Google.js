export function googleConfig(env, origin) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim() || "";
  const url = URL.canParse(origin) ? new URL(origin) : null;
  const secure = url?.protocol === "https:";
  const local = url?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const enabled = env.GOOGLE_LOGIN_ENABLED === "true" && (secure || local) && url.origin === origin &&
    /^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId);
  return { clientId, origin, enabled, secure, signup: enabled && env.GOOGLE_SIGNUP_ENABLED === "true" };
}
