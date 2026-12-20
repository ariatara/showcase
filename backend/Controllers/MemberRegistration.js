import { ROLES } from "../Configurations/Roles.js";
import { allocateCartItemId, CommerceStore } from "../Utilities/CommerceStore.js";
import { integer } from "../Utilities/CommerceMoney.js";
import { membershipPrice, removeUnpaidMembership, requireNoEventCartReference } from "../Utilities/MembershipCommerce.js";

const failure = (status, message) => Object.assign(new Error(message), { status });
const editableFields = ["first_name", "last_name", "age_group", "member_email", "membership_category"];
const ownedMemberQuery = `SELECT m.id,m.account_email,m.first_name,m.last_name,m.age_group,m.member_email,m.membership_category,m.membership_date,m.membership_status
  FROM members m JOIN accounts a ON a.account_email=m.account_email JOIN account_roles r ON r.account_email=a.account_email
  WHERE m.id=? AND a.id=? AND a.account_email=? AND r.account_role IN (?,?,?)`;

function requirePrincipal(principal) {
  if (!Number.isSafeInteger(principal?.id) || principal.id < 1 || typeof principal.email !== "string" || !principal.email.trim()) {
    throw failure(401, "Sign in to manage members.");
  }
  return principal;
}

function requireMemberId(value) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw failure(400, "Enter a valid member ID.");
  }
  return Number(value);
}

async function ownedMember(db, id, principal, lock = false) {
  const [[member]] = await db.query(ownedMemberQuery + (lock ? " FOR UPDATE" : ""),
    [id, principal.id, principal.email, ROLES.ADMINISTRATOR, ROLES.MEMBER, ROLES.NONMEMBER]);
  if (!member) throw failure(404, "Member not found or you do not have permission to access it.");
  return member;
}

function memberFailure(response, error, action) {
  const status = error.status || (["ER_DUP_ENTRY", "ER_ROW_IS_REFERENCED_2"].includes(error.code) ? 409 :
    error.code === "ER_NO_REFERENCED_ROW_2" ? 400 :
      ["ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT"].includes(error.code) ? 409 : 500);
  console.error(`Member ${action} failed:`, error.code || status);
  const message = error.status ? error.message : error.code === "ER_ROW_IS_REFERENCED_2" ? "This member is linked to a cart and cannot be deleted." :
    error.code === "ER_DUP_ENTRY" ? "A member with this email address already exists." :
    status === 400 ? "Member options changed. Reload and select a valid age group and membership category." :
      status === 409 ? "Another request changed this account. Please try again." : `Unable to ${action} member. Please try again.`;
  return response.status(status).json({ Status: false, Error: message });
}

async function closeConnection(db) {
  try { await db.end(); }
  catch (error) { console.error("Member connection close failed:", error.code || "UNKNOWN"); }
}

function validateMember(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "Member details are required.");
  const fields = { account_email: 128, first_name: 128, last_name: 128, age_group: 32, member_email: 128, membership_category: 64 };
  const member = {};
  for (const [field, limit] of Object.entries(fields)) {
    if (typeof input[field] !== "string" || !input[field].trim() || [...input[field].trim()].length > limit) {
      throw failure(400, `Enter a valid ${field.replaceAll("_", " ")} (maximum ${limit} characters).`);
    }
    member[field] = input[field].trim();
  }
  for (const field of ["account_email", "member_email"]) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member[field])) throw failure(400, "Enter a valid account and member email address.");
  }
  return member;
}

