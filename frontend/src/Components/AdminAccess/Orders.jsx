import { useEffect, useRef, useState } from "react";
import ActionLabel from "../ActionLabel";
import { commerceRequest, formatOrderStatus, usd } from "../../Utilities/CommerceApi";

const Orders = () => {
  const [cursors, setCursors] = useState([]);
  const [selectedEventIds, setSelectedEventIds] = useState([]);
  const [eventFilterOpen, setEventFilterOpen] = useState(false);
  const [page, setPage] = useState();
  const [error, setError] = useState();
  const eventFilterRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ limit: "20" });
    if (cursors.length) query.set("cursor", cursors.at(-1));
    if (selectedEventIds.length) query.set("eventIds", selectedEventIds.join(","));
    setPage(undefined);
    setError(undefined);
    commerceRequest(`/auth/commerce/orders?${query}`, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(result?.orders)) throw new Error("Unable to load orders.");
      setPage(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [cursors, selectedEventIds]);

  useEffect(() => {
    if (!eventFilterOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!eventFilterRef.current?.contains(event.target)) setEventFilterOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setEventFilterOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [eventFilterOpen]);

  const eventFilterLabel = selectedEventIds.length === 0 ? "All events" :
    selectedEventIds.map((id) => page?.events?.find((event) => String(event.id) === id)?.name || id).join(", ");

  return (
    <div className="px-5 mt-3">
      <div className="d-flex justify-content-center align-items-center position-relative">
        <h3>Event Order List</h3>
        <button type="button" className="btn btn-dark btn-sm position-absolute end-0" aria-label="Refresh orders"
          disabled={!page && !error} onClick={() => setCursors([...cursors])}>
          <i className="bi bi-arrow-clockwise" aria-hidden="true" />
        </button>
      </div>
      {error && <p role="alert">{error.message}</p>}
      {!page && !error && <p role="status">Loading orders...</p>}
      <div className="mt-3">
        {page && <div className="card bg-dark border-secondary p-2 mb-3" ref={eventFilterRef} style={{ width: "20%" }}>
          <label htmlFor="event-order-filter-toggle" className="form-label text-white mb-1">Select Event</label>
          <div className="position-relative">
            <button id="event-order-filter-toggle" type="button" className="btn btn-outline-dark text-white" aria-label={eventFilterLabel}
              aria-haspopup="true" aria-expanded={eventFilterOpen} aria-controls="event-order-filter-menu"
              onClick={() => setEventFilterOpen((open) => !open)}>
              {eventFilterLabel}
              <i className="bi bi-chevron-down ms-2" aria-hidden="true" />
            </button>
            {eventFilterOpen && <div id="event-order-filter-menu"
              className="position-absolute start-0 top-100 bg-body text-light border rounded shadow p-2"
              role="group" aria-label="Event filters"
              style={{ maxHeight: "20rem", minWidth: "14rem", overflowY: "auto", zIndex: 5 }}>
              <label className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
                <input type="checkbox" className="form-check-input m-0" checked={selectedEventIds.length === 0}
                  onChange={() => { setSelectedEventIds([]); setCursors([]); }} />
                <span>All events</span>
              </label>
              {page.events?.map((event) => {
                const id = String(event.id);
                return <label key={id} className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
                  <input type="checkbox" className="form-check-input m-0" checked={selectedEventIds.includes(id)}
                    onChange={() => {
                      setSelectedEventIds((current) => current.includes(id)
                        ? current.filter((selected) => selected !== id) : [...current, id]);
                      setCursors([]);
                    }} />
                  <span>{event.name}</span>
                </label>;
              })}
            </div>}
          </div>
        </div>}
        {page?.orders.length === 0 && <p>No event product purchases yet.</p>}
        {page?.orders.length > 0 && <div className="table-responsive" role="region" aria-label="Order table" tabIndex={0}>
          <table className="table mb-0">
            <thead>
              <tr>
                <th scope="col">Order ID</th>
                <th scope="col">Buyer</th>
                <th scope="col">Order Date</th>
                <th scope="col">Event</th>
                <th scope="col">Product</th>
                <th scope="col">Event Date</th>
                <th scope="col">Quantity</th>
                <th scope="col">Status</th>
                <th scope="col">Line Total</th>
              </tr>
            </thead>
            <tbody>
              {page.orders.flatMap((order) => (order.eventProducts || []).map((product) => (
                <tr key={`${order.id}:${product.id}`}>
                  <th scope="row" className="fw-normal text-break">{order.id}</th>
                  <td><div>{order.buyerName || "—"}</div><small>{order.buyerEmail}</small></td>
                  <td><time dateTime={order.createdAt}>{new Date(order.createdAt).toLocaleDateString()}</time></td>
                  <td>{product.eventName || "—"}</td>
                  <td>{product.productName || "Unavailable"}</td>
                  <td>{String(product.eventDate ?? "").split(/[T ]/, 1)[0] || "—"}</td>
                  <td>{product.quantity}</td>
                  <td>{formatOrderStatus(order.status)}</td>
                  <td className="text-nowrap">{usd(product.totalCents)} {order.currency}</td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>}
      </div>
      <div className="d-flex gap-2 flex-wrap mt-3">
        {cursors.length > 0 && <button type="button" className="btn btn-outline-dark" onClick={() => setCursors(cursors.slice(0, -1))}>
          <ActionLabel action="previous">Newer orders</ActionLabel>
        </button>}
        {page?.next && <button type="button" className="btn btn-outline-dark" onClick={() => setCursors([...cursors, page.next])}>
          <ActionLabel action="next">Older orders</ActionLabel>
        </button>}
      </div>
    </div>
  );
};

export default Orders;
