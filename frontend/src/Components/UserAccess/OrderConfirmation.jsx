import ActionLabel from "../ActionLabel";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import PropTypes from "prop-types";
import { commerceRequest, paypalRedirect, usd, useCommerceContext } from "../../Utilities/CommerceApi";
import styles from "../../../css/Commerce.module.css";
import cartStyles from "../../../css/ShoppingCart.module.css";

export function OrderTotals({ amounts }) {
  return <dl className={styles.totals}>
    <dt>Merchandise subtotal</dt><dd>{usd(amounts.subtotal)}</dd>
    <dt>Coupon discount</dt><dd>-{usd(amounts.discount)}</dd>
    <dt>Payment fee</dt><dd>{usd(amounts.fee)}</dd>
    <dt className={styles.total}>Total (USD)</dt><dd className={styles.total}>{usd(amounts.total)}</dd>
  </dl>;
}
OrderTotals.propTypes = { amounts: PropTypes.object.isRequired };
const finalStates = ["completed", "paid", "cancelled", "expired", "failed", "refunded", "reversed"];

export default function OrderConfirmation({ id, action }) {
  const context = useCommerceContext(), [order, setOrder] = useState(), [error, setError] = useState(""), [busy, setBusy] = useState(true);
  const activeRequest = useRef();
  const { refresh } = context;
  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    const load = async () => {
      setBusy(true); setOrder(undefined); setError("");
      try {
        let current = await commerceRequest(`/account/commerce/orders/${encodeURIComponent(id)}`, { signal: controller.signal });
        if (current.paymentMethod === "paypal" && !finalStates.includes(current.status) && ["return", "cancel"].includes(action)) {
          current = await commerceRequest(`/account/commerce/orders/${encodeURIComponent(id)}/${action === "cancel" ? "cancel" : "capture"}`,
            { method: "POST", csrf: context.csrf, signal: controller.signal });
        }
        if (!controller.signal.aborted) setOrder(current);
      } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
      finally { if (!controller.signal.aborted) setBusy(false); }
    };
    load();
    return () => { controller.abort(); activeRequest.current?.abort(); };
  }, [id, action, context.csrf]);
  useEffect(() => {
    if (order && finalStates.includes(order.status)) void refresh();
  }, [order, refresh]);
  const update = async (operation) => {
    if (busy || (operation && order?.paymentMethod !== "paypal")) return;
    const controller = new AbortController(); activeRequest.current = controller;
    setBusy(true); setError("");
    try {
      const current = await commerceRequest(`/account/commerce/orders/${encodeURIComponent(id)}${operation ? "/" + operation : ""}`,
        { ...(operation ? { method: "POST", csrf: context.csrf } : {}), signal: controller.signal });
      if (!controller.signal.aborted) setOrder(current);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure.message);
        if ([401, 403].includes(failure.status)) { setOrder(undefined); void refresh(); }
      }
    } finally { if (!controller.signal.aborted) setBusy(false); }
  };
  const resume = () => {
    if (order?.paymentMethod !== "paypal" || !context.paymentsEnabled || busy) return;
    try { window.location.assign(paypalRedirect(order.approvalUrl)); } catch (failure) { setError(failure.message); }
  };
  const freeComplete = order?.status === "completed" && order.paymentMethod === "none";
  const paidComplete = order?.status === "paid" && order.paymentMethod === "paypal";
  return <section className={styles.panel}>
    <h1>{freeComplete ? "Order confirmed" : paidComplete ? "Payment confirmed" : "Order status"}</h1>
    <p>Order: {order?.id || id}</p>
    {freeComplete && <p>No payment required</p>}
    {busy && <p role="status">Checking order...</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {order && <><p>Status: <strong>{order.status.replaceAll("_", " ")}</strong></p>
      {!finalStates.includes(order.status) && <p>{order.paymentMethod === "none"
        ? "Your order is not yet confirmed. Refresh its status before starting another order."
        : "Payment is not yet confirmed. Do not start another payment while this order is being checked."}</p>}
      {order.items.map((item, index) => {
        const member = item.product_kind !== "non-member" && item.productKind !== "non-member";
        const membership = item.product_kind === "membership" || item.productKind === "membership";
        return <div className={cartStyles.checkoutLine} key={item.id || index}>
          <strong>{membership ? item.name : `${item.eventTitle}: ${item.name}`}</strong>
          <p>{membership ? `Membership fee - ${item.membershipCategory}` : member ? "Member product" : "Non-Member product"}</p>
          {member && <p>{item.memberName ? `For ${item.memberName}` : "Recipient unavailable"}</p>}
          <p>{!membership && `Quantity ${item.quantity} at `}{Number.isSafeInteger(item.unit_cents) && item.unit_cents >= 0 ? usd(item.unit_cents) : "Price unavailable"}</p>
        </div>;
      })}
      <OrderTotals amounts={order.amounts} />
      {(paidComplete || freeComplete) && order.items.some((item) => item.product_kind === "membership" || item.productKind === "membership") &&
        <p>Membership remains inactive. Activation is not available yet.</p>}
      {order.coupon && <p>Coupon: {order.coupon}</p>}
      {order.paymentMethod === "paypal" && order.status === "awaiting_approval" && order.approvalUrl && <button disabled={busy || !context.paymentsEnabled} onClick={resume}>
        <ActionLabel action="checkout">Continue to PayPal</ActionLabel>
      </button>}
      {order.paymentMethod === "paypal" && order.status === "awaiting_approval" && <button disabled={busy} onClick={() => update("cancel")}><ActionLabel action="cancel">Cancel checkout</ActionLabel></button>}
    </>}
    <button disabled={busy} onClick={() => update(order?.paymentMethod === "paypal" && !finalStates.includes(order.status) ? "capture" : "")}><ActionLabel action="refresh">Refresh order status</ActionLabel></button>
    <Link to="/shoppingArea"><ActionLabel action="previous">Back to cart</ActionLabel></Link>
  </section>;
}
OrderConfirmation.propTypes = { id: PropTypes.string.isRequired, action: PropTypes.string };
