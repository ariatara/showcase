import ActionLabel from "../ActionLabel";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import AccountCommerceRoutes from "../RouteManagement/AccountCommerceRoutes";
import { commerceRequest, paypalRedirect, useCommerceContext } from "../../Utilities/CommerceApi";
import { accountCommercePath } from "../../Utilities/CommerceNavigation";
import { CartLine } from "./CartContents";
import OrderConfirmation, { OrderTotals } from "./OrderConfirmation";
import styles from "../../../css/Commerce.module.css";

function Checkout() {
  const context = useCommerceContext(), navigate = useNavigate();
  const checkoutPath = accountCommercePath(context.sessionEmail, "shoppingCheckout");
  const [reviewVersion, setReviewVersion] = useState(0);
  const [quote, setQuote] = useState(), [busy, setBusy] = useState(true), [error, setError] = useState("");
  const activeRequest = useRef();
  const reviewedQuote = quote?.cart.version === context.cart.version ? quote : undefined;
  const free = reviewedQuote?.amounts.total === 0;
  const simulated = !free && context.simulatedPayments;
  const submitLabel = free ? "Complete free order" : "Complete Payment";
  const validTotal = Number.isSafeInteger(reviewedQuote?.amounts.total) && reviewedQuote.amounts.total >= 0;
  useEffect(() => {
    if (context.pendingOrderId) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusy(true); setQuote(undefined); setError("");
    commerceRequest("/account/commerce/checkout/quote", { method: "POST", csrf: context.csrf, body: {}, signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setQuote(result); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); activeRequest.current?.abort(); };
  }, [context.csrf, context.pendingOrderId, reviewVersion]);
  const pay = async () => {
    if (busy || context.busy || !reviewedQuote || !validTotal || (!free && !context.paymentsEnabled)) return;
    const controller = new AbortController(); activeRequest.current = controller;
    setBusy(true); setError("");
    try {
      const keyName = `checkout:${context.accountId}:${reviewedQuote.hash}`;
      const key = sessionStorage.getItem(keyName) || crypto.randomUUID();
      sessionStorage.setItem(keyName, key);
      const order = await commerceRequest("/account/commerce/checkout", { method: "POST", csrf: context.csrf,
        body: { hash: reviewedQuote.hash, key }, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!simulated && order.paymentMethod === "paypal" && order.status === "awaiting_approval") window.location.assign(paypalRedirect(order.approvalUrl));
      else navigate(`${checkoutPath}?order=${encodeURIComponent(order.id)}`);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(failure.message);
      if (failure.orderId) navigate(`${checkoutPath}?order=${encodeURIComponent(failure.orderId)}`);
      if (failure.status === 409) setQuote(undefined);
      setBusy(false);
    }
  };
  if (context.pendingOrderId) return <p>An earlier checkout is unresolved. <Link
    to={`${checkoutPath}?order=${encodeURIComponent(context.pendingOrderId)}`}><ActionLabel action="view">Open pending order</ActionLabel></Link>.</p>;
  return <section className={styles.panel}><h1>Review checkout</h1>
    <p>Review your products, applicable recipients and final USD total before completing your order.</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {quote && !reviewedQuote && <p role="alert">Your cart changed. Refresh the total before completing this order.</p>}
    {reviewedQuote && !validTotal && <p role="alert">The order total is unavailable.</p>}
    {!busy && !validTotal && <button type="button" disabled={context.busy} onClick={() => setReviewVersion((version) => version + 1)}>
      <ActionLabel action="refresh">Refresh total</ActionLabel>
    </button>}
    {busy && !reviewedQuote && <p role="status">Loading order total...</p>}
    {reviewedQuote && <>
      {reviewedQuote.cart.lines.map((line) => <CartLine key={line.id} line={line} buyerName={context.buyerName} />)}
      <OrderTotals amounts={reviewedQuote.amounts} />
      {reviewedQuote.cart.lines.some((line) => line.product_kind === "membership") && <p>Membership fees cannot be discounted.</p>}
      {free && <p>No payment required. Payment fee waived.</p>}
      {simulated && <p>Development mode: no money will be charged.</p>}
      <div className={styles.inline}>
        <button onClick={pay} disabled={busy || context.busy || !validTotal || (!free && !context.paymentsEnabled)}>
          <ActionLabel action={free || simulated ? "confirm" : "checkout"}>{busy ? "Preparing order..." : submitLabel}</ActionLabel>
        </button>
        <button type="button" onClick={() => navigate(accountCommercePath(context.sessionEmail, "shoppingArea"))}>
          <ActionLabel action="previous">Back To Cart</ActionLabel>
        </button>
      </div>
      {!free && !context.paymentsEnabled && <p>Paid purchasing is not enabled. No PayPal payment can be created.</p>}
    </>}
  </section>;
}
export default function ShoppingCheckout() {
  const [query] = useSearchParams(), params = useParams(), id = params.id || query.get("order");
  const context = useCommerceContext();
  return <main className={styles.page}><AccountCommerceRoutes>{id ?
    <OrderConfirmation key={`${context.accountId}:${id}`} id={id} action={query.get("action") || ""} /> :
    <Checkout key={context.accountId} />}</AccountCommerceRoutes></main>;
}
