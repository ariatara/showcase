import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { renderEventQr, generateOrderEventQrs } from "../Utilities/OrderEventQr.js";
import { orderLayout, listOrders, listAdminOrders } from "../Utilities/OrderHistory.js";

test("the QR includes order details and a random token with a matching indexed digest", async () => {
  const details = { orderId: "11111111-1111-4111-8111-111111111111",
    buyer: { name: "Test Buyer", email: "buyer@example.invalid" },
    events: [{ name: "Gallery Gala", products: [{ name: "Admission", eventDate: "2026-04-01", quantity: 2 }] }] };
  const first = await renderEventQr(details), second = await renderEventQr(details);
  const { data, width, height } = PNG.sync.read(first.png);
  const decoded = jsQR(new Uint8ClampedArray(data), width, height)?.data;
  assert.ok(decoded.startsWith("evtqr:v2:"));
  const payload = JSON.parse(decoded.slice("evtqr:v2:".length));
  assert.equal(payload.version, 2);
  assert.equal(payload.orderId, details.orderId);
  assert.deepEqual(payload.buyer, details.buyer);
  assert.deepEqual(payload.events, details.events);
  const token = Buffer.from(payload.token, "base64url");
  assert.equal(token.length, 32);
  assert.ok(first.hash.equals(createHash("sha256").update(token).digest()));
  assert.ok(!first.hash.equals(second.hash));
});

test("long order details use the compressed QR payload without dropping products", async () => {
  const details = { orderId: "11111111-1111-4111-8111-111111111111",
    buyer: { name: "Test Buyer", email: "buyer@example.invalid" },
    events: [{ name: "Annual festival", products: Array.from({ length: 50 }, (_, index) => ({
      name: `${"Product ".repeat(14)}${index}`, eventDate: "2026-04-01", quantity: 1,
    })) }] };
  const { data, width, height } = PNG.sync.read((await renderEventQr(details)).png);
  const decoded = jsQR(new Uint8ClampedArray(data), width, height)?.data;
  assert.ok(decoded.startsWith("evtqr:v2z:"));
  const payload = JSON.parse(inflateRawSync(Buffer.from(decoded.slice("evtqr:v2z:".length), "base64url")).toString());
  assert.equal(payload.orderId, details.orderId);
  assert.deepEqual(payload.events, details.events);
});

test("QR generation groups products with their event and buyer details", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const rows = [
    { orderId: id, buyerFirstName: "Test", buyerLastName: "Buyer", buyerEmail: "buyer@example.invalid",
      eventId: 101, eventName: "First event", productName: "Admission", eventDate: "2026-04-01", quantity: 2 },
    { orderId: id, buyerFirstName: "Test", buyerLastName: "Buyer", buyerEmail: "buyer@example.invalid",
      eventId: 102, eventName: "Second event", productName: "Workshop", eventDate: "2026-04-02", quantity: 1 },
  ];
  const db = { query: async (sql) => {
    if (sql.includes("information_schema")) return [[{ parent: "commerce_orders", has_qr_table: 1, has_payload_version: 1 }]];
    if (sql.startsWith("SELECT q.order_id,q.attempt_count")) return [[{ order_id: id, attempt_count: 0 }]];
    if (sql.startsWith("SELECT o.id AS orderId")) return [rows];
    if (sql.startsWith("SELECT o.id FROM commerce_orders")) return [[{ id }]];
    if (sql.startsWith("UPDATE order_event_qr_codes SET state='ready'")) return [{ affectedRows: 1 }];
    return [{}];
  } };
  let received;
  const result = await generateOrderEventQrs({ transaction: (work) => work(db) }, {
    orderId: id, owner: 101,
    render: async (details) => { received = details; return { hash: Buffer.alloc(32, 1), png: Buffer.from("png") }; },
  });
  assert.deepEqual(result, { published: 1, errors: 0, unrecorded: 0 });
  assert.deepEqual(received, {
    orderId: id,
    buyer: { name: "Test Buyer", email: "buyer@example.invalid" },
    events: [
      { name: "First event", products: [{ name: "Admission", eventDate: "2026-04-01", quantity: 2 }] },
      { name: "Second event", products: [{ name: "Workshop", eventDate: "2026-04-02", quantity: 1 }] },
    ],
  });
});

test("missing, ambiguous and unknown event order parent layouts fail closed", async () => {
  for (const rows of [[], [{ parent: "other_orders" }], [{ parent: "commerce_orders" }, { parent: "product_orders" }]]) {
    await assert.rejects(orderLayout({ query: async () => [rows] }), /Unsupported order layout/);
  }
  await assert.rejects(orderLayout({ query: async () => [[{ parent: "commerce_orders", has_qr_table: 0, has_payload_version: 0 }]] }),
    { status: 503, message: /migration 029/i });
  await assert.rejects(orderLayout({ query: async () => [[{ parent: "commerce_orders", has_qr_table: 1, has_payload_version: 0 }]] }),
    { status: 503, message: /migration 030/i });
});

