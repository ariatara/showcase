import test from "node:test";
import assert from "node:assert/strict";
import { replaceMemberProducts, replaceNonMemberProducts } from "../Utilities/MemberProductWrites.js";
import { validateNonMemberProducts } from "../Utilities/MemberProductValidation.js";
import { validateMemberProducts } from "../Utilities/MemberProductValidation.js";

test("partial product validation retains sparse rows and uploaded filenames for both audiences", () => {
  for (const validate of [validateMemberProducts, validateNonMemberProducts]) {
    const rows = validate([{}, { productName: "Draft ticket", productImage: "productImage_123_ticket.png", productInventory: "0" }], { allowPartial: true });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].productName, null);
    assert.equal(rows[0].productPrice, null);
    assert.equal(rows[0].productInventory, null);
    assert.equal(rows[0].eventDate, null);
    assert.equal(rows[1].productImage, "productImage_123_ticket.png");
    assert.equal(rows[1].productInventory, 0);
    for (const invalid of [{ productPrice: "-1" }, { productPrice: "2.345" }, { productInventory: "1.5" },
      { productName: "x".repeat(513) }, { eventDate: "2026-02-30" }, { productImage: {} }]) {
      assert.throws(() => validate([invalid], { allowPartial: true }));
    }
    assert.throws(() => validate([{}]), /Complete/);
  }
});

test("None is a valid member product target without enabling partial saves", () => {
  const product = { productName: "Admission", productType: "Ticket", productPrice: "0",
    productInventory: 5, eventDate: "2026-12-01" };
  for (const productTarget of [undefined, null, "", "   "]) {
    assert.equal(validateMemberProducts([{ ...product, productTarget }])[0].productTarget, null);
  }
  for (const productTarget of [false, 42, {}, [], "x".repeat(129)]) {
    assert.throws(() => validateMemberProducts([{ ...product, productTarget }]));
  }
  assert.throws(() => validateMemberProducts([{ ...product, productName: "" }]));
});

test("non-member products validate shared fields without a membership target", () => {
  const product = { productName: "Guest ticket", productType: "Ticket", productPrice: "12.75",
    productInventory: 0, eventDate: "2026-12-01" };
  assert.equal(validateNonMemberProducts([product])[0].productPrice, "12.75");
  for (const patch of [{ productPrice: "1.001" }, { productInventory: -1 }, { productName: "" },
    { eventDate: "2026-02-30" }, { productImage: "../file.png" }, { productId: 1, version: 0 }]) {
    assert.throws(() => validateNonMemberProducts([{ ...product, ...patch }]));
  }
  assert.throws(() => validateNonMemberProducts(null));
});

test("product validation accepts free prices but still rejects negative and fractional-cent prices", () => {
  const product = { productName: "Free admission", productType: "Ticket", productTarget: "Adult",
    productInventory: 5, eventDate: "2026-12-01" };
  for (const validate of [validateMemberProducts, validateNonMemberProducts]) {
    for (const allowPartial of [false, true]) {
      for (const productPrice of [0, "0", "0.00"]) {
        assert.equal(validate([{ ...product, productPrice }], { allowPartial })[0].productPrice, "0.00");
      }
      for (const productPrice of ["-1", "-0.01", "0.001"]) {
        assert.throws(() => validate([{ ...product, productPrice }], { allowPartial }));
      }
    }
  }
});

test("non-member writes use their own table and collection version, retaining product IDs", async () => {
  const queries = [];
  const db = {
    async beginTransaction() { queries.push("BEGIN"); },
    async query(sql, values) {
      queries.push(sql);
      if (sql.startsWith("SELECT id, non_member_products_version")) return [[{ id: 7, non_member_products_version: 3 }]];
      if (sql.startsWith("SELECT id, version")) return [[]];
      if (sql.startsWith("INSERT")) {
        assert.equal(values[5], "fair");
        return [{ insertId: 55 }];
      }
      return [{ affectedRows: 1 }];
    },
    async commit() { queries.push("COMMIT"); },
    async rollback() { assert.fail("Unexpected rollback"); },
  };
  const result = await replaceNonMemberProducts(db, "fair", [{ productName: "Guest ticket", productType: "Ticket",
    productPrice: "12.75", productInventory: 5, eventDate: "2026-12-01", eventURL: "untrusted" }], "3");
  assert.equal(result.version, 4);
  assert.equal(result.products[0].productId, 55);
  assert.equal(result.products[0].version, 1);
  assert.ok(queries.some((sql) => sql.startsWith("INSERT INTO non_member_products")));
  assert.ok(queries.some((sql) => sql.startsWith("UPDATE non_member_products SET active")));
  assert.ok(queries.every((sql) => !/\bmember_products\b|commerce_reservations/.test(sql)));
  assert.equal(queries.at(-1), "COMMIT");
});

test("replaceMemberProducts retires all products on an explicit empty list without an empty INSERT", async () => {
  const queries = [];
  const db = {
    async beginTransaction() { queries.push("BEGIN"); },
    async query(sql) { queries.push(sql); return [[{ id: 1 }]]; },
    async commit() { queries.push("COMMIT"); },
    async rollback() { assert.fail("Must not roll back success"); },
  };
  assert.deepEqual((await replaceMemberProducts(db, "fair", [])).products, []);
  assert.ok(queries.some((sql) => sql.startsWith("UPDATE member_products SET active")));
  assert.ok(!queries.some((sql) => sql.startsWith("DELETE")));
  assert.ok(!queries.some((sql) => sql.startsWith("INSERT")));
  assert.equal(queries.at(-1), "COMMIT");
});

test("replaceMemberProducts rolls back a failed replacement and ignores client event associations", async () => {
  let rolledBack = false;
  const db = {
    async beginTransaction() { return true; },
    async query(sql, values) {
      if (sql.startsWith("INSERT")) {
        assert.equal(values[6], "fair");
        throw new Error("Invalid product type");
      }
      return [[{ id: 1 }]];
    },
    async commit() { assert.fail("Must not commit a failed replacement"); },
    async rollback() { rolledBack = true; },
  };
  await assert.rejects(replaceMemberProducts(db, "fair", [{
    productName: "Ticket", productType: "Missing", productTarget: "Adult", productPrice: 5,
    productInventory: 1, eventDate: "2026-04-01", eventURL: "wrong_event",
  }]), /Invalid product type/);
  assert.equal(rolledBack, true);
});

test("replaceMemberProducts rejects a missing list before starting a transaction", async () => {
  await assert.rejects(replaceMemberProducts({}, "fair", null), /list/i);
});

test("both catalog editors reject reducing or clearing actively reserved inventory", async () => {
  for (const member of [false, true]) for (const inventory of [null, 1]) {
    let rolledBack = false;
    const db = {
      async beginTransaction() { return true; },
      async query(sql) {
        if (sql.includes("FROM events")) return [[{ id: 1, products_version: 1, non_member_products_version: 1 }]];
        if (sql.includes("FROM commerce_reservations")) {
          assert.ok(sql.includes(member ? "WHERE product_id" : "WHERE non_member_product_id"));
          return [[{ quantity: 2 }]];
        }
        return [[{ id: 101, version: 1 }]];
      },
      async commit() { assert.fail("Must roll back reserved inventory reduction"); },
      async rollback() { rolledBack = true; },
    };
    const replace = member ? replaceMemberProducts : replaceNonMemberProducts;
    await assert.rejects(replace(db, "first", [{ productId: 101, version: 1, productInventory: inventory }], 1, { allowPartial: true }), /reserved units/);
    assert.equal(rolledBack, true);
  }
});
