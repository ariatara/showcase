import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import PropTypes from "prop-types";
import { CommerceContext, commerceRequest } from "../Utilities/CommerceApi";
import { cartStateReducer, initialCartState } from "../Utilities/CartState";
import { loginSessionFromCookies } from "../Utilities/LoginDisplay";

function currentSession() {
  try { return loginSessionFromCookies(document.cookie); }
  catch { console.warn("Unable to read shopping session."); return null; }
}

export default function CommerceProvider({ children }) {
  const location = useLocation();
  const [state, setState] = useState(initialCartState), stateRef = useRef(initialCartState);
  const [busy, setBusy] = useState(false), [drawerOpen, setDrawerOpen] = useState(false);
  const drawerOpener = useRef(null);
  const sessionRef = useRef({ token: null, generation: 0, read: 0, announce: false });
  const readRef = useRef(), writeRef = useRef(), timerRef = useRef(), channelRef = useRef();
  const commit = useCallback((action) => {
    stateRef.current = cartStateReducer(stateRef.current, action);
    setState(stateRef.current);
  }, []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const openDrawer = useCallback((opener) => {
    drawerOpener.current = opener instanceof HTMLElement ? opener : document.activeElement;
    setDrawerOpen(true);
  }, []);
  const notify = useCallback(() => {
    if (channelRef.current) channelRef.current.postMessage("changed");
    else {
      try { localStorage.setItem("showcase-cart-invalidation", crypto.randomUUID()); }
      catch { console.warn("Cross-tab cart updates are unavailable; refresh to synchronize."); }
    }
  }, []);
  const reset = useCallback((session = null) => {
    const token = session?.token ?? null;
    readRef.current?.abort(); writeRef.current?.abort(); writeRef.current = null;
    clearTimeout(timerRef.current);
    sessionRef.current = { token, email: session?.claims.account_email, generation: sessionRef.current.generation + 1, read: 0, announce: Boolean(token) };
    commit({ type: "session", generation: sessionRef.current.generation, present: Boolean(token) });
    setBusy(false); closeDrawer();
  }, [commit, closeDrawer]);
  const clearSession = useCallback(() => { reset(); notify(); }, [reset, notify]);
  const isSessionCurrent = useCallback(() => currentSession()?.token === sessionRef.current.token, []);

  const refresh = useCallback(async function reload() {
    const session = currentSession();
    if (!session) {
      if (sessionRef.current.token || stateRef.current.status !== "guest") reset();
      return undefined;
    }
    if (session.token !== sessionRef.current.token) reset(session);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void reload(); }, Math.min(session.expiresAt - Date.now(), 2147483647));
    readRef.current?.abort();
    const controller = new AbortController(); readRef.current = controller;
    const generation = sessionRef.current.generation, request = ++sessionRef.current.read;
    try {
      const data = await commerceRequest("/account/commerce/context", { signal: controller.signal });
      if (controller.signal.aborted || generation !== sessionRef.current.generation || request !== sessionRef.current.read) return undefined;
      if (currentSession()?.token !== session.token) { reset(); return undefined; }
      if (!Number.isSafeInteger(data?.accountId) || data.accountId < 1 || !Array.isArray(data.members) || typeof data.canPurchaseMemberProducts !== "boolean") {
        throw new Error("Invalid shopping session response. Please reload.");
      }
      commit({ type: "loaded", generation, data });
      if (sessionRef.current.announce) { sessionRef.current.announce = false; notify(); }
      return data;
    } catch (error) {
      if (!controller.signal.aborted && generation === sessionRef.current.generation && request === sessionRef.current.read) {
        if ([401, 403].includes(error.status)) reset();
        else commit({ type: "failed", generation, error });
      }
      return undefined;
    }
  }, [reset, commit, notify]);

  useEffect(() => { closeDrawer(); void refresh(); }, [location.key, closeDrawer, refresh]);
  useEffect(() => {
    const reload = () => { void refresh(); };
    const storage = (event) => { if (event.key === "showcase-cart-invalidation") reload(); };
    window.addEventListener("focus", reload); window.addEventListener("storage", storage);
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("showcase-cart");
      channel.onmessage = reload; channelRef.current = channel;
    }
    return () => {
      window.removeEventListener("focus", reload); window.removeEventListener("storage", storage);
      channelRef.current?.close(); channelRef.current = null;
      readRef.current?.abort(); writeRef.current?.abort(); clearTimeout(timerRef.current);
    };
  }, [refresh]);

  const changeCart = useCallback(async (action, input) => {
    if (!["add", "update", "remove", "registerMember", "deleteMember"].includes(action)) throw new Error("Invalid cart action.");
    const accountWrite = ["registerMember", "deleteMember"].includes(action);
    if (writeRef.current) throw new Error("Please wait for the current cart update.");
    if (!isSessionCurrent()) {
      await refresh(); throw new Error("Your session changed. Review your cart before trying again.");
    }
    const data = stateRef.current.data;
    if (stateRef.current.status !== "ready" || !data) throw new Error("Reload your shopping cart before making changes.");
    const generation = sessionRef.current.generation, token = sessionRef.current.token;
    const controller = new AbortController(); writeRef.current = controller; setBusy(true);
    try {
      const { itemId, ...body } = input;
      const path = action === "registerMember" ? "/account/registerMember" : action === "deleteMember" ? `/account/members/${encodeURIComponent(itemId)}` :
        `/account/commerce/cart/items${action === "add" ? "" : "/" + encodeURIComponent(itemId)}`;
      const result = await commerceRequest(path, {
        method: ["add", "registerMember"].includes(action) ? "POST" : action === "update" ? "PATCH" : "DELETE",
        csrf: data.csrf, body: action === "registerMember" ? body : action === "deleteMember" ? { cartVersion: data.cart.version } :
          { ...body, version: data.cart.version }, signal: controller.signal,
      });
      if (controller.signal.aborted || generation !== sessionRef.current.generation || currentSession()?.token !== token) {
        await refresh(); throw new Error("Your session changed. Reload your cart.");
      }
      if (accountWrite && (!Number.isSafeInteger(result?.id) || (action === "registerMember" &&
          (!["active", "inactive"].includes(result.membership_status) || (result.membership_status === "inactive" && !result.cart))) ||
          (action === "deleteMember" && !result.cart))) throw new Error("Invalid member registration response.");
      readRef.current?.abort(); sessionRef.current.read++;
      const cart = accountWrite ? result.cart : result;
      if (cart) commit({ type: "cart", generation, cart });
      notify();
      return result;
    } catch (error) {
      if (!controller.signal.aborted && generation === sessionRef.current.generation) {
        if ([401, 403].includes(error.status)) await refresh();
        else if (error.status === 409 || !error.status || error.status >= 500) await refresh();
      }
      if (accountWrite && (!error.status || error.status >= 500)) {
        error.message += " The result could not be confirmed. Review Member List and your cart before retrying.";
      }
      throw error;
    } finally {
      if (writeRef.current === controller) { writeRef.current = null; setBusy(false); }
    }
  }, [commit, refresh, notify, isSessionCurrent]);

  const registerMember = useCallback((member) => changeCart("registerMember", member), [changeCart]);
  const deleteMember = useCallback((id) => changeCart("deleteMember", { itemId: id }), [changeCart]);

  return <CommerceContext.Provider value={{ ...state.data, status: state.status, error: state.error,
    sessionEmail: sessionRef.current.email, sessionGeneration: state.generation, isSessionCurrent,
    members: state.data?.members ?? [], busy, drawerOpen, drawerOpener, openDrawer, closeDrawer, refresh, changeCart, registerMember, deleteMember, clearSession }}>
    {children}
  </CommerceContext.Provider>;
}
CommerceProvider.propTypes = { children: PropTypes.node.isRequired };
