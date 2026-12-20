import { useEffect, useRef, useState } from "react";
import { commerceRequest, usd } from "../../Utilities/CommerceApi";
import { usePopup } from "../../Utilities/usePopup";

const EventOrderReport = () => {
  const { showAlert } = usePopup("Event Order Report");
  const [summary, setSummary] = useState([]);
  const [events, setEvents] = useState([]);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [selectedEventIds, setSelectedEventIds] = useState([]);
  const [eventFilterOpen, setEventFilterOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const eventFilterRef = useRef(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const loadReport = async () => {
      setLoading(true);
      setError("");
      try {
        const [productTypes, orderData] = await Promise.all([
          commerceRequest("/auth/productTypes", { signal: controller.signal }),
          (async () => {
            const orders = [];
            let cursor;
            let eventOptions;
            const cursors = new Set();
            do {
              const query = new URLSearchParams({ limit: "50" });
              if (cursor) query.set("cursor", cursor);
              if (selectedEventIds.length) query.set("eventIds", selectedEventIds.join(","));
              const page = await commerceRequest(`/auth/commerce/orders?${query}`, { signal: controller.signal });
              if (!Array.isArray(page?.orders) || !Array.isArray(page.events)) {
                throw new Error("Unable to load event orders.");
              }
              if (page.next !== null && typeof page.next !== "string") {
                throw new Error("Event order pagination returned an invalid cursor.");
              }
              eventOptions = page.events;
              orders.push(...page.orders);
              if (page.next && cursors.has(page.next)) {
                throw new Error("Event order pagination returned a repeated cursor.");
              }
              if (page.next) cursors.add(page.next);
              cursor = page.next || undefined;
            } while (cursor);
            return { orders, events: eventOptions };
          })(),
        ]);
        if (!Array.isArray(productTypes)) {
          throw new Error("Unable to load product types.");
        }

        const typeNames = new Set(productTypes.map(({ type }) => {
          if (typeof type !== "string" || !type.trim()) {
            throw new Error("Event order report contains an invalid product type.");
          }
          return type.trim();
        }));
        const totals = new Map();
        let totalUnits = 0;
        let totalRevenueCents = 0;
        for (const order of orderData.orders) {
          if (!["paid", "completed"].includes(order.status)) continue;
          if (!Array.isArray(order.eventProducts)) {
            throw new Error("Event order report contains invalid product data.");
          }
          for (const product of order.eventProducts) {
            const units = Number(product.quantity);
            const revenueCents = Number(product.totalCents);
            if (!Number.isSafeInteger(units) || units < 1 ||
                !Number.isSafeInteger(revenueCents) || revenueCents < 0) {
              throw new Error("Event order report contains invalid purchase amounts.");
            }
            const type = typeof product.productType === "string" && product.productType.trim()
              ? product.productType.trim() : "Uncategorized";
            typeNames.add(type);
            const current = totals.get(type) || { units: 0, revenueCents: 0 };
            const typeUnits = current.units + units;
            const typeRevenueCents = current.revenueCents + revenueCents;
            totalUnits += units;
            totalRevenueCents += revenueCents;
            if (![typeUnits, typeRevenueCents, totalUnits, totalRevenueCents].every(Number.isSafeInteger)) {
              throw new Error("Event order report totals exceed the supported amount.");
            }
            totals.set(type, { units: typeUnits, revenueCents: typeRevenueCents });
          }
        }

        const reportSummary = [
          { type: "Total", units: totalUnits, revenueCents: totalRevenueCents },
          ...[...typeNames].sort((first, second) => first.localeCompare(second)).map((type) => ({
            type,
            units: totals.get(type)?.units || 0,
            revenueCents: totals.get(type)?.revenueCents || 0,
          })),
        ];
        if (active) {
          setEvents(orderData.events);
          setEventsLoaded(true);
          setSummary(reportSummary);
        }
      } catch (failure) {
        if (!active) return;
        const message = failure.response?.data?.Error || failure.message ||
          "Unable to load event order report. Please try again.";
        setError(message);
        await showAlert(message);
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadReport();
    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedEventIds, showAlert]);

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
    selectedEventIds.map((id) => events.find((event) => String(event.id) === id)?.name || id).join(", ");

  return (
    <div className="mt-3 text-white">
      <div className="d-flex justify-content-center">
        <h3>Event Order Report</h3>
      </div>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading event order report...</p>}
      {!error && eventsLoaded && (
        <div className="px-3 pt-3 d-flex gap-4 mt-3 text-white">
          <div className="card bg-dark border-secondary p-2 mb-0" ref={eventFilterRef} style={{ width: "20%" }}>
            <label htmlFor="event-order-report-filter-toggle" className="form-label text-white mb-1">Select Event</label>
            <div className="position-relative">
              <button id="event-order-report-filter-toggle" type="button" className="btn btn-outline-dark text-white"
                aria-label={eventFilterLabel} aria-haspopup="true" aria-expanded={eventFilterOpen}
                aria-controls="event-order-report-filter-menu" onClick={() => setEventFilterOpen((open) => !open)}>
                {eventFilterLabel}
                <i className="bi bi-chevron-down ms-2" aria-hidden="true" />
              </button>
              {eventFilterOpen && <div id="event-order-report-filter-menu"
                className="position-absolute start-0 top-100 bg-body text-light border rounded shadow p-2"
                role="group" aria-label="Event report filters"
                style={{ maxHeight: "20rem", minWidth: "14rem", overflowY: "auto", zIndex: 5 }}>
                <label className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
                  <input type="checkbox" className="form-check-input m-0" checked={selectedEventIds.length === 0}
                    onChange={() => setSelectedEventIds([])} />
                  <span>All events</span>
                </label>
                {events.map((event) => {
                  const id = String(event.id);
                  return <label key={id} className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
                    <input type="checkbox" className="form-check-input m-0" checked={selectedEventIds.includes(id)}
                      onChange={() => setSelectedEventIds((current) => current.includes(id)
                        ? current.filter((selected) => selected !== id) : [...current, id])} />
                    <span>{event.name}</span>
                  </label>;
                })}
              </div>}
            </div>
          </div>
        </div>
      )}
      {!loading && !error && summary.length > 0 && (
        <>
          {Array.from({ length: Math.ceil(summary.length / 3) }, (_, rowIndex) => (
            <div key={rowIndex}
              className={`p-3 d-flex gap-4 ${rowIndex === 0 ? "mt-1" : "mt-3"} text-white`}>
              {summary.slice(rowIndex * 3, rowIndex * 3 + 3).map(({ type, units, revenueCents }) => (
                <div key={type} className="px-3 pt-2 pb-3 border shadow-sm w-25">
                  <div className="text-center pb-1">
                    <h4>{type}</h4>
                  </div>
                  <hr />
                  <div className="d-flex justify-content-between">
                    <h5>Units:</h5>
                    <h5>{units} ({usd(revenueCents)})</h5>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </div>
  );
};

export default EventOrderReport;
