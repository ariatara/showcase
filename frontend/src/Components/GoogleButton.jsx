import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { googleRequest, loadGoogle } from "../Utilities/GoogleLogin";
import loginStyle from "../../css/Login.module.css";

export default function GoogleButton({ challenge, csrf, onSuccess, onRetry }) {
  const target = useRef(null);
  const success = useRef(onSuccess);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { success.current = onSuccess; }, [onSuccess]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const container = target.current;
    let submitted = false;
    function failed(failure) {
      if (signal.aborted) return;
      setBusy(false);
      setError(failure.response?.data?.Error || "Google sign-in is unavailable. Please try again.");
    }
    async function receive({ credential }) {
      if (signal.aborted || submitted || !credential) return;
      submitted = true;
      setBusy(true);
      try {
        const path = challenge ? "/account/google/link" : "/user/google/sign-in";
        const data = await googleRequest(path, { credential }, csrf, signal);
        if (!signal.aborted) success.current(data);
      } catch (failure) { failed(failure); }
    }
    async function render() {
      const google = await loadGoogle();
      if (signal.aborted) return;
      const { clientId, nonce } = challenge || await googleRequest("/user/google/challenge", {}, undefined, signal);
      if (signal.aborted) return;
      if (!clientId || !nonce) throw new Error("Missing Google configuration.");
      google.initialize({ client_id: clientId, nonce, callback: receive, ux_mode: "popup", auto_select: false });
      google.renderButton(container, {
        text: "signin_with", type: "standard", theme: challenge ? "outline" : "filled_black", size: "large",
        shape: challenge ? "rectangular" : "pill",
        // GIS suppresses remembered account names only with an explicit width below 200px at this size.
        width: challenge ? undefined : "198",
      });
    }
    render().catch(failed);
    return () => {
      controller.abort();
      container.replaceChildren();
    };
  }, [challenge, csrf, attempt]);

  return <div className="my-3 text-center" data-no-drag>
    <div ref={target} className={busy || error ? "d-none" : challenge
      ? "d-flex justify-content-center" : `${loginStyle.loginButton} ${loginStyle.googleButton}`} />
    {busy && <span role="status">Confirming Google account...</span>}
    {error && <div role="alert" className="text-warning">
      {error} <button type="button" className="btn btn-sm btn-outline-light" onClick={() => {
        setError("");
        if (onRetry) onRetry();
        else setAttempt(value => value + 1);
      }}>Retry Google</button>
    </div>}
  </div>;
}

GoogleButton.propTypes = {
  challenge: PropTypes.shape({ clientId: PropTypes.string.isRequired, nonce: PropTypes.string.isRequired }),
  csrf: PropTypes.string,
  onSuccess: PropTypes.func.isRequired,
  onRetry: PropTypes.func,
};
