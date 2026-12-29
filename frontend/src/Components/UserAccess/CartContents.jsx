import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import PropTypes from "prop-types";
import ActionLabel from "../ActionLabel";
import ProductPicture from "../ProductPicture";
import { usd, useCommerceContext } from "../../Utilities/CommerceApi";
import { accountCommercePath } from "../../Utilities/CommerceNavigation";
import { eventDate } from "../../Utilities/EventViewFormatting";
import styles from "../../../css/ShoppingCart.module.css";

const validPrice = (value) => Number.isSafeInteger(value) && value >= 0;
const groupTitle = (line) => line.product_kind === "membership" ? "Memberships" : line.event_title || "Event unavailable";

export function CartLine({ line, busy, change, buyerName }) {
  const quantityId = useId();
  const quantityInput = useRef(null);
  useEffect(() => { if (quantityInput.current) quantityInput.current.value = String(line.quantity); }, [line.quantity]);
  const name = line.name || "Incomplete product";
  const member = line.product_kind !== "non-member";
  const membership = line.product_kind === "membership";
  const date = !membership && eventDate(line.event_date, { weekday: "long" });
  const recipient = member ? [line.first_name, line.last_name].filter(Boolean).join(" ") : buyerName;
  const audience = membership ? "Membership fee" : member ? "Member product" : "Non-member product";
  const description = recipient ? `${audience} for ${recipient}` : `${audience} - ${member ? "Recipient" : "Account name"} unavailable`;
  const total = validPrice(line.unit_cents) ? line.unit_cents * line.quantity : null;
  return <article className={`${styles.line}${membership ? ` ${styles.membershipLine}` : ""}`}>
    {!membership && <ProductPicture filename={line.image_name} name={name} className={styles.picture} />}
    <div className={styles.details}>
      <h3>{name}</h3>
      <p className={styles.audience} title={description}>{description}</p>
      <p>{membership ? `Category: ${line.membership_category}` : groupTitle(line)}{date && `: ${date}`}</p>
      <p>{validPrice(line.unit_cents) ? `${usd(line.unit_cents)}${membership ? "" : " each"}` : "Price unavailable"}</p>
      {line.issue && <p role="alert" className={styles.error}>{line.issue}</p>}
      {line.changed && <p>Product details have changed. Review the current price and availability.</p>}
      {change ? <form className={styles.controls} onSubmit={(event) => {
        event.preventDefault();
        if (membership) return;
        const quantity = Number(new FormData(event.currentTarget).get("quantity"));
        if (Number.isInteger(quantity) && quantity >= 1 && quantity <= 99) change("update", { itemId: line.id, quantity });
      }}>
        {!membership && <><label htmlFor={quantityId}>Quantity
          <input ref={quantityInput} id={quantityId} name="quantity" type="number" min="1" max="99" step="1"
            aria-label={`Quantity for ${name}`} defaultValue={line.quantity} disabled={busy} required />
        </label>
        <button type="submit" disabled={busy}><ActionLabel action="save">Update</ActionLabel></button></>}
        <button type="button" disabled={busy || (membership && line.removable === false)} onClick={() => change("remove", { itemId: line.id })}>
          <ActionLabel action="delete">Remove</ActionLabel>
        </button>
      </form> : !membership && <p>Quantity {line.quantity}</p>}
      {change && membership && line.removable === false && <p>This membership has a pending or completed payment and cannot be removed.</p>}
      <p className={styles.lineTotal}>Line total: {validPrice(total) ? usd(total) : "Unavailable"}</p>
    </div>
  </article>;
}
CartLine.propTypes = { line: PropTypes.object.isRequired, busy: PropTypes.bool, change: PropTypes.func,
  buyerName: PropTypes.string };

