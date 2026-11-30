import AccountCommerceRoutes from "../RouteManagement/AccountCommerceRoutes";
import CartContents from "./CartContents";
import styles from "../../../css/Commerce.module.css";

export default function ShoppingArea() {
  return <main className={styles.page}>
    <h1>Your shopping cart</h1>
    <AccountCommerceRoutes><CartContents /></AccountCommerceRoutes>
  </main>;
}
