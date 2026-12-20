import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ShoppingCart, User } from "phosphor-react";
import Axios from "axios";
import { loginDisplayFromCookies } from "../../Utilities/LoginDisplay";
import { ServerLocation } from "../../Utilities/Locations";
import { usePopup } from "../../Utilities/usePopup";
import { useCommerceContext } from "../../Utilities/CommerceApi";
import styles from "../../../css/NavigationBar.module.css";

const NavigationBar = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { showAlert } = usePopup("Logout");
  const cart = useCommerceContext();
  const [identity, setIdentity] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => {
    setMenuOpen(false);
    let timer;
    const refresh = () => {
      clearTimeout(timer);
      let next = null;
      try { next = loginDisplayFromCookies(document.cookie); }
      catch { console.warn("Unable to read login details for navigation."); }
      setIdentity(next);
      if (next) timer = setTimeout(refresh, Math.min(next.expiresAt - Date.now(), 2147483647));
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => { clearTimeout(timer); window.removeEventListener("focus", refresh); };
  }, [location.key, cart.accountId]);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const { data } = await Axios.get(ServerLocation("/account/logout"), { withCredentials: true });
      if (data?.Status !== true) throw new Error(data?.Error || "Unable to log out. Please try again.");
      sessionStorage.removeItem("loginSession");
      cart.clearSession();
      setIdentity(null);
      navigate("/");
    } catch (error) {
      await showAlert(error.response?.data?.Error || error.message || "Unable to log out. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <nav
      className={`${styles.navigation} navbar navbar-expand-xxl fixed-top bg-dark`}
      data-bs-theme="dark"
      id="MainNavigation"
    >
      <div className={`${styles.layout} container-fluid`}>
        <a className={`${styles.brand} navbar-brand`} href="/">
          <img
            src="Images/Uttoron-Logo.png"
            alt=""
            width="151"
            height="42"
            className="d-inline-block align-text-top"
          ></img>
        </a>
        <button
          className={`${styles.toggle} navbar-toggler`}
          type="button"
          aria-controls="navbarResponsive"
          aria-expanded={menuOpen}
          aria-label="Toggle navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span className="navbar-toggler-icon"></span>
        </button>
        <div className={`${styles.menu} collapse navbar-collapse${menuOpen ? " show" : ""}`} id="navbarResponsive">
          <ul className="navbar-nav me-auto ms-10 mb-2 mb-lg-0">
            <li className="nav-item">
              <a className="nav-link fw-semibold text-orangered" href="#">
                Charter
              </a>
            </li>
            <li className="nav-item dropdown">
              <a
                className="nav-link dropdown-toggle fw-semibold text-orangered"
                href="#"
                role="button"
                data-bs-toggle="dropdown"
                aria-expanded="false"
              >
                Membership
              </a>
              <ul className="dropdown-menu bg-dark">
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Membership Benefits
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Become A Member
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Membership Agreement
                  </a>
                </li>
                <li>
                  <hr
                    className="dropdown-divider"
                    style={{ "background-color": "white" }}
                  />
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Membership FAQ
                  </a>
                </li>
              </ul>
            </li>
            <li className="nav-item dropdown">
              <a
                className="nav-link dropdown-toggle fw-semibold text-orangered"
                href="#"
                role="button"
                data-bs-toggle="dropdown"
                aria-expanded="false"
              >
                Events
              </a>
              <ul className="dropdown-menu bg-dark">
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Event Calendar
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Summer Picnic
                  </a>
                </li>
                <li>
                  <hr
                    className="dropdown-divider"
                    style={{ "background-color": "white" }}
                  />
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Event FAQ
                  </a>
                </li>
              </ul>
            </li>
            <li className="nav-item dropdown">
              <a
                className="nav-link dropdown-toggle fw-semibold text-orangered"
                href="#"
                role="button"
                data-bs-toggle="dropdown"
                aria-expanded="false"
              >
                Youth of Uttoron (YOU)
              </a>
              <ul className="dropdown-menu bg-dark">
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Event Calendar
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Bangla School
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Submit Program Ideas
                  </a>
                </li>
                <li>
                  <hr
                    className="dropdown-divider"
                    style={{ "background-color": "white" }}
                  />
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    YOU FAQ
                  </a>
                </li>
              </ul>
            </li>
            <li className="nav-item dropdown">
              <a
                className="nav-link dropdown-toggle fw-semibold text-orangered"
                href="#"
                role="button"
                data-bs-toggle="dropdown"
                aria-expanded="false"
              >
                Resources
              </a>
              <ul className="dropdown-menu bg-dark">
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    New To Seattle
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Publications
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Cultural Program Policy
                  </a>
                </li>
                <li>
                  <hr
                    className="dropdown-divider"
                    style={{ "background-color": "white" }}
                  />
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Communication FAQ
                  </a>
                </li>
              </ul>
            </li>
            <li className="nav-item dropdown">
              <a
                className="nav-link dropdown-toggle fw-semibold text-orangered"
                href="#"
                role="button"
                data-bs-toggle="dropdown"
                aria-expanded="false"
              >
                Fund Raising
              </a>
              <ul className="dropdown-menu bg-dark">
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Sponsor Events
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Donate to Uttoron
                  </a>
                </li>
              </ul>
            </li>
            <li className="nav-item dropdown">
              <a
                className="nav-link dropdown-toggle fw-semibold text-orangered"
                href="#"
                role="button"
                data-bs-toggle="dropdown"
                aria-expanded="false"
              >
                About Us
              </a>
              <ul className="dropdown-menu bg-dark">
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Contact Us
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Organization
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Constitution
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    By-Laws
                  </a>
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Amendments
                  </a>
                </li>
                <li>
                  <hr
                    className="dropdown-divider"
                    style={{ "background-color": "white" }}
                  />
                </li>
                <li>
                  <a className="dropdown-item text-orangered" href="#">
                    Past Executive Committees
                  </a>
                </li>
              </ul>
            </li>
          </ul>
        </div>
        {(identity || cart.status !== "guest") && <ul className={styles.actions}>
          {cart.status !== "guest" && <li>
            <button type="button" aria-label={cart.status === "error" ? "Shopping cart unavailable" : cart.status === "loading"
              ? "Shopping cart, loading" : `Shopping cart, ${cart.cartCount} ${cart.cartCount === 1 ? "item" : "items"}`}
              className={styles.cart} onClick={cart.openDrawer} aria-haspopup="dialog" aria-expanded={cart.drawerOpen}>
              <ShoppingCart size={32} className="text-white" aria-hidden="true" />
              {(cart.status === "error" || (cart.status === "ready" && cart.cartCount > 0)) &&
                <span className={styles.badge} aria-hidden="true">{cart.status === "error" ? "!" : cart.cartCount}</span>}
            </button>
          </li>}
          {identity && <li className={styles.identity} aria-label={`Signed in as ${identity.firstName}`}>
            {cart.sessionEmail ? <Link to={`/accountDashboard/${encodeURIComponent(cart.sessionEmail)}/viewOrders`}
              className="text-white" aria-label="My orders" title="My orders"><User size={24} aria-hidden="true" /></Link>
              : <User size={24} aria-hidden="true" />}
            <span className={styles.name} title={identity.firstName}>{identity.firstName}</span>
            <button type="button" className={`${styles.logout} btn btn-danger`} aria-label="Logout" title="Logout"
              onClick={handleLogout} disabled={loggingOut} aria-busy={loggingOut}>
              <i className="bi-power" aria-hidden="true" />
            </button>
          </li>}
        </ul>}
      </div>
    </nav>
  );
};

export default NavigationBar;
