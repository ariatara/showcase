import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ShoppingCart, User } from "phosphor-react";
import Axios from "axios";
import { loginDisplayFromCookies } from "../../Utilities/LoginDisplay";
import { ServerLocation } from "../../Utilities/Locations";
import { usePopup } from "../../Utilities/usePopup";
import { MAIN_MENU_SAVED } from "../../Utilities/MainMenu";
import { useCommerceContext } from "../../Utilities/CommerceApi";
import styles from "../../../css/NavigationBar.module.css";

const NavigationBar = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { showAlert } = usePopup("Logout");
  const cart = useCommerceContext();
  const [identity, setIdentity] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openSubmenu, setOpenSubmenu] = useState(null);
  const [mainMenu, setMainMenu] = useState(null);
  const [menuError, setMenuError] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  useEffect(() => {
    setMenuOpen(false);
    setOpenSubmenu(null);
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

  useEffect(() => {
    let activeRequest;
    const loadMenu = () => {
      activeRequest?.abort();
      const controller = new AbortController();
      activeRequest = controller;
      Axios.get(ServerLocation("/user/mainMenu"), { signal: controller.signal, withCredentials: true })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (!data?.Status || !Array.isArray(data.Result) ||
            data.Result.some((item) => typeof item.title !== "string" ||
              (item.pageUrl != null && typeof item.pageUrl !== "string") ||
              !Array.isArray(item.children) ||
              item.children.some((child) => typeof child.label !== "string" ||
                (child.pageUrl !== null && typeof child.pageUrl !== "string")))) {
          throw new Error(data?.Error || "Main menu data is invalid.");
        }
        setMainMenu(data.Result);
        setMenuError(false);
        setOpenSubmenu(null);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        console.error("Main menu load failed:", failure.response?.status || failure.message);
        setMainMenu(null);
        setMenuError(true);
      });
    };
    loadMenu();
    window.addEventListener(MAIN_MENU_SAVED, loadMenu);
    return () => {
      activeRequest?.abort();
      window.removeEventListener(MAIN_MENU_SAVED, loadMenu);
    };
  }, []);

  const closeMenu = () => { setMenuOpen(false); setOpenSubmenu(null); };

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
        <a className={`${styles.brand} navbar-brand`} href="/" aria-label="Uttoron home">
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
            {mainMenu?.map((item, index) => (
              <li className={`nav-item${item.children.length ? " dropdown" : ""}`} key={`${item.title}-${index}`}>
                <div className="d-flex align-items-center">
                  {item.pageUrl && (
                    <Link className="nav-link fw-semibold text-orangered"
                      to={`/pages/${encodeURIComponent(item.pageUrl)}`} onClick={closeMenu}>{item.title}</Link>
                  )}
                  {item.children.length ? (
                    <button
                      type="button"
                      className={`nav-link dropdown-toggle fw-semibold text-orangered${item.pageUrl ? " ps-1" : ""}`}
                      aria-label={item.pageUrl ? `${item.title} submenu` : undefined}
                      aria-expanded={openSubmenu === index}
                      onClick={() => setOpenSubmenu((current) => current === index ? null : index)}
                    >
                      {!item.pageUrl && item.title}
                    </button>
                  ) : !item.pageUrl && (
                    <a className="nav-link fw-semibold text-orangered" href="#">{item.title}</a>
                  )}
                </div>
                {item.children.length > 0 && (
                    <ul className={`dropdown-menu bg-dark${openSubmenu === index ? " show" : ""}`}>
                      {item.children.map((child, childIndex) => (
                        <li key={`${child.label}-${childIndex}`}>
                          {child.pageUrl
                            ? <Link className="dropdown-item text-orangered"
                              to={`/pages/${encodeURIComponent(child.pageUrl)}`}
                              onClick={closeMenu}>{child.label}</Link>
                            : <span className="dropdown-item text-orangered" aria-disabled="true">{child.label}</span>}
                        </li>
                      ))}
                    </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
        {menuError && <span className="visually-hidden" role="status" aria-live="polite">
          Main menu is temporarily unavailable.
        </span>}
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
