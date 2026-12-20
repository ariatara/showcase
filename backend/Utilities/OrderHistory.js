import { CommerceError, integer } from "./CommerceMoney.js";

const layouts = {
  product_orders: { status: "order_status", payment: "payment_id", created: "order_created_at", currency: "order_currency" },
  commerce_orders: { status: "status", payment: "capture_id", created: "created_at", currency: "currency" },
};

export async function orderLayout(db) {
  const [rows] = await db.query(`SELECT REFERENCED_TABLE_NAME AS parent,
    (SELECT COUNT(*) FROM information_schema.TABLES
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='order_event_qr_codes') AS has_qr_table,
    (SELECT COUNT(*) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='order_event_qr_codes'
        AND COLUMN_NAME='payload_version') AS has_payload_version
    FROM information_schema.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='event_order_items' AND COLUMN_NAME='order_id'
    AND REFERENCED_TABLE_SCHEMA=DATABASE() AND REFERENCED_COLUMN_NAME='id'`);
  const table = rows[0]?.parent;
  if (rows.length !== 1 || !Object.hasOwn(layouts, table)) throw new Error("Unsupported order layout.");
  if (Number(rows[0].has_qr_table) !== 1) {
    throw new CommerceError(503, "Order history is unavailable until database migration 029 is applied.");
  }
  if (Number(rows[0].has_payload_version) !== 1) {
    throw new CommerceError(503, "Order history is unavailable until database migration 030 is applied.");
  }
  const { status, payment } = layouts[table];
  const eligible = `(((o.${status}='paid' AND o.payment_method='paypal' AND NULLIF(TRIM(o.${payment}),'') IS NOT NULL)
    OR (o.${status}='completed' AND o.payment_method='none'))
    AND EXISTS (SELECT 1 FROM event_order_items i WHERE i.order_id=o.id))`;
  return { table, ...layouts[table], eligible };
}

