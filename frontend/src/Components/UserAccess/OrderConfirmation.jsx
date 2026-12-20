import ActionLabel from "../ActionLabel";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import PropTypes from "prop-types";
import { commerceRequest, formatOrderStatus, orderEventQrUrl, paypalRedirect, usd, useCommerceContext } from "../../Utilities/CommerceApi";
import { accountCommercePath } from "../../Utilities/CommerceNavigation";
import styles from "../../../css/Commerce.module.css";
import cartStyles from "../../../css/ShoppingCart.module.css";

export function OrderTotals({ amounts }) {
  return <dl className={styles.totals}>
    <dt>Merchandise subtotal</dt><dd>{usd(amounts.subtotal)}</dd>
    {amounts.discount > 0 && <><dt>Coupon discount</dt><dd>-{usd(amounts.discount)}</dd></>}
    <dt>Payment fee</dt><dd>{usd(amounts.fee)}</dd>
    <dt className={styles.total}>Total (USD)</dt><dd className={styles.total}>{usd(amounts.total)}</dd>
  </dl>;
}
OrderTotals.propTypes = { amounts: PropTypes.object.isRequired };
const finalStates = ["completed", "paid", "cancelled", "expired", "failed", "refunded", "reversed"];
const isMembership = (item) => item.product_kind === "membership" || item.productKind === "membership";
const qrRetryDelays = [3000, 7000, 15000, 30000, 30000];

