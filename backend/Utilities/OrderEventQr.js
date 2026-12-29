import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import QRCode from "qrcode";
import { CommerceError, integer } from "./CommerceMoney.js";
import { orderLayout } from "./OrderHistory.js";

export async function renderEventQr(details) {
  if (typeof details?.orderId !== "string" || !details.buyer || !Array.isArray(details.events) || !details.events.length) {
    throw new TypeError("Order details are required to generate an event QR.");
  }
  const token = randomBytes(32);
  const payload = JSON.stringify({
    version: 2, token: token.toString("base64url"), orderId: details.orderId,
    buyer: details.buyer, events: details.events,
  });
  let png;
  try { png = await QRCode.toBuffer(`evtqr:v2:${payload}`, { type: "png", scale: 10 }); }
  catch (error) {
    if (!(error instanceof Error) || !error.message.includes("amount of data is too big")) throw error;
    const compressed = deflateRawSync(Buffer.from(payload)).toString("base64url");
    png = await QRCode.toBuffer(`evtqr:v2z:${compressed}`, { type: "png", scale: 10, errorCorrectionLevel: "L" });
  }
  return { hash: createHash("sha256").update(token).digest(), png };
}

async function orderEventDetails(store, table, orderId) {
  const [rows] = await store.transaction((db) => db.query(`SELECT o.id AS orderId,
    a.first_name AS buyerFirstName,a.last_name AS buyerLastName,a.account_email AS buyerEmail,
    i.event_id AS eventId,
    COALESCE(NULLIF(i.product_snapshot->>'$.eventTitle',''),NULLIF(e.event_title,''),'Event unavailable') AS eventName,
    COALESCE(NULLIF(i.product_snapshot->>'$.name',''),'Product unavailable') AS productName,
    COALESCE(NULLIF(i.product_snapshot->>'$.eventDate',''),DATE_FORMAT(e.start_date,'%Y-%m-%d')) AS eventDate,
    i.product_quantity AS quantity
    FROM ${table} o JOIN accounts a ON a.id=o.account_id
    JOIN event_order_items i ON i.order_id=o.id
    LEFT JOIN events e ON e.id=i.event_id
    WHERE o.id=? ORDER BY i.event_id,i.id`, [orderId]));
  if (!rows.length) throw new Error("Order event details are unavailable.");
  const events = new Map();
  for (const row of rows) {
    if (!events.has(row.eventId)) events.set(row.eventId, { name: row.eventName, products: [] });
    events.get(row.eventId).products.push({
      name: row.productName, eventDate: row.eventDate, quantity: Number(row.quantity),
    });
  }
  const first = rows[0];
  return {
    orderId: first.orderId,
    buyer: { name: [first.buyerFirstName, first.buyerLastName].filter(Boolean).join(" "), email: first.buyerEmail },
    events: [...events.values()],
  };
}

async function discover(db, { table, eligible }, after, size) {
  const [missing] = await db.query(`SELECT o.id FROM ${table} o
    LEFT JOIN order_event_qr_codes q ON q.order_id=o.id
    WHERE o.id>? AND q.order_id IS NULL AND ${eligible} ORDER BY o.id LIMIT ?`, [after, size]);
  if (missing.length) {
    await db.query(`INSERT INTO order_event_qr_codes(order_id) VALUES ?
      ON DUPLICATE KEY UPDATE order_id=order_event_qr_codes.order_id`, [missing.map(({ id }) => [id])]);
  }
  return missing.at(-1)?.id;
}

async function finish(store, { table, eligible }, row, candidate, failure) {
  return store.transaction(async (db) => {
    // Always lock the parent first. The conditional update locks the QR and
    // discards stale candidates from overlapping workers or an uncertain commit.
    const [[order]] = await db.query(`SELECT o.id FROM ${table} o WHERE o.id=? AND ${eligible} FOR UPDATE`, [row.order_id]);
    if (!order) return false;
    const condition = `WHERE order_id=? AND attempt_count=? AND state IN ('pending','retry') AND next_retry_at<=NOW(6)`;
    const key = [row.order_id, row.attempt_count];
    if (failure) {
      const terminal = row.attempt_count >= 4;
      const [result] = await db.query(`UPDATE order_event_qr_codes SET state=?,failure_code=?,
        next_retry_at=IF(?,NULL,DATE_ADD(NOW(6),INTERVAL ? MINUTE)),attempt_count=attempt_count+1 ${condition}`,
      [terminal ? "failed" : "retry", failure, terminal, 2 ** Math.min(row.attempt_count, 3), ...key]);
      return result.affectedRows === 1;
    }
    const [result] = await db.query(`UPDATE order_event_qr_codes SET state='ready',payload_version=2,token_hash=?,qr_png=?,
      generated_at=NOW(6),next_retry_at=NULL,failure_code=NULL,attempt_count=attempt_count+1 ${condition}`,
    [candidate.hash, candidate.png, ...key]);
    return result.affectedRows === 1;
  });
}

