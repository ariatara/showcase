import MySQL from "mysql2/promise";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { allocateCartItemId } from "../Utilities/CommerceStore.js";

export const mysqlEnabled = process.env.EVENT_TEST_MYSQL === "1";

export async function runSql(connection, path, database) {
  await runScript(connection, await readFile(new URL(path, import.meta.url), "utf8"), database);
}

export async function runScript(connection, script, database) {
  const blocks = script.replaceAll("showcase.", `\`${database}\`.`).replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\r\n]*/g, "")
    .split(/^DELIMITER[ \t]+(\S+)[ \t]*\r?$/gmi);
  for (let i = 0; i < blocks.length; i += 2) {
    for (const statement of blocks[i].split(i ? blocks[i-1] : ";").map((sql) => sql.trim()).filter(Boolean)) await connection.query(statement);
  }
}

export async function commerceDatabase(t, upgrade = false, beforeCommerce) {
  const options = {
    host: process.env.MYSQL_TEST_HOST || "localhost", port: Number(process.env.MYSQL_TEST_PORT || 3306),
    user: process.env.MYSQL_TEST_USER || "root", password: process.env.MYSQL_TEST_PASSWORD,
    dateStrings: true,
  };
  const db = await MySQL.createConnection(options);
  const database = `showcase_commerce_test_${randomUUID().replaceAll("-", "")}`;
  await db.query(`CREATE DATABASE \`${database}\``);
  t.after(async () => {
    try { await db.query(`DROP DATABASE \`${database}\``); } finally { await db.end(); }
  });
  await db.changeUser({ database });
  const stages = ["pre008", "pre009", "pre010", "pre018", "pre019", "pre020", "pre021", "pre022", "pre023", "pre024"];
  const usesPartialSaveSchema = upgrade === "current" || stages.includes(upgrade);
  if (upgrade) {
    await runSql(db, "./Fixtures/EventsBeforePartialSave.mysql.sql", database);
    if (usesPartialSaveSchema) await runSql(db, "../../datastore/Migrations/001_events_partial_save.mysql.sql", database);
  }
  await runSql(db, upgrade ? "./Fixtures/BackendBeforeCommerce.mysql.sql" : "../../datastore/Schema/BackendSchema.mysql.sql", database);
  if (upgrade) {
    if (!usesPartialSaveSchema) await runSql(db, "../../datastore/Migrations/001_events_partial_save.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/002_event_templates.mysql.sql", database);
  }
  if (beforeCommerce && !stages.includes(upgrade)) await beforeCommerce(db);
  if (upgrade) {
    await runSql(db, "../../datastore/Migrations/003_event_commerce.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/004_non_member_product_editing.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/005_partial_product_save.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/006_free_product_prices.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/007_optional_member_product_targets.mysql.sql", database);
    if (upgrade === "pre008" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/008_event_product_cart.mysql.sql", database);
    if (upgrade === "pre009" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/009_paid_membership_registration.mysql.sql", database);
    if (upgrade === "pre010" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/010_membership_status.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/011_collection_pending.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/012_order_currency_amounts.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/013_order_item_role.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/014_order_item_product_role.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/015_order_item_product_snapshot.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/016_order_item_account_owner.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/017_split_order_items.mysql.sql", database);
    if (upgrade === "pre018" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/018_split_cart_items.mysql.sql", database);
    if (upgrade === "pre019" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/019_align_event_cart_items.mysql.sql", database);
    if (upgrade === "pre020" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/020_remove_cart_item_ids.mysql.sql", database);
    if (upgrade === "pre021" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/021_event_cart_columns.mysql.sql", database);
    if (upgrade === "pre022" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/022_remove_event_cart_item_details.mysql.sql", database);
    if (upgrade === "pre023" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/023_membership_cart_account.mysql.sql", database);
    if (upgrade === "pre024" && beforeCommerce) await beforeCommerce(db);
    await runSql(db, "../../datastore/Migrations/024_event_cart_item_version.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/025_enforce_order_cart_revision.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/026_remove_event_cart_lines.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/027_remove_event_cart_triggers.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/028_remove_triggers_and_invoker_views.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/029_order_event_qr_codes.mysql.sql", database);
    await runSql(db, "../../datastore/Migrations/030_order_event_qr_details.mysql.sql", database);
  }
  const connect = () => MySQL.createConnection({ ...options, database });
  return { db, connect };
}

export async function allocateFixtureCartId(db) {
  const [runtimeSettings] = await db.query("SHOW TABLES LIKE 'commerce_settings'");
  if (runtimeSettings.length) return allocateCartItemId(db);
  const [result] = await db.query(`UPDATE order_settings SET last_cart_item_id=LAST_INSERT_ID(last_cart_item_id+1)
    WHERE id=1 AND last_cart_item_id < 2147483647`);
  if (result.affectedRows !== 1) throw new Error("Cart item IDs are unavailable.");
  return result.insertId;
}

export async function insertCartItem(db, kind, values) {
  const id = await allocateFixtureCartId(db);
  const [runtime] = await db.query("SHOW TABLES LIKE 'commerce_carts'");
  const carts = runtime.length ? "commerce_carts" : "order_carts";
  let lineValues;
  if (kind === "event") {
    const publicProduct = values.non_member_product_id != null;
    const productId = publicProduct ? values.non_member_product_id : values.product_id;
    const table = publicProduct ? "non_member_products" : "member_products";
    const [[event]] = await db.query(`SELECT e.id FROM ${table} p JOIN events e ON e.url=p.event_url WHERE p.id=?`, [productId]);
    if (!event) throw new Error("Missing event product fixture.");
    lineValues = { ...values, product_id: productId, event_id: event.id };
    await db.query(`UPDATE ${carts} SET event_line_state=JSON_SET(event_line_state,?,CAST(? AS JSON)) WHERE id=?`,
      [`$."${id}"`, JSON.stringify({ member_id: values.member_id ?? null }), values.cart_id]);
  } else {
    const [[cart]] = await db.query(`SELECT account_id FROM ${carts} WHERE id=?`, [values.cart_id]);
    lineValues = { ...values, account_id: cart.account_id };
  }
  const columns = kind === "event"
    ? ["cart_id", "product_id", "event_id", "product_quantity", "product_version"]
    : ["cart_id", "membership_price_id", "account_id", "product_quantity"];
  const table = kind === "event" ? "event_cart_items" : "membership_cart_items";
  await db.query(`INSERT INTO ${table}(id,${columns.join(",")}) VALUES(?)`,
    [[id, ...columns.map((column) => lineValues[column] ?? (column === "product_quantity" ? 1 : null))]]);
  if (kind === "membership") {
    const [linked] = await db.query("UPDATE members SET registration_cart_item_id=? WHERE id=? AND registration_cart_item_id IS NULL", [id, values.member_id]);
    if (linked.affectedRows !== 1) throw new Error("Missing or already linked registration fixture.");
  }
  return id;
}

export async function seedCommerce(db) {
  await db.query(`INSERT INTO accounts(id,first_name,last_name,account_email,account_password)
    VALUES(101,'Test','One','one@example.invalid','unused'),(102,'Test','Two','two@example.invalid','unused')`);
  await db.query("INSERT INTO account_roles(account_email,account_role) VALUES('one@example.invalid','Member'),('two@example.invalid','Member')");
  await db.query(`INSERT INTO members(id,account_email,first_name,last_name,age_group,member_email,membership_category)
    VALUES(101,'one@example.invalid','Member','One','18-45','m1@example.invalid','Adult'),
    (102,'two@example.invalid','Member','Two','18-45','m2@example.invalid','Adult')`);
  await db.query(`INSERT INTO events(id,url,page_title,event_title,start_date,start_time,end_date,end_time,
    venue_address,banner_background_image_name,published) VALUES
    (101,'first','First','First','2026-04-01','10:00','2026-04-01','17:00','Hall','banner.jpg',TRUE),
    (102,'second','Second','Second','2026-04-02','10:00','2026-04-02','17:00','Hall','banner.jpg',TRUE)`);
  await db.query("INSERT INTO product_types(type) VALUES('Ticket')");
  await db.query(`INSERT INTO member_products(id,name,type,target,price,inventory,event_url,event_date)
    VALUES(101,'First ticket','Ticket','Adult',10.25,5,'first','2026-04-01'),
    (102,'Second ticket','Ticket','Adult',20.00,5,'second','2026-04-02')`);
}
