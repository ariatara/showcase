export class GoogleError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function authoritativeEmail({ email, hd }) {
  return email.toLowerCase().endsWith("@gmail.com") || Boolean(hd);
}

export async function verifyGoogle(client, clientId, credential) {
  if (typeof credential !== "string" || !credential || credential.length > 12000) {
    throw new GoogleError(400, "A Google credential is required.");
  }
  const invalid = new GoogleError(401, "Google sign-in failed. Please retry.");
  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    // Library errors can include the submitted credential.
    throw invalid;
  }
  if (!payload || payload.aud !== clientId || !["accounts.google.com", "https://accounts.google.com"].includes(payload.iss) ||
      !Number.isSafeInteger(payload.exp) || payload.exp <= Date.now() / 1000 || payload.email_verified !== true ||
      typeof payload.sub !== "string" || !/^[!-~]{1,255}$/.test(payload.sub) ||
      typeof payload.email !== "string" || payload.email.length > 128 || !/^[^\s@]+@[^\s@]+$/.test(payload.email) ||
      typeof payload.nonce !== "string" || !/^[\w-]{43}$/.test(payload.nonce)) throw invalid;
  const { sub, email, nonce, given_name, family_name, hd } = payload;
  return { sub, email, nonce, given_name, family_name, hd };
}
