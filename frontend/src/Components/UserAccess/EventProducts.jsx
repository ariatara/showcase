import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import ActionLabel from "../ActionLabel";
import EventProductTabs from "../AdminAccess/EventProductTabs";
import { commerceRequest, usd } from "../../Utilities/CommerceApi";
import { eventDate } from "../../Utilities/EventViewFormatting";
import { eventImageUrl } from "../../Utilities/EventImages";
import styles from "../../../css/EventProducts.module.css";

function useCatalog(path, refreshOnFocus = false) {
  const [state, setState] = useState({}), [refresh, setRefresh] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestRef = useRef();
  useEffect(() => {
    const controller = new AbortController();
    requestRef.current = controller;
    setState({}); setLoadingMore(false);
    commerceRequest(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ data }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ error }); });
    return () => controller.abort();
  }, [path, refresh]);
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

function ProductPicture({ filename, name }) {
  const [failed, setFailed] = useState(false);
  return <div className={styles.picture}>
    {filename && !failed
      ? <img src={eventImageUrl(filename)} alt={name} loading="lazy" decoding="async" onError={() => setFailed(true)} />
      : <span>{filename ? "Image unavailable" : "No image"}</span>}
  </div>;
}
ProductPicture.propTypes = { filename: PropTypes.string, name: PropTypes.string.isRequired };

function Product({ product }) {
  const [count, setCount] = useState(1);
  return <article className={styles.product} aria-label={product.name}>
    <ProductPicture key={product.image_name || ""} filename={product.image_name} name={product.name} />
    <div><span className={styles.label}>Product Name</span><h3>{product.name}</h3></div>
    <div><span className={styles.label}>Price</span><p>{usd(product.unit_cents)}</p></div>
    <div><span className={styles.label}>Date</span><p>{eventDate(product.event_date)}</p></div>
    <label><span className={styles.label}>Count</span><input type="number" min="1" max="99" step="1"
      aria-label={`Count for ${product.name}`} value={count} onChange={(event) => setCount(event.target.value)} /></label>
  </article>;
}
Product.propTypes = { product: PropTypes.object.isRequired };

function CatalogError({ catalog }) {
  return <p role="alert">{catalog.error.message} <button type="button" className={styles.action} onClick={catalog.retry}>
    <ActionLabel action="refresh">Retry</ActionLabel></button></p>;
}
CatalogError.propTypes = { catalog: PropTypes.object.isRequired };

function Catalog({ catalog, audience }) {
  return <>
    {catalog.error && <CatalogError catalog={catalog} />}
    {!catalog.data && !catalog.error && <p role="status">Loading {audience} products...</p>}
    {catalog.data && (catalog.data.products.length ? catalog.data.products.map((product) => <Product key={product.id} product={product} />)
      : <p>No {audience} products are available for this event.</p>)}
    {catalog.data?.next && <button type="button" className={styles.action} onClick={catalog.more} disabled={catalog.loadingMore}>
      <ActionLabel action="next">More products</ActionLabel></button>}
  </>;
}
Catalog.propTypes = { catalog: PropTypes.object.isRequired, audience: PropTypes.string.isRequired };

export default function EventProducts({ eventURL }) {
  const member = useCatalog(`/account/commerce/events/${encodeURIComponent(eventURL)}/products`, true);
  const nonMember = useCatalog(`/user/events/${encodeURIComponent(eventURL)}/non-member-products`);
  return <section className={styles.section} aria-label="Event Products"><h2>Event Products</h2>
    {!member.data && member.error && ![401, 403].includes(member.error.status) && <CatalogError catalog={member} />}
    <EventProductTabs showMemberProducts={Boolean(member.data)} nonMemberProducts={<Catalog catalog={nonMember} audience="non-member" />}>
      <Catalog catalog={member} audience="member" />
    </EventProductTabs>
  </section>;
}
EventProducts.propTypes = { eventURL: PropTypes.string.isRequired };
