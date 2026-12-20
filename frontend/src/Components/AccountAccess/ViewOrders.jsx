import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import PropTypes from "prop-types";
import { commerceRequest, formatOrderStatus, orderEventQrUrl, usd, useCommerceContext } from "../../Utilities/CommerceApi";
import ActionLabel from "../ActionLabel";
import loginStyle from "../../../css/Login.module.css";
import orderStyles from "../../../css/AccountOrders.module.css";
import styles from "../../../css/AccountDashboard.module.css";

const signIn = <p className="p-3"><Link to="/login">Sign in</Link> to view your orders.</p>;

export default function ViewOrders() {
  const { account_email } = useParams();
  const { sessionEmail, sessionGeneration } = useCommerceContext();
  if (typeof sessionEmail !== "string" || !sessionEmail) return signIn;
  if (account_email.toLowerCase() !== sessionEmail.toLowerCase()) {
    return <p role="alert" className="p-3">This page does not match the signed-in account.{" "}
      <Link to={`/accountDashboard/${encodeURIComponent(sessionEmail)}/viewOrders`}>View my orders</Link></p>;
  }
  return <OrderHistory key={sessionGeneration} />;
}

function EventQr({ id, state }) {
  const dialog = useRef();
  const [open, setOpen] = useState(false), [failed, setFailed] = useState(false);
  const { refresh, isSessionCurrent } = useCommerceContext();
  if (state === "ineligible") return "Not applicable";
  if (state === "preparing") return "Preparing QR";
  if (state !== "ready" || failed) return "QR unavailable";
  const src = orderEventQrUrl(id);
  const unavailable = () => {
    dialog.current?.close();
    setFailed(true);
    void refresh();
  };
  return <>
    <button className={orderStyles.qrThumbnail} type="button" aria-label={`Open event QR for order ${id}`}
      aria-haspopup="dialog" onClick={() => {
        if (!isSessionCurrent()) return void refresh();
        setOpen(true);
        dialog.current.showModal();
      }}>
      <img src={src} crossOrigin="use-credentials" alt="" width="16" height="16" loading="lazy" onError={unavailable} />
    </button>
    <dialog className={styles.qrDialog} ref={dialog} aria-label={`Event QR for order ${id}`} onClose={() => setOpen(false)}>
      {open && <img src={src} crossOrigin="use-credentials" alt={`Event QR for order ${id}`} onError={unavailable} />}
      <button type="button" className="btn btn-dark" onClick={() => dialog.current.close()}>Close</button>
    </dialog>
  </>;
}
EventQr.propTypes = { id: PropTypes.string.isRequired, state: PropTypes.string.isRequired };

function OrderHistory() {
  const { refresh, isSessionCurrent } = useCommerceContext();
  const [cursors, setCursors] = useState([]);
  const [page, setPage] = useState(), [error, setError] = useState();
  useEffect(() => {
    if (!isSessionCurrent()) return void refresh();
    const controller = new AbortController();
    const query = new URLSearchParams({ limit: "20" });
    if (cursors.length) query.set("cursor", cursors.at(-1));
    setPage(undefined);
    setError(undefined);
    commerceRequest(`/account/commerce/orders?${query}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (!isSessionCurrent()) return void refresh();
      if (!Array.isArray(result?.orders)) throw new Error("Unable to load orders.");
      setPage(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [cursors, isSessionCurrent, refresh]);

  if ([401, 403].includes(error?.status)) return signIn;
  return <section className={`${orderStyles.page} d-flex flex-column`}>
    {error && <p role="alert">{error.message}</p>}
    {!page && !error && <p role="status">Loading orders...</p>}
    <div role="region" aria-label="Order List" className={`${loginStyle.loginForm} ${orderStyles.panel} rounded-3 border text-orangered`}>
      <div className={orderStyles.panelHeader}>
        <div className="d-flex justify-content-center">
        <h3>Order List</h3>
        </div>
        <button type="button" className={`btn btn-dark btn-sm ${orderStyles.refresh}`} aria-label="Refresh orders"
          disabled={!page && !error} onClick={() => setCursors([...cursors])}>
          <i className="bi bi-arrow-clockwise" aria-hidden="true" />
        </button>
      </div>
      {page?.orders.length === 0 && <p>No orders yet.</p>}
      {page?.orders.length > 0 && <div className="table-responsive mt-3" role="region" aria-label="Order table" tabIndex={0}>
        <table className="table mb-0">
          <thead><tr>
            <th scope="col">Order ID</th><th scope="col">Order Date</th><th scope="col">Events</th>
            <th scope="col">Status</th><th scope="col">Total</th><th scope="col">Event QR</th>
          </tr></thead>
          <tbody>{page.orders.map((order) => <tr key={order.id}>
            <th scope="row" className="fw-normal text-break">{order.id}</th>
            <td><time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleDateString()}</time></td>
            <td>{Array.isArray(order.eventNames) && order.eventNames.length ? order.eventNames.join(", ") : "—"}</td>
            <td>{formatOrderStatus(order.status)}</td>
            <td className="text-nowrap">{usd(order.total)} {order.currency}</td>
            <td><EventQr id={order.id} state={order.eventQr} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </div>
    <div className="d-flex gap-2 flex-wrap">
      {cursors.length > 0 && <button type="button" className="btn btn-outline-dark" onClick={() => setCursors(cursors.slice(0, -1))}>
        <ActionLabel action="previous">Newer orders</ActionLabel>
      </button>}
      {page?.next && <button type="button" className="btn btn-outline-dark" onClick={() => setCursors([...cursors, page.next])}>
        <ActionLabel action="next">Older orders</ActionLabel>
      </button>}
    </div>
  </section>;
}