async function orderPage(store, owner, { cursor, limit = 20, eventIds } = {}, includeBuyer) {
  const size = integer(limit, "Page size", 1, 50);
  if (includeBuyer && eventIds !== undefined && eventIds !== "" && typeof eventIds !== "string") {
    throw new CommerceError(400, "Event IDs must be comma-separated integers.");
  }
  const selectedEventIds = includeBuyer && typeof eventIds === "string" && eventIds !== ""
    ? [...new Set(eventIds.split(",").map((id) => integer(id, "Event ID")))] : [];
  let boundary;
  if (cursor !== undefined) {
    const decoded = typeof cursor === "string" && cursor.length <= 96 && Buffer.from(cursor, "base64url");
    const match = decoded && decoded.toString("base64url") === cursor &&
      /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([\w-]{1,36})$/.exec(decoded.toString());
    if (!match || !Number.isFinite(Date.parse(match[1])) ||
        new Date(match[1]).toISOString() !== match[1].slice(0, 23) + "Z") {
      throw new CommerceError(400, "Invalid order cursor.");
    }
    boundary = [match[1].slice(0, -1).replace("T", " "), match[2]];
  }
  return store.transaction(async (db) => {
    const { table, status, created, currency, eligible } = await orderLayout(db);
    const conditions = [], values = [];
    if (owner !== null) {
      conditions.push("o.account_id=?");
      values.push(owner);
    }
    if (includeBuyer) {
      conditions.push(selectedEventIds.length === 0
        ? "EXISTS (SELECT 1 FROM event_order_items ei WHERE ei.order_id=o.id)"
        : `EXISTS (SELECT 1 FROM event_order_items ei WHERE ei.order_id=o.id AND ei.event_id IN (${selectedEventIds.map(() => "?").join(",")}))`);
      values.push(...selectedEventIds);
    }
    if (boundary) {
      conditions.push(`(o.${created},o.id)<(?,?)`);
      values.push(...boundary);
    }
    const buyerColumns = includeBuyer
      ? ",CONCAT_WS(' ',NULLIF(a.first_name,''),NULLIF(a.last_name,'')) AS buyerName,a.account_email AS buyerEmail"
      : "";
    const buyerJoin = includeBuyer ? "JOIN accounts a ON a.id=o.account_id" : "";
    // Keep all six fractional digits in the cursor, even when mysql2 returns JS dates.
    const [rows] = await db.query(`SELECT o.id${buyerColumns}, DATE_FORMAT(o.${created},'%Y-%m-%dT%H:%i:%s.%fZ') AS createdAt,
      o.${status} AS status, o.${currency} AS currency, CAST(o.order_total*100 AS SIGNED) AS total,
      CASE WHEN NOT ${eligible} THEN 'ineligible' WHEN q.state='ready' AND q.payload_version=2 THEN 'ready'
        WHEN q.state='failed' THEN 'failed' ELSE 'preparing' END AS eventQr
      FROM ${table} o ${buyerJoin} LEFT JOIN order_event_qr_codes q ON q.order_id=o.id
      WHERE ${conditions.length ? conditions.join(" AND ") : "1=1"}
      ORDER BY o.${created} DESC,o.id DESC LIMIT ?`, [...values, size + 1]);
    const orders = rows.slice(0, size), last = orders.at(-1);
    const eventNames = new Map(orders.map((order) => [order.id, []]));
    if (orders.length) {
      if (includeBuyer) {
        const [products] = await db.query(`SELECT i.id,i.order_id AS orderId,
            i.event_id AS eventId,COALESCE(NULLIF(i.product_snapshot->>'$.eventTitle',''),e.event_title) AS eventName,
          NULLIF(i.product_snapshot->>'$.name','') AS productName,NULLIF(i.product_snapshot->>'$.type','') AS productType,
          i.product_snapshot->>'$.eventDate' AS eventDate,
          i.product_quantity AS quantity,CAST(i.unit_price*i.product_quantity*100 AS SIGNED) AS totalCents
          FROM event_order_items i LEFT JOIN events e ON e.id=i.event_id
            WHERE i.order_id IN (${orders.map(() => "?").join(",")})${selectedEventIds.length ? ` AND i.event_id IN (${selectedEventIds.map(() => "?").join(",")})` : ""}
            ORDER BY i.order_id,i.id`, [...orders.map((order) => order.id), ...selectedEventIds]);
        for (const order of orders) order.eventProducts = [];
        for (const product of products) {
          const order = orders.find((entry) => entry.id === product.orderId);
          if (!order) continue;
          order.eventProducts.push(product);
          if (typeof product.eventName === "string" && product.eventName.trim() &&
              !eventNames.get(order.id).includes(product.eventName)) {
            eventNames.get(order.id).push(product.eventName);
          }
        }
      } else {
        const [events] = await db.query(`SELECT DISTINCT i.order_id AS orderId,
          COALESCE(NULLIF(i.product_snapshot->>'$.eventTitle',''),e.event_title) AS eventName
          FROM event_order_items i LEFT JOIN events e ON e.id=i.event_id
          WHERE i.order_id IN (${orders.map(() => "?").join(",")})
          ORDER BY i.order_id,eventName`, orders.map((order) => order.id));
        for (const { orderId, eventName } of events) {
          const names = eventNames.get(orderId);
          if (names && typeof eventName === "string" && eventName.trim()) names.push(eventName);
        }
      }
    }
    let events;
    if (includeBuyer) {
      [events] = await db.query(`SELECT i.event_id AS id,
        COALESCE(NULLIF(e.event_title,''),MAX(NULLIF(i.product_snapshot->>'$.eventTitle','')),CONCAT('Event ',i.event_id)) AS name
        FROM event_order_items i LEFT JOIN events e ON e.id=i.event_id
        WHERE i.event_id IS NOT NULL GROUP BY i.event_id,e.event_title ORDER BY name,i.event_id`);
    }
    for (const order of orders) order.eventNames = eventNames.get(order.id);
    const next = rows.length > size ? Buffer.from(`${last.createdAt}|${last.id}`).toString("base64url") : null;
    return includeBuyer ? { orders, next, events } : { orders, next };
  });
}

export const listOrders = (store, owner, query) => orderPage(store, owner, query, false);
export const listAdminOrders = (store, query) => orderPage(store, null, query, true);

export async function eventQrImage(store, id, owner) {
  if (typeof id !== "string" || !/^[\w-]{1,36}$/.test(id)) throw new CommerceError(404, "Order not found.");
  return store.transaction(async (db) => {
    const { table, eligible } = await orderLayout(db);
    const [[row]] = await db.query(`SELECT q.state,q.payload_version,q.qr_png FROM ${table} o
      LEFT JOIN order_event_qr_codes q ON q.order_id=o.id
      WHERE o.id=? AND o.account_id=? AND ${eligible}`, [id, owner]);
    if (!row) throw new CommerceError(404, "Order not found.");
    if (row.state === "failed") throw new CommerceError(503, "Event QR unavailable.");
    if (row.state !== "ready" || Number(row.payload_version) !== 2) throw new CommerceError(409, "Preparing QR");
    return row.qr_png;
  });
}
