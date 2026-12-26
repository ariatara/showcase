import { useEffect, useState } from "react";
import { googleRequest } from "../../Utilities/GoogleLogin";
import GoogleButton from "../GoogleButton";

export default function AccountSettings() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [challenge, setChallenge] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    googleRequest("/account/google", undefined, undefined, controller.signal)
      .then(setStatus)
      .catch(failure => {
        if (!controller.signal.aborted) setError(failure.response?.data?.Error || "Could not load Google settings.");
      });
    return () => controller.abort();
  }, []);

  async function confirm(event) {
    event.preventDefault();
    if (!status || busy) return;
    const input = event.currentTarget.elements.currentPassword;
    const account_password = input.value;
    input.value = "";
    setBusy(true);
    setError("");
    try {
      setChallenge(await googleRequest("/account/google/challenge", { account_password }, status.csrf));
    } catch (failure) {
      setError(failure.response?.data?.Error || "Unable to confirm your password. Please retry.");
    } finally { setBusy(false); }
  }

  return <main className="container py-4 text-white">
    <h2>Account Settings</h2>
    {error && <p className="text-warning" role="alert">{error}</p>}
    {status && <section className="card bg-dark text-white border-secondary p-3">
      <h3>Google sign-in</h3>
      <p className="text-break">{status.email}</p>
      {status.linked ? <p role="status">Google is linked.</p> : challenge ? <>
        <p>Choose the Google account with the email above to link it.</p>
        <GoogleButton challenge={challenge} csrf={status.csrf} onRetry={() => setChallenge(null)}
          onSuccess={() => setStatus({ ...status, linked: true })} />
        <button className="btn btn-outline-light align-self-start" onClick={() => setChallenge(null)}>Cancel</button>
      </> : <form onSubmit={confirm}>
        <p>Confirm your site password to link your Google account.</p>
        <label className="d-block mb-3">Current password
          <input type="password" name="currentPassword" autoComplete="current-password"
            className="form-control" disabled={busy} required />
        </label>
        <button className="btn btn-primary" disabled={busy}>Confirm password</button>
      </form>}
    </section>}
  </main>;
}
