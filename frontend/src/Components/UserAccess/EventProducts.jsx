import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { Link, useLocation } from "react-router-dom";
import ActionLabel from "../ActionLabel";
import Popup, { PopupButton } from "../Popup";
import ProductPicture from "../ProductPicture";
import EventProductTabs from "../AdminAccess/EventProductTabs";
import { commerceRequest, usd, useCommerceContext } from "../../Utilities/CommerceApi";
import { eventDate } from "../../Utilities/EventViewFormatting";
import styles from "../../../css/EventProducts.module.css";

function useCatalog(path, refreshOnFocus = false, scope = null, enabled = true) {
  const [state, setState] = useState({}), [refresh, setRefresh] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestRef = useRef();
  useEffect(() => {
    const controller = new AbortController();
    requestRef.current = controller;
    setState({}); setLoadingMore(false);
    if (!enabled) return () => controller.abort();
    commerceRequest(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ data }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ error }); });
    return () => controller.abort();
  }, [path, refresh, scope, enabled]);
  useEffect(() => {
    if (!refreshOnFocus) return;
    const reload = () => setRefresh((value) => value + 1);
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [refreshOnFocus]);
  const more = async () => {
    const controller = requestRef.current;
    if (loadingMore || !state.data?.next || controller.signal.aborted) return;
    setLoadingMore(true);
    try {
      const data = await commerceRequest(`${path}?after=${state.data.next}`, { signal: controller.signal });
      if (!controller.signal.aborted) setState((current) => ({ data: { ...data, products: [...current.data.products, ...data.products] } }));
    } catch (error) {
      if (!controller.signal.aborted) setState((current) => [401, 403].includes(error.status) ? { error } : { ...current, error });
    } finally { if (!controller.signal.aborted) setLoadingMore(false); }
  };
  return { ...state, loadingMore, more, retry: () => setRefresh((value) => value + 1) };
}

const emptySelection = { quantity: 0, memberId: "" };
const eligibleMembers = (members, product) => members.filter((member) => product.target == null || member.membership_category === product.target);
const availableCount = (product) => product.available == null ? 99 : Math.min(99, Math.max(0, product.available));

function Product({ product, audience, selection, onChange }) {
  const cart = useCommerceContext();
  const memberProduct = audience === "member";
  const eligible = eligibleMembers(cart.members, product);
  const available = availableCount(product);
  const permitted = cart.status === "ready" && (!memberProduct || cart.canPurchaseMemberProducts);
  const noEligibleMember = permitted && memberProduct && !eligible.length;
  const unavailable = available === 0 || noEligibleMember;
  return <div><article className={styles.product} aria-label={product.name}>
    <ProductPicture className={styles.picture} filename={product.image_name} name={product.name} />
    <div><span className={styles.label}>Product Name</span><h3>{product.name}</h3></div>
    <div><span className={styles.label}>Price</span><p>{usd(product.unit_cents)}</p></div>
    <div><span className={styles.label}>Date</span><p>{eventDate(product.event_date)}</p></div>
    <label><span className={styles.label}>Count</span><input type="number" min="0" max="99" step="1"
      aria-label={`Count for ${product.name}`} value={selection.quantity}
      disabled={cart.busy || (cart.status !== "guest" && !permitted) || (unavailable && !Number(selection.quantity))}
      onChange={(event) => onChange({ quantity: event.target.value })} /></label>
  </article>
    {unavailable && <div className={styles.availability}>
      {available === 0 && <span>Sold out</span>}
      {noEligibleMember && <span>Register an eligible member in your account to add this product.</span>}
    </div>}
    <hr className={styles.separator} />
  </div>;
}
Product.propTypes = { product: PropTypes.object.isRequired, audience: PropTypes.string.isRequired,
  selection: PropTypes.object.isRequired, onChange: PropTypes.func.isRequired };

function CatalogError({ catalog }) {
  return <p role="alert">{catalog.error.message} <button type="button" className={styles.action} onClick={catalog.retry}>
    <ActionLabel action="refresh">Retry</ActionLabel></button></p>;
}
CatalogError.propTypes = { catalog: PropTypes.object.isRequired };

