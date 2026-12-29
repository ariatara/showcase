import test from "node:test";
import assert from "node:assert/strict";
import { cartStateReducer, initialCartState } from "./CartState.js";

const cart = (version, quantities) => ({ version, lines: quantities.map((quantity, id) => ({ id, quantity })), subtotal_cents: 1000 });
const loaded = (generation, accountId, value) => ({ type: "loaded", generation, data: { accountId, cart: value } });

test("one authoritative cart snapshot supplies summed quantities and rejects older cart versions", () => {
  let state = cartStateReducer(initialCartState, { type: "session", generation: 1, present: true });
  state = cartStateReducer(state, loaded(1, 101, cart(2, [2, 3])));
  assert.equal(state.data.cartCount, 5);
  const newer = cartStateReducer(state, { type: "cart", generation: 1, cart: cart(3, [2]) });
  assert.equal(newer.data.cartCount, 2);
  assert.equal(cartStateReducer(newer, { type: "cart", generation: 1, cart: cart(2, [2, 3]) }), newer);
});

test("logout and account changes reject late responses from the previous session", () => {
  let state = cartStateReducer(initialCartState, { type: "session", generation: 1, present: true });
  state = cartStateReducer(state, loaded(1, 101, cart(4, [5])));
  const signedOut = cartStateReducer(state, { type: "session", generation: 2, present: false });
  assert.equal(signedOut.data, null);
  assert.equal(cartStateReducer(signedOut, loaded(1, 101, cart(5, [9]))), signedOut);
  const next = cartStateReducer(signedOut, { type: "session", generation: 3, present: true });
  const signedIn = cartStateReducer(next, loaded(3, 202, cart(0, [])));
  assert.equal(signedIn.data.accountId, 202);
  assert.equal(signedIn.data.cartCount, 0);
  assert.equal(cartStateReducer(signedIn, { type: "cart", generation: 1, cart: cart(9, [9]) }), signedIn);
});

test("failed loads are not empty-cart success and malformed snapshots are rejected", () => {
  const state = cartStateReducer(initialCartState, { type: "session", generation: 1, present: true });
  const error = new Error("Cart unavailable");
  const failed = cartStateReducer(state, { type: "failed", generation: 1, error });
  assert.equal(failed.status, "error");
  assert.equal(failed.data, null);
  assert.equal(failed.error, error);
  for (const value of [null, { version: 1 }, cart(1, [0]), cart(1, [100]), cart(1, [1.5])]) {
    assert.throws(() => cartStateReducer(state, loaded(1, 101, value)), /Invalid cart response/);
  }
});
