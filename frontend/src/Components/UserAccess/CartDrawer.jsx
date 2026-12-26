import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import Popup, { PopupCloseButton } from "../Popup";
import { useCommerceContext } from "../../Utilities/CommerceApi";
import CartContents from "./CartContents";
import styles from "../../../css/ShoppingCart.module.css";

export default function CartDrawer() {
  const { drawerOpen, drawerOpener, closeDrawer, accountId } = useCommerceContext();
  const dialogRef = useRef(null);
  const location = useLocation();
  const route = useRef(location.key);
  useEffect(() => {
    if (route.current !== location.key) {
      route.current = location.key;
      closeDrawer();
    }
  }, [location.key, closeDrawer]);
  useEffect(() => {
    if (!drawerOpen) return;
    const dialog = dialogRef.current;
    const opener = drawerOpener.current;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement && opener.isConnected && !opener.matches(":disabled")) opener.focus({ preventScroll: true });
    };
  }, [drawerOpen, drawerOpener]);
  return <Popup ref={dialogRef} title="Shopping cart" role="dialog" aria-modal="true" tabIndex={-1}
    className={styles.drawer} actions={null}
    onCancel={(event) => { event.preventDefault(); closeDrawer(); }}
    headerActions={<PopupCloseButton label="Close cart" autoFocus onClick={closeDrawer} />}>
    {drawerOpen && <CartContents key={accountId} drawer onNavigate={closeDrawer} />}
  </Popup>;
}