function Catalog({ catalog, audience }) {
  const cart = useCommerceContext(), location = useLocation();
  const [selections, setSelections] = useState({});
  const [error, setError] = useState(""), [added, setAdded] = useState(false), [choosing, setChoosing] = useState(false);
  const dialogRef = useRef(), openerRef = useRef(), successRef = useRef(), addingRef = useRef(false);
  const memberProduct = audience === "member";
  const permitted = cart.status === "ready" && (!memberProduct || cart.canPurchaseMemberProducts);
  const selected = (catalog.data?.products || []).filter((product) => Number(selections[product.id]?.quantity ?? 0) !== 0);
  const choices = memberProduct ? selected.filter((product) => eligibleMembers(cart.members, product).length > 1) : [];
  useEffect(() => {
    if (!choosing) return;
    const dialog = dialogRef.current, opener = openerRef.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal(); dialog.querySelector("select")?.focus();
    return () => {
      dialog.close(); document.body.style.overflow = overflow;
      if (opener?.isConnected && !opener.disabled) opener.focus();
    };
  }, [choosing]);
  useEffect(() => {
    if (added) successRef.current?.focus();
  }, [added]);
  const change = (id, patch) => {
    setError(""); setAdded(false);
    setSelections((current) => ({ ...current, [id]: { ...(current[id] || emptySelection), ...patch } }));
  };
  const add = async (event) => {
    if (addingRef.current || cart.busy) return;
    addingRef.current = true; setError(""); setAdded(false);
    try {
      if (!permitted) throw new Error("Reload your shopping cart before making changes.");
      if (!selected.length || selected.length > 50) throw new Error("Select from 1 to 50 products to add.");
      const items = selected.map((product) => {
        const { quantity, memberId } = selections[product.id];
        const available = availableCount(product);
        if (!available) throw new Error(`${product.name} is sold out.`);
        if (!/^\d+$/.test(String(quantity)) || Number(quantity) < 1 || Number(quantity) > available) {
          throw new Error(`${product.name}: choose a whole-number count from 1 to ${available}.`);
        }
        const item = { productKind: audience, productId: product.id, quantity: Number(quantity) };
        if (memberProduct) {
          const eligible = eligibleMembers(cart.members, product);
          if (!eligible.length) throw new Error(`Register an eligible member for ${product.name}.`);
          item.memberId = eligible.length === 1 ? eligible[0].id : eligible.find((member) => member.id === Number(memberId))?.id;
        }
        return item;
      });
      if (memberProduct && items.some((item) => !item.memberId)) {
        if (choosing) throw new Error("Choose an eligible member for each selected product.");
        openerRef.current = event.currentTarget; setChoosing(true); return;
      }
      await cart.changeCart("add", { items });
      setSelections((current) => Object.fromEntries(Object.entries(current).map(([id, value]) =>
        [id, items.some((item) => String(item.productId) === id) ? { ...value, quantity: 0 } : value])));
      setChoosing(false); setAdded(true);
    } catch (failure) { setError(failure.message); }
    finally { addingRef.current = false; }
  };
  return <>
    {catalog.error && <CatalogError catalog={catalog} />}
    {!catalog.data && !catalog.error && <p role="status">Loading {audience} products...</p>}
    {catalog.data && (catalog.data.products.length ? catalog.data.products.map((product) => <Product key={product.id} product={product} audience={audience}
      selection={selections[product.id] || emptySelection} onChange={(patch) => change(product.id, patch)} />)
      : <p>No {audience} products are available for this event.</p>)}
    {catalog.data?.next && <button type="button" className={styles.action} onClick={catalog.more} disabled={catalog.loadingMore}>
      <ActionLabel action="next">More products</ActionLabel></button>}
    {Boolean(catalog.data?.products.length) && <div className={styles.purchase} role="group" aria-label={`Purchase ${audience} products`}>
      {cart.status === "guest" ? <Link className={styles.action} to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>
        <ActionLabel action="login">Sign in to add</ActionLabel></Link> : cart.status === "error" ?
        <p role="alert">{cart.error.message} <button type="button" className={styles.action} onClick={cart.refresh}>Reload cart</button></p> :
        <button type="button" className={styles.action} onClick={add} disabled={!permitted || cart.busy || !selected.length}>
          <ActionLabel action="cart">{cart.busy ? "Updating cart..." : "Add to cart"}</ActionLabel></button>}
      {error && !choosing && <p role="alert">{error}</p>}
      {added && <p role="status">Added to your cart. <button ref={successRef} type="button" className={styles.action} onClick={cart.openDrawer}>
        <ActionLabel action="openCart">Open Cart</ActionLabel></button></p>}
    </div>}
    {choosing && <Popup ref={dialogRef} role="dialog" title="Choose members" aria-label="Choose members for selected products"
      onCancel={(event) => { event.preventDefault(); if (!cart.busy) setChoosing(false); }}
      actions={<><PopupButton action="cancel" disabled={cart.busy} onClick={() => setChoosing(false)}>Cancel</PopupButton>
        <PopupButton action="cart" disabled={cart.busy || !selected.length || choices.some((product) =>
          !eligibleMembers(cart.members, product).some((member) => member.id === Number(selections[product.id].memberId)))}
          onClick={add}>Add selected products</PopupButton></>}>
      {choices.map((product) => <label className={styles.recipient} key={product.id}>Member for {product.name}
        <select value={selections[product.id].memberId} disabled={cart.busy} onChange={(event) => change(product.id, { memberId: event.target.value })}>
          <option value="">Choose a member</option>{eligibleMembers(cart.members, product).map((member) =>
            <option key={member.id} value={member.id}>{member.first_name} {member.last_name}</option>)}
        </select></label>)}
      {error && <p role="alert">{error}</p>}
    </Popup>}
  </>;
}
Catalog.propTypes = { catalog: PropTypes.object.isRequired, audience: PropTypes.string.isRequired };

export default function EventProducts({ eventURL }) {
  const cart = useCommerceContext();
  const memberAccess = cart.status === "ready" && cart.canPurchaseMemberProducts;
  const member = useCatalog(`/account/commerce/events/${encodeURIComponent(eventURL)}/products`, true, cart.accountId, memberAccess);
  const nonMember = useCatalog(`/user/events/${encodeURIComponent(eventURL)}/non-member-products`);
  return <section className={styles.section} aria-label="Event Products"><h2>Event Products</h2>
    {!member.data && member.error && ![401, 403].includes(member.error.status) && <CatalogError catalog={member} />}
    <EventProductTabs showMemberProducts={Boolean(memberAccess && member.data)} nonMemberProducts={<Catalog key={`${eventURL}:${cart.accountId || "guest"}`} catalog={nonMember} audience="non-member" />}>
      <Catalog key={`${eventURL}:${cart.accountId}`} catalog={member} audience="member" />
    </EventProductTabs>
  </section>;
}
EventProducts.propTypes = { eventURL: PropTypes.string.isRequired };
