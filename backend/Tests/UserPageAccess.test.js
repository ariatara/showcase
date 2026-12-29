import test from "node:test";
import assert from "node:assert/strict";
import { createPageUserAccess } from "../Controllers/PageAccess.js";

function makeHandler({ result = [], error = null } = {}) {
  let query;
  const handler = createPageUserAccess({
    query(sql, values, callback) {
      query = { sql, values };
      callback(error, result);
    },
  });
  const response = {
    code: 200,
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  handler({ params: { page_url: "test-page" } }, response);
  return { query, response };
}

test("public page lookup excludes unpublished pages and returns not found", () => {
  const { query, response } = makeHandler();

  assert.match(query.sql, /published\s*=\s*TRUE/i);
  assert.deepEqual(query.values, ["test-page"]);
  assert.equal(response.code, 404);
  assert.deepEqual(response.body, { Status: false, Error: "Published page not found." });
});

test("public page lookup returns published page details", () => {
  const page = { url: "test-page", published: 1 };
  const { response } = makeHandler({ result: [page] });

  assert.deepEqual(response.body, { Status: true, Result: [page] });
});

test("public page lookup reports database failures", () => {
  const { response } = makeHandler({ error: new Error("database unavailable") });

  assert.equal(response.code, 500);
  assert.deepEqual(response.body, { Status: false, Error: "Get page failed." });
});