function createMemberWriteHandler(connect, update) {
  const store = new CommerceStore(connect);
  return async (request, response) => {
    try {
      const principal = requirePrincipal(request.principal);
      const id = update ? requireMemberId(request.params?.id) : undefined;
      const allowedFields = update ? editableFields : ["account_email", ...editableFields];
      if (!request.body || typeof request.body !== "object" || Array.isArray(request.body) ||
        Object.keys(request.body).some((field) => !allowedFields.includes(field))) {
        throw failure(400, "Only member profile fields may be updated.");
      }
      const member = validateMember(update ? { ...request.body, account_email: principal.email } : request.body);
      const result = await store.transaction(async (db) => {
        let account, admin = false;
        if (update) {
          account = await ownedMember(db, id, principal, true);
          if (account.membership_status !== "active") throw failure(409, "Inactive member details cannot be edited. Remove an unpaid membership and register again; pending or paid registrations cannot be changed.");
        } else {
          [[account]] = await db.query("SELECT id,account_email FROM accounts WHERE account_email=? FOR UPDATE", [member.account_email]);
          if (!account) throw failure(404, "Account not found.");
          const [roles] = await db.query(`SELECT r.account_role FROM account_roles r JOIN accounts a ON a.account_email=r.account_email
            WHERE a.id=? AND a.account_email=? FOR SHARE`, [principal.id, principal.email]);
          const allowed = roles.some((row) => [ROLES.ADMINISTRATOR, ROLES.MEMBER, ROLES.NONMEMBER].includes(row.account_role));
          admin = roles.some((row) => row.account_role === ROLES.ADMINISTRATOR);
          if (!allowed || (account.id !== principal.id && !admin)) {
            throw failure(403, "You may only register members for your own account unless you are an administrator.");
          }
        }
        const [[lookup]] = await db.query(`SELECT
          EXISTS(SELECT 1 FROM age_groups WHERE \`group\`=?) AS age_valid,
          EXISTS(SELECT 1 FROM membership_categories WHERE category=?) AS category_valid`, [member.age_group, member.membership_category]);
        if (!lookup.age_valid || !lookup.category_valid) throw failure(400, "Select a valid age group and membership category.");
        if (update) {
          await db.query(`UPDATE members SET first_name=?,last_name=?,age_group=?,member_email=?,membership_category=?
            WHERE id=? AND account_email=?`, [...editableFields.map((field) => member[field]), id, account.account_email]);
          return { id, membership_status: account.membership_status };
        }
        const buyer = !admin ? await store.buyer(db, principal.id, Array.isArray(request.roles) && request.roles.includes(ROLES.MEMBER)) : null;
        const cart = buyer ? await store.loadCart(db, buyer) : null;
        if (cart && cart.lines.length >= 50) throw failure(400, "A cart can contain at most 50 product/member lines. Remove an item before registering another member.");
        const price = buyer ? await membershipPrice(db, member.membership_category) : null;
        if (admin) {
          await db.query(`INSERT INTO account_roles(account_email,account_role) VALUES(?,?)
            ON DUPLICATE KEY UPDATE id=id`, [account.account_email, ROLES.MEMBER]);
        }
        const membershipStatus = admin ? "active" : "inactive";
        let lineId = null;
        if (cart) {
          lineId = await allocateCartItemId(db);
          await db.query("INSERT INTO membership_cart_items(id,cart_id,membership_price_id,account_id,product_quantity) VALUES(?,?,?,?,1)",
            [lineId, cart.id, price.id, buyer.id]);
          await db.query("UPDATE commerce_carts SET version=version+1 WHERE id=?", [cart.id]);
        }
        const [created] = await db.query(`INSERT INTO members(account_email,first_name,last_name,age_group,member_email,membership_category,membership_status,registration_cart_item_id)
          VALUES(?,?,?,?,?,?,?,?)`, [account.account_email, ...editableFields.map((field) => member[field]), membershipStatus, lineId]);
        return { id: created.insertId, membership_status: membershipStatus, ...(cart ? { cart: await store.loadCart(db, buyer) } : {}) };
      });
      return response.json({ Status: true, Result: result });
    } catch (error) {
      return memberFailure(response, error, update ? "update" : "register");
    }

  };
}

export const createMemberRegistrationHandler = (connect) => createMemberWriteHandler(connect, false);
export const createMemberUpdateHandler = (connect) => createMemberWriteHandler(connect, true);

export function createMemberReadHandler(connect) {
  return async (request, response) => {
    try {
      const principal = requirePrincipal(request.principal);
      const id = requireMemberId(request.params?.id);
      const db = await connect();
      let member;
      try { member = await ownedMember(db, id, principal); }
      finally { await closeConnection(db); }
      return response.json({ Status: true, Result: member });
    } catch (error) { return memberFailure(response, error, "load"); }
  };
}

export function createMemberDeleteHandler(connect) {
  const store = new CommerceStore(connect);
  return async (request, response) => {
    try {
      const principal = requirePrincipal(request.principal);
      const id = requireMemberId(request.params?.id);
      const cart = await store.transaction(async (db) => {
        const account = await store.buyer(db, principal.id, Array.isArray(request.roles) && request.roles.includes(ROLES.MEMBER));
        const current = await store.loadCart(db, account);
        const member = await ownedMember(db, id, principal, true);
        if (member.membership_status === "inactive") {
          const version = integer(request.body?.cartVersion, "Cart version", 0);
          if (version !== current.version) throw failure(409, "Cart changed. Reload before removing this registration.");
          const line = current.lines.find((item) => item.member_id === id && item.product_kind === "membership");
          if (!line) throw failure(409, "This membership has no unpaid cart item and cannot be deleted.");
          await removeUnpaidMembership(db, account, line);
          await db.query("UPDATE commerce_carts SET version=version+1 WHERE id=?", [current.id]);
        } else {
          await requireNoEventCartReference(db, id);
          const [removed] = await db.query("DELETE FROM members WHERE id=? AND account_email=? AND registration_cart_item_id IS NULL", [id, member.account_email]);
          if (removed.affectedRows !== 1) throw failure(409, "This member is linked to a cart and cannot be deleted.");
        }
        return store.loadCart(db, account);
      });
      return response.json({ Status: true, Result: { id, cart } });
    } catch (error) { return memberFailure(response, error, "delete"); }
  };
}