export default function CartContents({ drawer = false, onNavigate }) {
  const context = useCommerceContext();
  const navigate = useNavigate();
  const firstEventHeadingId = useId();
  const [error, setError] = useState("");
  const openPage = (path) => {
    onNavigate?.();
    navigate(path);
  };
  const change = async (action, input) => {
    setError("");
    try { await context.changeCart(action, input); }
    catch (failure) { setError(failure.message || "Cart could not be updated. Please try again."); }
  };
  if (context.status === "loading") return <p role="status">Loading shopping cart...</p>;
  if (context.status === "guest") return <p>Sign in to use your shopping cart.</p>;
  if (context.status === "error") return <div role="alert" className={styles.error}>
    {context.error?.message || "Cart could not be loaded."}
    <button type="button" onClick={context.refresh}><ActionLabel action="refresh">Reload cart</ActionLabel></button>
  </div>;
  const { cart, busy, pendingOrderId } = context;
  const newestFirst = [...cart.lines].sort((a, b) => b.id - a.id);
  const groups = new Map();
  for (const line of newestFirst) {
    const key = line.product_kind === "membership" ? "memberships" : `event:${line.event_url || line.event_id || "unavailable"}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  }
  const invalid = cart.lines.some((line) => line.issue || !validPrice(line.unit_cents));
  const firstEvent = !drawer && newestFirst[0];
  return <div className={styles.contents} aria-busy={busy}>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={`${styles.layout}${firstEvent ? ` ${styles.alignedLayout}` : ""}`}>
      {firstEvent && <header className={`${styles.eventHeader} ${styles.firstEventHeader}`}>
        <h2 id={firstEventHeadingId}>{groupTitle(firstEvent)}</h2>
      </header>}
      <div className={styles.groups}>
        {!cart.lines.length && <p>Your cart is empty.</p>}
        {[...groups].map(([key, lines], index) => <section className={styles.group} key={key}
          aria-labelledby={firstEvent && index === 0 ? firstEventHeadingId : undefined}>
          {(!firstEvent || index > 0) && <header className={styles.eventHeader}>
            <h2>{groupTitle(lines[0])}</h2>
          </header>}
          {lines.map((line) => <CartLine key={line.id} line={line} busy={busy} change={change} buyerName={context.buyerName} />)}
        </section>)}
      </div>
      <aside className={styles.summary} aria-label="Cart Summary">
        <h2>Cart Summary</h2>
        <p>{cart.cartCount} {cart.cartCount === 1 ? "item" : "items"}</p>
        <dl><dt>Subtotal (USD)</dt><dd>{!invalid && validPrice(cart.subtotal_cents) ? usd(cart.subtotal_cents) : "Unavailable"}</dd></dl>
        <p>Discounts and any payment fee are shown at checkout.</p>
        {cart.lines.some((line) => line.product_kind === "membership") && <p>Membership fees cannot be discounted.</p>}
        {pendingOrderId ? <p>An earlier checkout is unresolved. <Link
          to={`${accountCommercePath(context.sessionEmail, "shoppingCheckout")}?order=${encodeURIComponent(pendingOrderId)}`} onClick={onNavigate}>
          <ActionLabel action="view">Open pending order</ActionLabel>
        </Link></p> : <>
          {invalid && <p>Resolve unavailable items before checkout.</p>}
          {Boolean(cart.lines.length) && !invalid && !busy && <button type="button" className={styles.checkout}
            onClick={() => openPage(accountCommercePath(context.sessionEmail, "shoppingCheckout"))}>
            <ActionLabel action="checkout">Checkout</ActionLabel>
          </button>}
        </>}
        {drawer && <button type="button" className={styles.openCart} disabled={!cart.lines.length} onClick={() =>
          openPage(accountCommercePath(context.sessionEmail, "shoppingArea"))}>
          <ActionLabel action="openCart">Open Cart</ActionLabel></button>}
      </aside>
    </div>
  </div>;
}
CartContents.propTypes = { drawer: PropTypes.bool, onNavigate: PropTypes.func };
