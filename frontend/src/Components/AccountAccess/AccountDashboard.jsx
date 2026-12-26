import { useEffect, useState } from "react";
import { useParams, useMatch, Link, Outlet } from "react-router-dom";
import Axios from "axios";
import styles from "../../../css/AccountDashboard.module.css";
import { useGoogleEnabled } from "../../Utilities/GoogleLogin";
import { ServerLocation } from "../../Utilities/Locations";

const AccountDashboard = () => {
  Axios.defaults.withCredentials = true;

  const { account_email } = useParams();
  const googleEnabled = useGoogleEnabled();
  const [account, setAccount] = useState(null);
  const dashboard = useMatch("/accountDashboard/:account_email");
  const settings = useMatch("/accountDashboard/:account_email/settings");
  const registering = useMatch("/accountDashboard/:account_email/registerMember");
  const orders = useMatch("/accountDashboard/:account_email/viewOrders");
  const shoppingArea = useMatch("/accountDashboard/:account_email/shoppingArea");
  const checkout = useMatch("/accountDashboard/:account_email/shoppingCheckout");
  const fitViewport = Boolean(dashboard || settings || registering || orders || shoppingArea || checkout);

  useEffect(() => {
    Axios.get(ServerLocation("/account/accountDetails/" + encodeURIComponent(account_email)))
      .then((result) => setAccount(result.data.Result[0]))
      .catch((error) => console.log(error));
  }, [account_email]);

  return (
    <div className={`container-fluid ${fitViewport ? styles.viewport : "pt-6"}`}>
      <div className={`row flex-nowrap${fitViewport ? ` ${styles.body}` : ""}`}>
        <div className="col-auto col-md-3 col-xl-2 px-sm-2 px-0 bg-dark">
          <div className={`d-flex flex-column align-items-center align-items-sm-start px-3 pt-2 text-white ${fitViewport ? styles.sidebar : "min-vh-100"}`}>
            <Link
              to="/accountDashboard"
              className="d-flex align-items-center pb-3 mb-md-1 mt-md-3 me-md-auto text-white text-decoration-none"
            >
              <span className="fs-5 fw-bolder d-none d-sm-inline">
                Account Menu
              </span>
            </Link>
            <ul
              className="nav nav-pills flex-column mb-sm-auto mb-0 align-items-center align-items-sm-start"
              id="menu"
            >
              <li className="w-100">
                <Link
                  to={"/accountDashboard/" + account_email}
                  className="nav-link text-white px-0 align-middle"
                >
                  <i className="fs-4 bi-boxes ms-2"></i>
                  <span className="ms-2 d-none d-sm-inline">
                    Account Dashboard
                  </span>
                </Link>
              </li>
              <li className="w-100">
                <Link
                  to={"/accountDashboard/" + account_email + "/registerMember"}
                  className="nav-link px-0 align-middle text-white"
                >
                  <i className="fs-4 bi-person-plus-fill ms-2"></i>
                  <span className="ms-2 d-none d-sm-inline">
                    Register Member
                  </span>
                </Link>
              </li>
              <li className="w-100">
                <Link
                  to={`/accountDashboard/${encodeURIComponent(account_email)}/viewOrders`}
                  aria-label="View Orders"
                  className="nav-link px-0 align-middle text-white"
                >
                  <i className="fs-4 bi-bag-fill ms-2"></i>
                  <span className="ms-2 d-none d-sm-inline">View Orders</span>
                </Link>
              </li>
              {googleEnabled && <li className="w-100">
                <Link to={`/accountDashboard/${encodeURIComponent(account_email)}/settings`}
                  aria-label="Account Settings" className="nav-link px-0 align-middle text-white">
                  <i className="fs-4 bi-gear ms-2" aria-hidden="true" />
                  <span className="ms-2 d-none d-sm-inline">Account Settings</span>
                </Link>
              </li>}
            </ul>
          </div>
        </div>
        <div className={`col p-0 m-0${fitViewport ? ` ${styles.content}` : ""}`}>
          {account && (
            <div className={`${styles.accountHeader} p-2 d-flex justify-content-center shadow`}>
              <h3 className={styles.accountHolder}>
                {account.first_name} {account.last_name} ({account.account_email})
              </h3>
            </div>
          )}
          {dashboard ? (
            <div className={styles.background}>
              <Outlet></Outlet>
            </div>
          ) : <Outlet></Outlet>}
        </div>
      </div>
    </div>
  );
};

export default AccountDashboard;
