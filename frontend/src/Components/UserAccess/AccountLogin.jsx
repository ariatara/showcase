import ActionLabel from "../ActionLabel";
import { useRef, useState } from "react";
import Axios from "axios";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { localReturn } from "../../Utilities/CommerceApi";
import { useDraggablePanel } from "../../Utilities/useDraggablePanel";
import { Eye, EyeSlash } from "phosphor-react";
import { ROLES } from "../../Configurations/Roles";
import loginStyle from "../../../css/Login.module.css";
import Popup from "../Popup";
import GoogleButton from "../GoogleButton";
import GoogleSignup from "./GoogleSignup";
import { useGoogleEnabled } from "../../Utilities/GoogleLogin";
import { ServerLocation } from "../../Utilities/Locations";

const AccountLogin = () => {
  const [accountDetails, setAccountDetails] = useState({
    account_email: "",
    account_password: "",
  });

  const [error, setError] = useState();
  const googleEnabled = useGoogleEnabled();
  const [signup, setSignup] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [hasAcceptedAgreement, setHasAcceptedAgreement] = useState(false);
  const { isDragging, dragProps } = useDraggablePanel();
  const loginNotificationRef = useRef(null);
  const NavigateTo = useNavigate();
  const returnTo = localReturn(new URLSearchParams(useLocation().search).get("returnTo"));
  Axios.defaults.withCredentials = true;

  const finishLogin = (data) => {
    if (!data.login_status) {
      setError(data.Error || "Unable to sign in. Please try again.");
      return;
    }
    const email = encodeURIComponent(data.account_email || accountDetails.account_email);
    const roles = data.account_roles;
    sessionStorage.setItem("loginSession", JSON.stringify({ roles, expiry: data.login_expiry }));
    if (roles.includes(ROLES.ADMINISTRATOR)) NavigateTo(returnTo || "/adminDashboard");
    else if (roles.includes(ROLES.MEMBER) || roles.includes(ROLES.NONMEMBER)) NavigateTo(returnTo || `/accountDashboard/${email}`);
    else NavigateTo(returnTo || `/accountDashboard/${email}/viewOrders`);
  };

  const handleLogin = (event) => {
    event.preventDefault();
    setError(undefined);
    Axios.post(ServerLocation("/user"), accountDetails)
      .then(({ data }) => finishLogin(data))
      .catch((error) => {
        if (error.response?.status === 401 || error.response?.status === 403) {
          loginNotificationRef.current?.showModal();
        } else {
          setError("Unable to sign in. Please try again.");
        }
      });
  };

  return (
    <div
      className={`${loginStyle.loginPage} d-flex justify-content-center align-items-center vh-100`}
    >
      <div
        {...dragProps}
        className={`${loginStyle.loginForm} ${loginStyle.accountLoginForm} ${loginStyle.draggableForm} ${isDragging ? loginStyle.dragging : ""} p-5 rounded-5 border text-orangered`}
      >
        <div className={`${loginStyle.loginError} text-warning`}>
          {error && <span data-no-drag>{error}</span>}
        </div>
        {signup && <GoogleSignup profile={signup} onLogin={finishLogin} onCancel={() => setSignup(null)} />}
        {!signup && <>
        <h3 className="text-center">
          <span data-no-drag>Account Login</span>
        </h3>
        <form onSubmit={handleLogin}>
          <div className="emailForm my-3">
            <input
              className="form-control rounded-0"
              type="email"
              name="email"
              required
              autoComplete="off"
              placeholder="Enter Email"
              onChange={(e) =>
                setAccountDetails({
                  ...accountDetails,
                  account_email: e.target.value,
                })
              }
            />
          </div>
          <div className="passwordForm my-3">
            <div className="position-relative">
              <input
                className="form-control rounded-0 pe-5"
                type={showPassword ? "text" : "password"}
                name="password"
                required
                placeholder="Enter Password"
                onChange={(e) =>
                  setAccountDetails({
                    ...accountDetails,
                    account_password: e.target.value,
                  })
                }
              />
              <button
                type="button"
                className={loginStyle.passwordToggle}
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? (
                  <EyeSlash size={20} aria-hidden="true" />
                ) : (
                  <Eye size={20} aria-hidden="true" />
                )}
              </button>
            </div>
            <Link to={"/resetPassword"} className={`${loginStyle.loginLink}`}>
              Forgot Password?
            </Link>
          </div>
          <div className={`${loginStyle.loginLink} text-center`}>
            <div className="agreementBox">
              <input
                className="agreementCheck me-1"
                type="checkbox"
                name="tick"
                id="tick"
                checked={hasAcceptedAgreement}
                onChange={(e) => setHasAcceptedAgreement(e.target.checked)}
                required
              />
              <label htmlFor="tick">
                I have read the Uttoron Account Agreement
              </label>
            </div>
            <div>
              <button
                type="submit"
                className={`${loginStyle.loginButton} my-2`}
                disabled={
                  !accountDetails.account_email ||
                  !accountDetails.account_password ||
                  !hasAcceptedAgreement
                }
              >
                <ActionLabel action="login">Sign In</ActionLabel>
              </button>
            </div>
            <Link
              to={"/createAccount"}
              className={`${loginStyle.loginButton} mt-5`}
            >
              No account? Sign up here.
            </Link>
          </div>
        </form>
        {googleEnabled && <GoogleButton onSuccess={(data) => {
          if (data.intent) {
            setAccountDetails({ account_email: "", account_password: "" });
            setShowPassword(false);
            setHasAcceptedAgreement(false);
            setError(undefined);
            setSignup(data);
          } else finishLogin(data);
        }} />}
        </>}
      </div>
      <Popup ref={loginNotificationRef} title="Sign In" message="Wrong username or password" />
    </div>
  );
};

export default AccountLogin;
