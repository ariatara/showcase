import ActionLabel from "../ActionLabel";
import { Link, useLocation } from "react-router-dom";
import PropTypes from "prop-types";
import { useCommerceContext } from "../../Utilities/CommerceApi";

export default function AccountCommerceRoutes({ children }) {
  const context = useCommerceContext();
  const location = useLocation();
  if (context.status === "guest") return <p>To use your shopping cart, <Link
    to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>sign in</Link>.</p>;
  if (context.status === "loading") return <p role="status">Loading shopping cart...</p>;
  if (context.status === "error") return <div role="alert">{context.error.message} <button type="button" onClick={context.refresh}>
    <ActionLabel action="refresh">Reload cart</ActionLabel></button></div>;
  return children;
}
AccountCommerceRoutes.propTypes = { children: PropTypes.node.isRequired };
