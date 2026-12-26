import { randomUUID } from "node:crypto";
import JWToken from "jsonwebtoken";
import { SECRETS } from "../Configurations/Secrets.js";

export function sendLogin(response, { id, first_name, last_name, account_email }, roles) {
  const account = { id, first_name, last_name, account_email, account_roles: roles };
  const token = JWToken.sign(account, SECRETS.SITEKEY, { expiresIn: "1h", jwtid: randomUUID() });
  response.cookie("loginToken", token);
  return response.json({ login_status: true, ...account, login_expiry: JWToken.decode(token).exp });
}
