import ActionLabel from "../ActionLabel";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import AccountCommerceRoutes from "../RouteManagement/AccountCommerceRoutes";
import { commerceRequest, paypalRedirect, useCommerceContext } from "../../Utilities/CommerceApi";
import OrderConfirmation, { OrderTotals } from "./OrderConfirmation";
import styles from "../../../css/Commerce.module.css";
import cartStyles from "../../../css/ShoppingCart.module.css";

function Checkout() {
  const context = useCommerceContext(), navigate = useNavigate();
  const [coupon, setCoupon] = useState(""), [quote, setQuote] = useState(), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const activeRequest = useRef();
  const reviewedQuote = quote?.cart.version === context.cart.version ? quote : undefined;
  const free = reviewedQuote?.amounts.total === 0;
  const validTotal = Number.isSafeInteger(reviewedQuote?.amounts.total) && reviewedQuote.amounts.total >= 0;
  useEffect(() => {
    if (context.pendingOrderId) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusy(true); setQuote(undefined); setError("");
    commerceRequest("/account/commerce/checkout/quote", { method: "POST", csrf: context.csrf, body: { coupon: "" }, signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setQuote(result); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); activeRequest.current?.abort(); };
  }, [context.csrf, context.pendingOrderId]);
  const review = async (event) => {
    event.preventDefault();
    if (busy || context.busy) return;
    const controller = new AbortController(); activeRequest.current = controller;
    setBusy(true); setQuote(undefined); setError("");
    try {
      const result = await commerceRequest("/account/commerce/checkout/quote", { method: "POST", csrf: context.csrf, body: { coupon }, signal: controller.signal });
      if (!controller.signal.aborted) setQuote(result);
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  };
  const pay = async () => {
    if (busy || context.busy || !reviewedQuote || !validTotal || (!free && !context.paymentsEnabled)) return;
    const controller = new AbortController(); activeRequest.current = controller;
    setBusy(true); setError("");
    try {
      const keyName = `checkout:${context.accountId}:${reviewedQuote.hash}`;
      const key = sessionStorage.getItem(keyName) || crypto.randomUUID();
      sessionStorage.setItem(keyName, key);
      const order = await commerceRequest("/account/commerce/checkout", { method: "POST", csrf: context.csrf,
        body: { hash: reviewedQuote.hash, coupon: reviewedQuote.coupon?.code || "", key }, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (order.paymentMethod === "paypal" && order.status === "awaiting_approval") window.location.assign(paypalRedirect(order.approvalUrl));
      else navigate(`/shoppingCheckout?order=${encodeURIComponent(order.id)}`);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(failure.message);
      if (failure.orderId) navigate(`/shoppingCheckout?order=${encodeURIComponent(failure.orderId)}`);
      if (failure.status === 409) setQuote(undefined);
      setBusy(false);
    }
  };
  if (context.pendingOrderId) return <p>An earlier checkout is unresolved. <Link
    to={`/shoppingCheckout?order=${encodeURIComponent(context.pendingOrderId)}`}><ActionLabel action="view">Open pending order</ActionLabel></Link>.</p>;
  return <section className={styles.panel}><h1>Review checkout</h1>
    <p>Review your products, applicable recipients and final USD total before completing your order.</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {quote && !reviewedQuote && <p role="alert">Your cart changed. Review your total again before completing this order.</p>}
    <form onSubmit={review}><label>Coupon code<input value={coupon} maxLength={32} onChange={(event) => {
      setCoupon(event.target.value.toUpperCase()); setQuote(undefined);
    }} disabled={busy || context.busy} /></label><button disabled={busy || context.busy}><ActionLabel action="checkout">Review total</ActionLabel></button></form>
    {busy && !reviewedQuote && <p role="status">Reviewing order...</p>}
    {reviewedQuote && <>{reviewedQuote.cart.lines.map((line) => {
      const member = line.product_kind !== "non-member";
      const membership = line.product_kind === "membership";
      const recipient = [line.first_name, line.last_name].filter(Boolean).join(" ");
      return <div className={cartStyles.checkoutLine} key={line.id}>
        <strong>{membership ? line.name : `${line.event_title}: ${line.name}`}</strong>
        <p>{membership ? `Membership fee - ${line.membership_category}` : member ? "Member product" : "Non-Member product"}</p>
        {member && <p>{recipient ? `For ${recipient}` : "Recipient unavailable"}</p>}
        {!membership && <p>Quantity {line.quantity}</p>}
      </div>;
    })}
      <OrderTotals amounts={reviewedQuote.amounts} />
      {reviewedQuote.cart.lines.some((line) => line.product_kind === "membership") && <p>Membership fees cannot be discounted.</p>}
      {reviewedQuote.coupon && <p>Applied coupon: {reviewedQuote.coupon.code}</p>}
      {free && <p>No payment required. Payment fee waived.</p>}
      {!validTotal && <p role="alert">The order total is unavailable. Review your total again.</p>}
      <button onClick={pay} disabled={busy || context.busy || !validTotal || (!free && !context.paymentsEnabled)}>
        <ActionLabel action={free ? "confirm" : "checkout"}>{busy ? "Preparing order..." : free ? "Complete free order" : "Pay with PayPal"}</ActionLabel>
      </button>
      {!free && !context.paymentsEnabled && <p>Paid purchasing is not enabled. No PayPal payment can be created.</p>}
    </>}
    <p><Link to="/shoppingArea"><ActionLabel action="previous">Back to cart</ActionLabel></Link></p>
  </section>;
}
export default function ShoppingCheckout() {
  const [query] = useSearchParams(), params = useParams(), id = params.id || query.get("order");
  const context = useCommerceContext();
  return <main className={styles.page}><AccountCommerceRoutes>{id ?
    <OrderConfirmation key={`${context.accountId}:${id}`} id={id} action={query.get("action") || ""} /> :
    <Checkout key={context.accountId} />}</AccountCommerceRoutes></main>;
}
