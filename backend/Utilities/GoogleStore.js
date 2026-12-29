import { ROLES } from "../Configurations/Roles.js";
import { GoogleError } from "./GoogleIdentity.js";

const denied = () => new GoogleError(403, "Google sign-in is unavailable for this account. Use password sign-in.");
const conflict = () => new GoogleError(409, "Sign in with your password and link Google from Account Settings.");

async function loadAccount(db, id) {
  const [[account]] = await db.execute(
    "SELECT id,first_name,last_name,account_email,account_password FROM accounts WHERE id=? FOR UPDATE", [id]);
  if (!account) throw denied();
  const [rows] = await db.execute("SELECT account_role FROM account_roles WHERE account_email=? FOR SHARE",
    [account.account_email]);
  const roles = rows.map(row => row.account_role);
  if (!roles.length || roles.includes(ROLES.ADMINISTRATOR)) throw denied();
  return { account, roles };
}

async function currentAccount(db, principal) {
  if (!Number.isSafeInteger(principal?.id) || !principal.email) throw denied();
  const { account } = await loadAccount(db, principal.id);
  if (account.account_email !== principal.email) throw denied();
  const [[link]] = await db.execute("SELECT account_id FROM google_identities WHERE account_id=?", [principal.id]);
  return { account, linked: Boolean(link) };
}

export class GoogleStore {
  constructor(store) {
    this.store = store;
  }

  issue(nonce, binding, purpose, identity) {
    return this.store.transaction(async db => {
      await db.query("DELETE FROM google_challenges WHERE expires_at <= NOW() ORDER BY expires_at LIMIT 100");
      await db.execute(`INSERT INTO google_challenges(nonce,binding,purpose,subject,email,expires_at)
        VALUES(?,?,?,?,?,DATE_ADD(NOW(), INTERVAL 5 MINUTE))`,
      [nonce, binding, purpose, identity?.sub ?? null, identity?.email ?? null]);
    });
  }

  // Commit consumption separately so a failed account operation cannot revive a proof.
  consume(nonce, binding, purpose) {
    return this.store.transaction(async db => {
      const [[proof]] = await db.execute(`SELECT subject,email FROM google_challenges
        WHERE nonce=? AND binding=? AND purpose=? AND expires_at>NOW() FOR UPDATE`, [nonce, binding, purpose]);
      if (!proof) throw new GoogleError(401, "Google confirmation expired. Please start again.");
      await db.execute("DELETE FROM google_challenges WHERE nonce=?", [nonce]);
      return proof;
    });
  }

  resolve({ sub, email }) {
    return this.store.transaction(async db => {
      const [[link]] = await db.execute("SELECT account_id FROM google_identities WHERE subject=?", [sub]);
      if (link) return loadAccount(db, link.account_id);
      const [[existing]] = await db.execute("SELECT id FROM accounts WHERE account_email=?", [email]);
      if (existing) throw conflict();
      return null;
    });
  }

  register({ subject, email }, firstName, lastName) {
    return this.store.transaction(async db => {
      const [result] = await db.execute(`INSERT INTO accounts(first_name,last_name,account_email,account_password)
        VALUES(?,?,?,NULL)`, [firstName, lastName, email]);
      await db.execute("INSERT INTO account_roles(account_email,account_role) VALUES(?,?)", [email, ROLES.NONMEMBER]);
      await db.execute("INSERT INTO google_identities(account_id,subject) VALUES(?,?)", [result.insertId, subject]);
      return loadAccount(db, result.insertId);
    });
  }

  status(principal) {
    return this.store.transaction(db => currentAccount(db, principal));
  }

  link(principal, { sub, email }) {
    return this.store.transaction(async db => {
      const { account, linked } = await currentAccount(db, principal);
      if (linked) throw new GoogleError(409, "This account is already linked.");
      if (!account.account_password || account.account_email.toLowerCase() !== email.toLowerCase()) {
        throw new GoogleError(403, "Choose the Google email matching this account.");
      }
      await db.execute("INSERT INTO google_identities(account_id,subject) VALUES(?,?)", [account.id, sub]);
    });
  }
}
