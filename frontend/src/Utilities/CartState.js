export const initialCartState = { generation: 0, status: "guest", data: null, error: null };

function snapshot(cart) {
  if (!cart || !Number.isSafeInteger(cart.version) || cart.version < 0 || !Array.isArray(cart.lines) || cart.lines.length > 50 ||
      cart.lines.some((line) => !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 99)) {
    throw new Error("Invalid cart response. Reload your cart.");
  }
  return { ...cart, cartCount: cart.lines.reduce((sum, line) => sum + line.quantity, 0) };
}

export function cartStateReducer(state, action) {
  if (action.type === "session") return { ...initialCartState, generation: action.generation, status: action.present ? "loading" : "guest" };
  if (action.generation !== state.generation) return state;
  if (action.type === "failed") return { ...state, status: "error", error: action.error };
  if (action.type === "loaded" || action.type === "cart") {
    if (action.type === "cart" && !state.data) return state;
    const data = action.type === "loaded" ? action.data : state.data;
    const cart = snapshot(action.type === "loaded" ? data.cart : action.cart);
    if (data.accountId === state.data?.accountId && cart.version < state.data.cart.version) return state;
    return { ...state, status: "ready", error: null, data: { ...data, cart, cartVersion: cart.version, cartCount: cart.cartCount } };
  }
  throw new Error("Unsupported cart state update.");
}
