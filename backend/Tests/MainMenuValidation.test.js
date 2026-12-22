import test from "node:test";
import assert from "node:assert/strict";
import { MAX_MENU_ENTRIES, MainMenuError, validateMenuPayload } from "../Utilities/MainMenuValidation.js";

const validPayload = {
  version: 3,
  items: [{
    title: " Membership ",
    children: [
      { label: " Benefits ", pageId: 12 },
      { label: " FAQ ", pageId: null },
    ],
  }],
};

test("menu validation trims labels and accepts a one-level tree with nullable page targets", () => {
  assert.deepEqual(validateMenuPayload(validPayload), {
    version: 3,
    items: [{
      title: "Membership",
      pageId: null,
      children: [
        { label: "Benefits", pageId: 12 },
        { label: "FAQ", pageId: null },
      ],
    }],
  });
});

test("menu validation accepts the configured entry limit and rejects an oversized tree", () => {
  const items = Array.from({ length: MAX_MENU_ENTRIES }, (_, index) => ({
    title: `Menu ${index + 1}`,
    children: [],
  }));
  assert.equal(validateMenuPayload({ version: 1, items }).items.length, MAX_MENU_ENTRIES);
  assert.throws(() => validateMenuPayload({ version: 1, items: [...items, { title: "Extra", children: [] }] }),
    (error) => error instanceof MainMenuError && error.status === 400);
  const withSubmenus = [{
    title: "Menu",
    children: Array.from({ length: MAX_MENU_ENTRIES - 1 }, (_, index) => ({
      label: `Page ${index + 1}`,
      pageId: null,
    })),
  }];
  assert.equal(validateMenuPayload({ version: 1, items: withSubmenus }).items[0].children.length,
    MAX_MENU_ENTRIES - 1);
  assert.throws(() => validateMenuPayload({
    version: 1,
    items: [{ ...withSubmenus[0], children: [...withSubmenus[0].children, { label: "Extra", pageId: null }] }],
  }), (error) => error instanceof MainMenuError && error.status === 400);
});

test("menu validation rejects invalid versions, non-arrays, and malformed top-level items", () => {
  for (const payload of [
    null,
    {},
    { version: 0, items: [] },
    { version: Number.MAX_SAFE_INTEGER + 1, items: [] },
    { version: 1, items: {} },
    { version: 1, items: [null] },
    { version: 1, items: [{ title: " ", children: [] }] },
    { version: 1, items: [{ title: "Invalid\nTitle", children: [] }] },
    { version: 1, items: [{ title: "x".repeat(129), children: [] }] },
    { version: 1, items: [{ title: "Menu" }] },
    { version: 1, items: [{ title: "Menu", pageId: "12", children: [] }] },
    { version: 1, items: [{ title: "Menu", children: [], url: "https://example.invalid" }] },
  ]) {
    assert.throws(() => validateMenuPayload(payload), (error) => error instanceof MainMenuError && error.status === 400);
  }
});

test("menu validation rejects malformed child links, out-of-range page IDs, and nested children", () => {
  for (const child of [
    null,
    { label: " " },
    { label: "x".repeat(129), pageId: null },
    { label: "Page", pageId: "12" },
    { label: "Page", pageId: 0 },
    { label: "Page", pageId: 2147483648 },
    { label: "Nested", pageId: null, children: [] },
    { label: "External", pageId: null, url: "https://example.invalid" },
    { label: "Invalid snapshot", pageId: 7, unavailablePageTitle: "Deleted page" },
    { label: "Long snapshot", pageId: null, unavailablePageTitle: "x".repeat(65) },
    { label: "Invalid\u0000label", pageId: null },
  ]) {
    assert.throws(() => validateMenuPayload({
      version: 1,
      items: [{ title: "Menu", children: [child] }],
    }), (error) => error instanceof MainMenuError && error.status === 400);
  }
});

test("menu validation preserves a bounded snapshot for deleted page targets", () => {
  assert.deepEqual(validateMenuPayload({
    version: 1,
    items: [{ title: "Menu", children: [{
      label: "Old page", pageId: null, unavailablePageTitle: "Deleted page",
    }] }],
  }).items[0].children[0], {
    label: "Old page", pageId: null, unavailablePageTitle: "Deleted page",
  });
});

test("menu validation allows an empty public menu and rejects a missing target field", () => {
  assert.deepEqual(validateMenuPayload({ version: 1, items: [] }), { version: 1, items: [] });
  assert.throws(() => validateMenuPayload({
    version: 1,
    items: [{ title: "Menu", children: [{ label: "Missing target" }] }],
  }), (error) => error instanceof MainMenuError && error.status === 400);
});
