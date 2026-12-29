import test from "node:test";
import assert from "node:assert/strict";
import MySQL from "mysql2/promise";
import { readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { mysqlEnabled, runSql } from "./CommerceFixtures.js";

async function schemaSnapshot(db) {
  const queries = {
    tables: `SELECT TABLE_NAME, ENGINE, TABLE_COLLATION FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME`,
    columns: `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT, IS_NULLABLE,
      CHARACTER_SET_NAME, COLLATION_NAME, EXTRA, GENERATION_EXPRESSION FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, COLUMN_NAME`,
    indexes: `SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, COLLATION, SUB_PART, INDEX_TYPE
      FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
    constraints: `SELECT TABLE_NAME, CONSTRAINT_NAME, CONSTRAINT_TYPE, ENFORCED
      FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, CONSTRAINT_NAME`,
    keys: `SELECT TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, ORDINAL_POSITION, POSITION_IN_UNIQUE_CONSTRAINT,
      REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
    references: `SELECT TABLE_NAME, CONSTRAINT_NAME, UNIQUE_CONSTRAINT_NAME, MATCH_OPTION, UPDATE_RULE, DELETE_RULE
      FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() ORDER BY TABLE_NAME, CONSTRAINT_NAME`,
    checks: `SELECT CONSTRAINT_NAME, CHECK_CLAUSE FROM information_schema.CHECK_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA = DATABASE() ORDER BY CONSTRAINT_NAME`,
  };
  const snapshot = {};
  for (const [name, sql] of Object.entries(queries)) snapshot[name] = (await db.query(sql))[0];
  snapshot.seeds = {};
  for (const { TABLE_NAME } of snapshot.tables) {
    const columns = snapshot.columns.filter((column) => column.TABLE_NAME === TABLE_NAME)
      .map(({ COLUMN_NAME }) => `\`${COLUMN_NAME}\``).join(", ");
    const [rows] = await db.query(`SELECT ${columns} FROM \`${TABLE_NAME}\``);
    snapshot.seeds[TABLE_NAME] = rows.map((row) => JSON.stringify(row)).sort();
  }
  return snapshot;
}

test("fresh bootstrap matches every migration in tables, columns, constraints, indexes and seed data",
  { skip: !mysqlEnabled }, async (t) => {
    const db = await MySQL.createConnection({
      host: process.env.MYSQL_TEST_HOST || "localhost", port: Number(process.env.MYSQL_TEST_PORT || 3306),
      user: process.env.MYSQL_TEST_USER || "root", password: process.env.MYSQL_TEST_PASSWORD,
    });
    const databases = [];
    t.after(async () => {
      try { for (const database of databases) await db.query(`DROP DATABASE \`${database}\``); }
      finally { await db.end(); }
    });
    const snapshots = {};
    for (const mode of ["migrated", "fresh"]) {
      const database = `showcase_schema_${mode}_${randomUUID().replaceAll("-", "")}`;
      await db.query(`CREATE DATABASE \`${database}\``);
      databases.push(database);
      await db.changeUser({ database });
      if (mode === "migrated") {
        await runSql(db, "./Fixtures/EventsBeforePartialSave.mysql.sql", database);
        await runSql(db, "./Fixtures/BackendBeforeCommerce.mysql.sql", database);
        const migrations = (await readdir(new URL("../../datastore/Migrations/", import.meta.url)))
          .filter((file) => file.endsWith(".mysql.sql")).sort();
        assert.ok(migrations.length > 0, "Expected migration scripts");
        for (const file of migrations) await runSql(db, `../../datastore/Migrations/${file}`, database);
      } else {
        await runSql(db, "../../datastore/Schema/BackendSchema.mysql.sql", database);
      }
      snapshots[mode] = await schemaSnapshot(db);
    }
    for (const key of Object.keys(snapshots.migrated)) {
      assert.deepEqual(snapshots.fresh[key], snapshots.migrated[key], `Fresh bootstrap differs in ${key}`);
    }
  });
