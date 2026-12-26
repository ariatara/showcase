import { useState } from "react";
import PropTypes from "prop-types";
import ActionLabel from "../ActionLabel";
import { PopupCloseButton } from "../Popup";
import { googleRequest } from "../../Utilities/GoogleLogin";
import loginStyle from "../../../css/Login.module.css";

export default function GoogleSignup({ profile, onLogin, onCancel }) {
  const [first, setFirst] = useState(profile.first_name);
  const [last, setLast] = useState(profile.last_name);
  const [agreement, setAgreement] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    if (busy || !agreement || !first.trim() || !last.trim()) return;
    setBusy(true);
    try {
      const data = await googleRequest("/user/google/sign-up", {
        intent: profile.intent, first_name: first.trim(), last_name: last.trim(), agreement,
      });
      onLogin(data);
    } catch (failure) {
      setError(failure.response?.data?.Error || "Could not create your account. Cancel and try again.");
      setBusy(false);
    }
  }
  return <form onSubmit={submit} data-no-drag>
    <h3 className="text-center px-3">Add Account</h3>
    {error && <p role="alert" className="text-warning">{error}</p>}
    <label className="d-block mb-3">First Name
      <input className="form-control" value={first} maxLength={128} required onChange={e => setFirst(e.target.value)} />
    </label>
    <label className="d-block mb-3">Last Name
      <input className="form-control" value={last} maxLength={128} required onChange={e => setLast(e.target.value)} />
    </label>
    <label className="d-block mb-3">Email
      <input type="email" className="form-control" value={profile.account_email} readOnly />
    </label>
    <label className="d-block mb-3">
      <input type="checkbox" className="me-1" required checked={agreement} onChange={e => setAgreement(e.target.checked)} />
      I have read the Uttoron Account Agreement
    </label>
    <div className="text-center">
      <button className={loginStyle.loginButton} disabled={busy || !agreement || !first.trim() || !last.trim()}>
        <ActionLabel action="register">Create Account</ActionLabel>
      </button>
    </div>
    <PopupCloseButton label="Cancel" className={loginStyle.cancelButton} disabled={busy} onClick={onCancel} />
  </form>;
}

GoogleSignup.propTypes = {
  profile: PropTypes.shape({ intent: PropTypes.string.isRequired, account_email: PropTypes.string.isRequired,
    first_name: PropTypes.string, last_name: PropTypes.string }).isRequired,
  onLogin: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
};