function SaleQr({ id }) {
  const { refresh, isSessionCurrent } = useCommerceContext();
  const [attempt, setAttempt] = useState(0);
  const [qr, setQr] = useState({ state: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    let timer, url;
    const load = async (retry = 0) => {
      if (!isSessionCurrent()) return void refresh();
      try {
        const response = await fetch(orderEventQrUrl(id), { credentials: "include", cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 404) return setQr({ state: "ineligible" });
        if (response.status === 409) {
          setQr({ state: "preparing" });
          if (retry < qrRetryDelays.length) timer = setTimeout(() => load(retry + 1), qrRetryDelays[retry]);
          return;
        }
        if (!response.ok || response.headers.get("content-type") !== "image/png") {
          if (response.status === 401 || response.status === 403) void refresh();
          return setQr({ state: "failed" });
        }
        const png = await response.blob();
        if (controller.signal.aborted) return;
        if (!isSessionCurrent()) return void refresh();
        url = URL.createObjectURL(png);
        setQr({ state: "ready", url });
      } catch {
        if (!controller.signal.aborted) setQr({ state: "failed" });
      }
    };
    setQr({ state: "loading" });
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, attempt, refresh, isSessionCurrent]);
  if (qr.state === "ineligible") return null;
  return <div>
    <h2>Sale QR code</h2>
    {qr.state === "ready" && <img className={`img-fluid mb-3 ${styles.saleQr}`} src={qr.url} alt={`Sale QR code for order ${id}`}
      onError={() => setQr({ state: "failed" })} />}
    {qr.state === "loading" && <p role="status">Loading QR...</p>}
    {qr.state === "preparing" && <p role="status">Preparing QR</p>}
    {qr.state === "failed" && <p role="alert">QR unavailable</p>}
    {["preparing", "failed"].includes(qr.state) && <button type="button" onClick={() => setAttempt(attempt + 1)}>
      <ActionLabel action="refresh">Refresh QR</ActionLabel>
    </button>}
  </div>;
}
SaleQr.propTypes = { id: PropTypes.string.isRequired };

export default function OrderConfirmation({ id, action }) {
  const context = useCommerceContext(), [order, setOrder] = useState(), [error, setError] = useState(""), [busy, setBusy] = useState(true);
  const activeRequest = useRef();
  const { refresh, simulatedPayments } = context;
  const paypal = !simulatedPayments && order?.paymentMethod === "paypal";
  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    const load = async () => {
      setBusy(true); setOrder(undefined); setError("");
      try {
        let current = await commerceRequest(`/account/commerce/orders/${encodeURIComponent(id)}`, { signal: controller.signal });
        if (!simulatedPayments && current.paymentMethod === "paypal" && !finalStates.includes(current.status) && ["return", "cancel"].includes(action)) {
          current = await commerceRequest(`/account/commerce/orders/${encodeURIComponent(id)}/${action === "cancel" ? "cancel" : "capture"}`,
            { method: "POST", csrf: context.csrf, signal: controller.signal });
        }
        if (!controller.signal.aborted) setOrder(current);
      } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
      finally { if (!controller.signal.aborted) setBusy(false); }
    };
    load();
    return () => { controller.abort(); activeRequest.current?.abort(); };
  }, [id, action, context.csrf, simulatedPayments]);
  useEffect(() => {
    if (order && finalStates.includes(order.status)) void refresh();
  }, [order, refresh]);
  const update = async (operation) => {
    if (busy || (operation && !paypal)) return;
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
    if (!paypal || !context.paymentsEnabled || busy) return;
    try { window.location.assign(paypalRedirect(order.approvalUrl)); } catch (failure) { setError(failure.message); }
  };
  const freeComplete = order?.status === "completed" && order.paymentMethod === "none";
  const simulated = order?.paymentMethod === "development";
  const paidComplete = order?.status === "paid" && (simulated || order.paymentMethod === "paypal");
  const paidHeading = simulated ? "Test order confirmed" : "Payment confirmed";
  return <section className={styles.panel}>
    <h1>{freeComplete ? "Order confirmed" : paidComplete ? paidHeading : "Order status"}</h1>
    <p>Order: {order?.id || id}</p>
    {freeComplete && <p>No payment required</p>}
    {simulated && <p>Simulated payment. No money was charged.</p>}
    {busy && <p role="status">Checking order...</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {order && <><p>Status: <strong>{formatOrderStatus(order.status)}</strong></p>
      {!busy && (paidComplete || freeComplete) && order.items.some((item) => !isMembership(item)) &&
        <SaleQr key={order.id} id={order.id} />}
      {!finalStates.includes(order.status) && <p>{simulatedPayments && order.paymentMethod === "paypal"
        ? "This PayPal checkout cannot be resumed in development mode."
        : order.paymentMethod === "none"
        ? "Your order is not yet confirmed. Refresh its status before starting another order."
        : "Payment is not yet confirmed. Do not start another payment while this order is being checked."}</p>}
      {order.items.map((item, index) => {
        const member = item.product_kind !== "non-member" && item.productKind !== "non-member";
        const membership = isMembership(item);
        return <div className={cartStyles.checkoutLine} key={item.id || index}>
          <strong>{membership ? item.name : `${item.eventTitle}: ${item.name}`}</strong>
          <p>{membership ? `Membership fee - ${item.membershipCategory}` : member ? "Member product" : "Non-Member product"}</p>
          {member && <p>{item.memberName ? `For ${item.memberName}` : "Recipient unavailable"}</p>}
          <p>{!membership && `Quantity ${item.quantity} at `}{Number.isSafeInteger(item.unit_cents) && item.unit_cents >= 0 ? usd(item.unit_cents) : "Price unavailable"}</p>
        </div>;
      })}
      <OrderTotals amounts={order.amounts} />
      {(paidComplete || freeComplete) && order.items.some(isMembership) &&
        <p>Membership remains inactive. Activation is not available yet.</p>}
      {order.coupon && <p>Coupon: {order.coupon}</p>}
      {paypal && order.status === "awaiting_approval" && order.approvalUrl && <button disabled={busy || !context.paymentsEnabled} onClick={resume}>
        <ActionLabel action="checkout">Continue to PayPal</ActionLabel>
      </button>}
      {paypal && order.status === "awaiting_approval" && <button disabled={busy} onClick={() => update("cancel")}><ActionLabel action="cancel">Cancel checkout</ActionLabel></button>}
    </>}
    <button disabled={busy} onClick={() => update(paypal && !finalStates.includes(order.status) ? "capture" : "")}><ActionLabel action="refresh">Refresh order status</ActionLabel></button>
    <Link to={accountCommercePath(context.sessionEmail, "shoppingArea")}><ActionLabel action="previous">Back to cart</ActionLabel></Link>
  </section>;
}
OrderConfirmation.propTypes = { id: PropTypes.string.isRequired, action: PropTypes.string };
