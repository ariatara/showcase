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

function Product({ product, audience }) {
  const cart = useCommerceContext(), location = useLocation();
  const [count, setCount] = useState(1);
  const [error, setError] = useState(""), [added, setAdded] = useState(false), [choosing, setChoosing] = useState(false);
  const [memberId, setMemberId] = useState("");
  const dialogRef = useRef(), openerRef = useRef(), addingRef = useRef(false);
  const memberProduct = audience === "member";
  const eligible = cart.members.filter((member) => product.target == null || member.membership_category === product.target);
  const available = product.available == null ? 99 : Math.min(99, Math.max(0, product.available));
  const permitted = cart.status === "ready" && (!memberProduct || cart.canPurchaseMemberProducts);
  useEffect(() => {
    if (!choosing) return;
    const dialog = dialogRef.current, opener = openerRef.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal(); dialog.querySelector("select")?.focus();
    return () => { dialog.close(); document.body.style.overflow = overflow; if (opener?.isConnected) opener.focus(); };
  }, [choosing]);
  const add = async (recipient) => {
    if (addingRef.current) return;
    if (!/^\d+$/.test(String(count)) || Number(count) < 1 || Number(count) > available) {
      setError(`Choose a whole-number count from 1 to ${available || 1}.`); return;
    }
    addingRef.current = true; setError(""); setAdded(false);
    try {
      await cart.changeCart("add", { productKind: audience, productId: product.id, quantity: Number(count),
        ...(memberProduct ? { memberId: recipient } : {}) });
      setChoosing(false); setAdded(true);
    } catch (failure) { setError(failure.message); }
    finally { addingRef.current = false; }
  };
  const choose = (event) => {
    setError(""); setAdded(false);
    if (memberProduct && eligible.length > 1) {
      openerRef.current = event.currentTarget; setMemberId(""); setChoosing(true);
    } else void add(memberProduct ? eligible[0]?.id : undefined);
  };
  return <div className={styles.entry}><article className={styles.product} aria-label={product.name}>
    <ProductPicture className={styles.picture} filename={product.image_name} name={product.name} />
    <div><span className={styles.label}>Product Name</span><h3>{product.name}</h3></div>
    <div><span className={styles.label}>Price</span><p>{usd(product.unit_cents)}</p></div>
    <div><span className={styles.label}>Date</span><p>{eventDate(product.event_date)}</p></div>
    <label><span className={styles.label}>Count</span><input type="number" min="1" max="99" step="1"
      aria-label={`Count for ${product.name}`} value={count} onChange={(event) => setCount(event.target.value)} /></label>
  </article>
    <div className={styles.purchase} role="group" aria-label={`Purchase ${product.name}`}>
      {cart.status === "guest" ? <Link className={styles.action} to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>
        <ActionLabel action="login">Sign in to add</ActionLabel></Link> : cart.status === "error" ?
        <p role="alert">{cart.error.message} <button type="button" className={styles.action} onClick={cart.refresh}>Reload cart</button></p> :
        <><button type="button" className={styles.action} onClick={choose}
          disabled={!permitted || cart.busy || available === 0 || (memberProduct && !eligible.length)}>
          <ActionLabel action="cart">{cart.busy ? "Updating cart..." : "Add to cart"}</ActionLabel></button>
          {available === 0 && <span>Sold out</span>}
          {permitted && memberProduct && !eligible.length && <span>Register an eligible member in your account to add this product.</span>}
        </>}
      {error && !choosing && <p role="alert">{error}</p>}
      {added && <p role="status">Added to your cart. <button type="button" className={styles.action} onClick={cart.openDrawer}>
        <ActionLabel action="openCart">Open Cart</ActionLabel></button></p>}
    </div>
    {choosing && <Popup ref={dialogRef} role="dialog" title="Choose a member" aria-label={`Choose a member for ${product.name}`}
      onCancel={(event) => { event.preventDefault(); setChoosing(false); }}
      actions={<><PopupButton action="cancel" disabled={cart.busy} onClick={() => setChoosing(false)}>Cancel</PopupButton>
        <PopupButton action="cart" disabled={cart.busy || !eligible.some((member) => member.id === Number(memberId))}
          onClick={() => add(Number(memberId))}>Add to cart</PopupButton></>}>
      <label>Member for {product.name}<select value={memberId} disabled={cart.busy} onChange={(event) => setMemberId(event.target.value)}>
        <option value="">Choose a member</option>{eligible.map((member) => <option key={member.id} value={member.id}>
          {member.first_name} {member.last_name}</option>)}</select></label>
      {error && <p role="alert">{error}</p>}
    </Popup>}
  </div>;
}
Product.propTypes = { product: PropTypes.object.isRequired, audience: PropTypes.string.isRequired };

function CatalogError({ catalog }) {
  return <p role="alert">{catalog.error.message} <button type="button" className={styles.action} onClick={catalog.retry}>
    <ActionLabel action="refresh">Retry</ActionLabel></button></p>;
}
CatalogError.propTypes = { catalog: PropTypes.object.isRequired };

function Catalog({ catalog, audience }) {
  return <>
    {catalog.error && <CatalogError catalog={catalog} />}
    {!catalog.data && !catalog.error && <p role="status">Loading {audience} products...</p>}
    {catalog.data && (catalog.data.products.length ? catalog.data.products.map((product) => <Product key={product.id} product={product} audience={audience} />)
      : <p>No {audience} products are available for this event.</p>)}
    {catalog.data?.next && <button type="button" className={styles.action} onClick={catalog.more} disabled={catalog.loadingMore}>
      <ActionLabel action="next">More products</ActionLabel></button>}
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
    <EventProductTabs showMemberProducts={Boolean(memberAccess && member.data)} nonMemberProducts={<Catalog key={cart.accountId || "guest"} catalog={nonMember} audience="non-member" />}>
      <Catalog catalog={member} audience="member" />
    </EventProductTabs>
  </section>;
}
EventProducts.propTypes = { eventURL: PropTypes.string.isRequired };