test("order history attaches distinct event names to each order", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const membershipId = "22222222-2222-4222-8222-222222222222";
  const db = { query: async (sql) => {
    if (sql.includes("information_schema")) return [[{ parent: "commerce_orders", has_qr_table: 1, has_payload_version: 1 }]];
    if (sql.startsWith("SELECT o.id")) return [[
      { id, createdAt: "2026-01-01T00:00:00.000000Z", status: "paid", currency: "USD", total: 1025, eventQr: "ready" },
      { id: membershipId, createdAt: "2025-01-01T00:00:00.000000Z", status: "paid", currency: "USD", total: 10000, eventQr: "ineligible" },
    ]];
    if (sql.startsWith("SELECT DISTINCT i.order_id")) return [[
      { orderId: id, eventName: "First event" }, { orderId: id, eventName: "Second event" },
    ]];
    throw new Error("Unexpected order history query.");
  } };
  const { orders } = await listOrders({ transaction: (work) => work(db) }, 101);
  assert.deepEqual(orders.map((order) => order.eventNames), [["First event", "Second event"], []]);
});

test("administrator order history includes buyers and lists orders across accounts", async () => {
  const id = "11111111-1111-4111-8111-111111111111";
  let orderQuery, orderValues, productQuery, productValues;
  const db = { query: async (sql, values) => {
    if (sql.includes("information_schema")) return [[{ parent: "commerce_orders", has_qr_table: 1, has_payload_version: 1 }]];
    if (sql.startsWith("SELECT o.id")) {
      orderQuery = sql;
      orderValues = values;
      return [[{ id, buyerName: "Test Buyer", buyerEmail: "buyer@example.invalid",
        createdAt: "2026-01-01T00:00:00.000000Z", status: "paid", currency: "USD", total: 1025, eventQr: "ready" }]];
    }
    if (sql.startsWith("SELECT i.id,i.order_id AS orderId")) {
      productQuery = sql;
      productValues = values;
      return [[{ id: 1, orderId: id, eventId: 101, eventName: "First event",
      productName: "Admission", productType: "Ticket", eventDate: "2026-04-01", quantity: 2, totalCents: 1000 }]];
    }
    if (sql.startsWith("SELECT i.event_id AS id")) return [[{ id: 101, name: "First event" }, { id: 102, name: "Second event" }]];
    throw new Error("Unexpected administrator order query.");
  } };
  const { orders, events } = await listAdminOrders({ transaction: (work) => work(db) }, { eventIds: "101,102" });
  assert.match(orderQuery, /JOIN accounts a ON a\.id=o\.account_id/);
  assert.match(orderQuery, /WHERE EXISTS \(SELECT 1 FROM event_order_items ei WHERE ei\.order_id=o\.id AND ei\.event_id IN \(\?,\?\)\)/);
  assert.match(productQuery, /product_snapshot->>'\$\.\s*type'/);
  assert.deepEqual(orderValues, [101, 102, 21]);
  assert.deepEqual(productValues, [id, 101, 102]);
  assert.deepEqual(orders, [{ id, buyerName: "Test Buyer", buyerEmail: "buyer@example.invalid",
    createdAt: "2026-01-01T00:00:00.000000Z", status: "paid", currency: "USD", total: 1025,
    eventQr: "ready", eventNames: ["First event"], eventProducts: [{ id: 1, orderId: id, eventId: 101, eventName: "First event",
      productName: "Admission", productType: "Ticket", eventDate: "2026-04-01", quantity: 2, totalCents: 1000 }] }]);
  assert.deepEqual(events, [{ id: 101, name: "First event" }, { id: 102, name: "Second event" }]);
  await assert.rejects(listAdminOrders(null, { eventIds: "101,all" }), { status: 400 });
});

test("history and worker reject invalid cursors and unbounded batches before querying", async () => {
  for (const limit of [0, "51", -1, ["1"], "1.5"]) {
    await assert.rejects(listOrders(null, 101, { limit }), { status: 400 });
  }
  for (const cursor of ["", "!", "a".repeat(200), ["bad"], Buffer.from("invalid").toString("base64url")]) {
    await assert.rejects(listOrders(null, 101, { cursor }), { status: 400 });
  }
  for (const limit of [0, 501, "1.2"]) {
    await assert.rejects(generateOrderEventQrs(null, { limit }), { status: 400 });
  }
  await assert.rejects(generateOrderEventQrs(null, { orderId: "invalid", owner: 101 }), { status: 400 });
  await assert.rejects(generateOrderEventQrs(null, { orderId: "11111111-1111-4111-8111-111111111111", owner: 0 }), { status: 400 });
});