export async function generateOrderEventQrs(store, { limit = 50, batches = 1, render = renderEventQr, orderId, owner } = {}) {
  const size = integer(limit, "Batch size", 1, 500);
  const pages = integer(batches, "Batch count", 1, 100);
  if (orderId !== undefined && (typeof orderId !== "string" || !/^[a-f0-9-]{36}$/.test(orderId) ||
      !Number.isSafeInteger(owner) || owner < 1)) throw new CommerceError(400, "A valid order owner is required.");
  const layout = await store.transaction(orderLayout);
  const { table, eligible } = layout;
  if (orderId !== undefined) {
    await store.transaction(async (db) => {
      const [[order]] = await db.query(`SELECT o.id FROM ${table} o
        WHERE o.id=? AND o.account_id=? AND ${eligible} FOR UPDATE`, [orderId, owner]);
      if (!order) throw new CommerceError(404, "Order not found.");
      await db.query("INSERT INTO order_event_qr_codes(order_id) VALUES(?) ON DUPLICATE KEY UPDATE order_id=order_event_qr_codes.order_id", [orderId]);
      await db.query(`UPDATE order_event_qr_codes SET attempt_count=IF(state='failed',0,attempt_count),
        state=IF(state='failed','pending',state),next_retry_at=NOW(6),failure_code=NULL
        WHERE order_id=? AND state IN ('failed','retry')`, [orderId]);
    });
  }
  let after = "", published = 0, errors = 0, unrecorded = 0;
  for (let page = 0; page < pages; page++) {
    if (orderId === undefined && after !== undefined) after = await store.transaction((db) => discover(db, layout, after, size));
    const [due] = await store.transaction((db) => db.query(`SELECT q.order_id,q.attempt_count
      FROM order_event_qr_codes q JOIN ${table} o ON o.id=q.order_id
      WHERE q.state IN ('pending','retry') AND q.next_retry_at<=NOW(6) AND ${eligible}
        ${orderId === undefined ? "" : "AND q.order_id=?"}
      ORDER BY q.next_retry_at,q.order_id LIMIT ?`, [...(orderId === undefined ? [] : [orderId]), size]));
    for (const row of due) {
      let failure = "render_failed";
      try {
        const details = await orderEventDetails(store, table, row.order_id);
        const candidate = await render(details);
        failure = "storage_failed";
        if (await finish(store, layout, row, candidate)) published++;
      } catch {
        // Encoder and driver errors can contain credentials or SQL with PNG data.
        errors++;
        console.error("Event QR generation:", failure);
        try { await finish(store, layout, row, null, failure); }
        catch { unrecorded++; console.error("Event QR generation: retry_write_failed"); }
      }
    }
    if ((orderId !== undefined || after === undefined) && due.length < size) break;
  }
  return { published, errors, unrecorded };
}

export async function qrCounts(store) {
  return store.transaction(async (db) => {
    const { table, eligible } = await orderLayout(db);
    const [[counts]] = await db.query(`SELECT COUNT(*) AS eligible,COUNT(*)-COUNT(q.order_id) AS missing,
      COUNT(IF(q.state='pending',1,NULL)) AS pending,COUNT(IF(q.state='ready',1,NULL)) AS ready,
      COUNT(IF(q.state='retry',1,NULL)) AS retrying,COUNT(IF(q.state='failed',1,NULL)) AS failed
      FROM ${table} o LEFT JOIN order_event_qr_codes q ON q.order_id=o.id WHERE ${eligible}`);
    return counts;
  });
}

export async function retryFailed(store, limit) {
  const size = integer(limit, "Batch size", 1, 500);
  return store.transaction(async (db) => {
    const { table, eligible } = await orderLayout(db);
    const [rows] = await db.query(`SELECT q.order_id FROM order_event_qr_codes q JOIN ${table} o ON o.id=q.order_id
      WHERE q.state='failed' AND ${eligible} ORDER BY q.order_id LIMIT ?`, [size]);
    if (!rows.length) return 0;
    const [result] = await db.query(`UPDATE order_event_qr_codes SET state='pending',next_retry_at=NOW(6),
      failure_code=NULL,attempt_count=0 WHERE state='failed' AND order_id IN (?)`, [rows.map((row) => row.order_id)]);
    return result.affectedRows;
  });
}