export function createAdminMemberDeleteHandler(connect) {
  const store = new CommerceStore(connect);
  return async (request, response) => {
    try {
      requirePrincipal(request.principal);
      if (!Array.isArray(request.roles) || !request.roles.includes(ROLES.ADMINISTRATOR)) {
        throw failure(403, "Administrator access is required.");
      }
      const id = requireMemberId(request.params?.id);
      const result = await store.transaction(async (db) => {
        const [[identity]] = await db.query("SELECT id,account_email FROM members WHERE id=?", [id]);
        if (!identity) throw failure(404, "Member not found.");
        const [[owner]] = await db.query("SELECT id FROM accounts WHERE account_email=?", [identity.account_email]);
        if (!owner) throw failure(404, "Member account not found.");
        const account = await store.buyer(db, owner.id);
        const cart = await store.loadCart(db, account);
        const [[member]] = await db.query(`SELECT id,account_email,membership_status,registration_cart_item_id
          FROM members WHERE id=? AND account_email=? FOR UPDATE`, [id, identity.account_email]);
        if (!member) throw failure(404, "Member not found.");
        if (member.membership_status === "inactive" && member.registration_cart_item_id != null) {
          const line = cart.lines.find((item) => item.product_kind === "membership" && item.member_id === id);
          if (!line) throw failure(409, "This unpaid membership is unavailable in its account cart.");
          await removeUnpaidMembership(db, account, line);
          await db.query("UPDATE commerce_carts SET version=version+1 WHERE id=?", [cart.id]);
        } else {
          await requireNoEventCartReference(db, id);
          const [removed] = await db.query(`DELETE FROM members
            WHERE id=? AND account_email=? AND registration_cart_item_id IS NULL`, [id, identity.account_email]);
          if (removed.affectedRows !== 1) throw failure(409, "This member is linked to a cart and cannot be deleted.");
        }
        return { id };
      });
      return response.json({ Status: true, Result: result });
    } catch (error) { return memberFailure(response, error, "delete"); }
  };
}

export function createMemberListHandler(connect) {
  const store = new CommerceStore(connect);
  return async (request, response) => {
    try {
      const principal = requirePrincipal(request.principal);
      const members = await store.transaction(async (db) => {
        const account = await store.buyer(db, principal.id);
        if (account.account_email !== principal.email) throw failure(401, "Account identity changed. Sign in again.");
        const [roles] = await db.query("SELECT account_role FROM account_roles WHERE account_email=? FOR SHARE", [principal.email]);
        if (!roles.some((row) => [ROLES.ADMINISTRATOR, ROLES.MEMBER, ROLES.NONMEMBER].includes(row.account_role)) ||
            (request.params.account_email !== principal.email && !roles.some((row) => row.account_role === ROLES.ADMINISTRATOR))) {
          throw failure(403, "You may only view members for your own account.");
        }
        const [rows] = await db.query(`SELECT m.id,m.account_email,m.first_name,m.last_name,m.age_group,m.member_email,m.membership_category,m.membership_date,m.membership_status,
          EXISTS(SELECT 1 FROM membership_cart_items c JOIN accounts a ON a.id=c.account_id
            WHERE c.id=m.registration_cart_item_id AND a.account_email=m.account_email
              AND NOT EXISTS(SELECT 1 FROM membership_order_items i JOIN commerce_orders o ON o.id=i.order_id
                WHERE i.cart_item_id=c.id AND o.account_id=c.account_id
                  AND o.status NOT IN ('cancelled','expired','failed'))) AS removable_fee
          FROM members m WHERE m.account_email=? ORDER BY m.id LIMIT 201`, [request.params.account_email]);
        if (rows.length > 200) throw failure(409, "This account exceeds the supported member list limit.");
        return rows.map(({ removable_fee, ...member }) => ({ ...member,
          can_edit: member.membership_status === "active", can_delete: member.membership_status === "active" || Boolean(removable_fee) }));
      });
      return response.json({ Status: true, Result: members });
    } catch (error) { return memberFailure(response, error, "load"); }
  };
}
