import ActionLabel from "../ActionLabel";
import { useState, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import Axios from "axios";
import { commerceRequest, useCommerceContext } from "../../Utilities/CommerceApi";
import loginStyle from "../../../css/Login.module.css";

const MemberRegistrationForm = ({ accountEmail, memberId, initialAccount, submitLabel, centeredActions = false, variant = "default", onSuccess, onCancel, onBusyChange, onError }) => {
  const editing = memberId !== undefined;
  const commerce = useCommerceContext();
  const accountStyle = variant === "account";
  const active = useRef(true);
  const submitting = useRef(false);
  const form = useRef(null);
  const firstNameInput = useRef(null);
  const [nativeValid, setNativeValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editable, setEditable] = useState(!editing);
  const [error, setError] = useState("");
  const reportError = onError ?? setError;
  const [reload, setReload] = useState(0);
  const [member, setMember] = useState({
    first_name: "",
    last_name: "",
    age_group: "18-45",
    member_email: "",
    membership_category: "Adult",
  });
  const [membershipCategories, setMembershipCategories] = useState([]);
  const [ageGroups, setAgeGroups] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    active.current = true;
    setLoading(true); reportError("");
    setEditable(!editing);
    const detailsUrl = editing ? "http://localhost:3000/account/members/" + encodeURIComponent(memberId) : null;
    Promise.all([
      Axios.get("http://localhost:3000/account/membershipCategories", { signal: controller.signal }),
      Axios.get("http://localhost:3000/account/ageGroups", { signal: controller.signal }),
      ...(detailsUrl ? [Axios.get(detailsUrl, { signal: controller.signal })] : []),
    ]).then(([categories, groups, details]) => {
      if (controller.signal.aborted) return;
      for (const result of [categories, groups]) {
        if (!result.data.Status || !Array.isArray(result.data.Result) || !result.data.Result.length) {
          throw new Error(result.data.Error || "Member registration options are unavailable.");
        }
      }
      const account = !editing ? initialAccount : undefined;
      const profile = editing ? details?.data?.Result : undefined;
      if (editing && (!details?.data?.Status || !profile ||
        ["first_name", "last_name", "account_email", "member_email", "age_group", "membership_category"].some((field) => typeof profile[field] !== "string") ||
        profile.account_email.toLowerCase() !== accountEmail.toLowerCase())) {
        throw new Error(details?.data?.Error || "Unable to load member for this account. Please try again.");
      }
      const initial = profile ? { first_name: profile.first_name, last_name: profile.last_name, member_email: profile.member_email,
        age_group: profile.age_group, membership_category: profile.membership_category } :
        account ? { first_name: account.first_name, last_name: account.last_name, member_email: account.account_email } : {};
      const canEdit = !editing || profile.membership_status === "active";
      setEditable(canEdit);
      if (!canEdit) reportError("Inactive member details cannot be edited. Remove an unpaid membership and register again; pending or paid registrations cannot be changed.");
      setMembershipCategories(categories.data.Result); setAgeGroups(groups.data.Result);
      setMember((current) => {
        const next = { ...current, ...initial };
        return { ...next,
          age_group: groups.data.Result.some((item) => item.group === next.age_group) ? next.age_group : "",
          membership_category: categories.data.Result.some((item) => item.category === next.membership_category) ? next.membership_category : "",
        };
      });
    }).catch((failure) => {
      if (!controller.signal.aborted) reportError(failure.response?.data?.Error || failure.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { active.current = false; controller.abort(); };
  }, [accountEmail, editing, memberId, initialAccount, reload, reportError]);

  useEffect(() => { setNativeValid(Boolean(form.current?.checkValidity())); }, [member, loading, editable]);

  const emailValid = (value) => value.length <= 128 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
  const valid = Object.values(member).every((value) => typeof value === "string" && value.trim()) &&
    [...member.first_name.trim()].length <= 128 && [...member.last_name.trim()].length <= 128 &&
    emailValid(member.member_email) && emailValid(accountEmail) &&
    ageGroups.some((item) => item.group === member.age_group) && membershipCategories.some((item) => item.category === member.membership_category);
  const ready = !busy && !commerce.busy && !loading && editable && commerce.status === "ready" && Boolean(commerce.csrf) && valid && nativeValid;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!ready || submitting.current || !event.currentTarget.checkValidity()) return;
    const submitter = event.nativeEvent.submitter;
    submitting.current = true;
    setBusy(true); onBusyChange?.(true); reportError("");
    const message = editing ? "Unable to update member. Please try again." : "Unable to register member. Please try again.";
    try {
      const details = Object.fromEntries(Object.entries(member).map(([field, value]) => [field, value.trim()]));
      const result = editing ? await commerceRequest("/account/members/" + encodeURIComponent(memberId), { method: "PUT", body: details, csrf: commerce.csrf }) :
        await commerce.registerMember({ ...details, account_email: accountEmail });
      if (active.current) {
        if (!editing && result.membership_status === "inactive") {
          setMember({ first_name: "", last_name: "", age_group: "", member_email: "", membership_category: "" });
          onSuccess(result, firstNameInput.current);
        } else onSuccess(result, submitter);
      }
    } catch (failure) {
      if (active.current) reportError(failure.response?.data?.Error || failure.message || message);
    } finally {
      submitting.current = false;
      if (active.current) { setBusy(false); onBusyChange?.(false); }
    }
  };

  return (
    <>
      {!onError && error && <p role="alert" className={accountStyle ? "text-warning" : undefined}>{error}</p>}
      {loading && <p role="status">{editing ? "Loading member details..." : "Loading member options..."}</p>}
      {commerce.status === "error" && <p role="alert">{commerce.error?.message || "Shopping session is unavailable."}
        <button type="button" onClick={commerce.refresh}><ActionLabel action="refresh">Reload shopping session</ActionLabel></button></p>}
      {commerce.status === "guest" && <p role="alert">Sign in again to manage members.</p>}
      {!loading && (!membershipCategories.length || !ageGroups.length) &&
        <button type="button" className="btn btn-secondary mb-3" onClick={() => setReload((value) => value + 1)}><ActionLabel action="refresh">{editing ? "Reload details" : "Reload options"}</ActionLabel></button>}
      <form ref={form} onSubmit={handleSubmit}>
        <fieldset className={accountStyle ? "row g-3" : "row g-1 mx-0"} disabled={busy || commerce.busy || loading || !editable || !membershipCategories.length || !ageGroups.length}>
          <div className="col-12">
            <label htmlFor="account_email" className="form-label">
              Account Email
            </label>
            <input
              type="email"
              disabled={true}
              className="form-control rounded-0"
              id="account_email"
              value={accountEmail}
            />
          </div>
          <div className="col-12">
            <label htmlFor="first_name" className="form-label">
              First Name
            </label>
            <input
              type="text"
              className="form-control rounded-0"
              id="first_name"
              ref={firstNameInput}
              value={member.first_name}
              placeholder="Enter First Name"
              required
              maxLength={128}
              onChange={(event) =>
                setMember({ ...member, first_name: event.target.value })
              }
            />
          </div>
          <div className="col-12">
            <label htmlFor="last_name" className="form-label">
              Last Name
            </label>
            <input
              type="text"
              className="form-control rounded-0"
              id="last_name"
              value={member.last_name}
              placeholder="Enter Last Name"
              required
              maxLength={128}
              onChange={(event) =>
                setMember({ ...member, last_name: event.target.value })
              }
            />
          </div>
          <div className="col-12">
            <label htmlFor="age_group" className="form-label">
              Age Group
            </label>
            <select
              name="age_group"
              id="age_group"
              className="form-select"
              value={member.age_group}
              required
              onChange={(event) =>
                setMember({ ...member, age_group: event.target.value })
              }
            >
              <option value="" disabled>Select an age group</option>
              {ageGroups.map((x) => {
                return <option key={x.id}>{x.group}</option>;
              })}
            </select>
          </div>
          <div className="col-12">
            <label htmlFor="member_email" className="form-label">
              Member Email
            </label>
            <input
              type="email"
              className="form-control rounded-0"
              id="member_email"
              value={member.member_email}
              placeholder="Enter Member Email"
              required
              maxLength={128}
              autoComplete="off"
              onChange={(event) =>
                setMember({ ...member, member_email: event.target.value })
              }
            />
          </div>
          <div className="col-12">
            <label htmlFor="membership_category" className="form-label">
              Membership Category
            </label>
            <select
              name="membership_category"
              id="membership_category"
              className="form-select"
              value={member.membership_category}
              required
              onChange={(event) =>
                setMember({
                  ...member,
                  membership_category: event.target.value,
                })
              }
            >
              <option value="" disabled>Select a membership category</option>
              {membershipCategories.map((value) => {
                return <option key={value.id}>{value.category}</option>;
              })}
            </select>
          </div>
        </fieldset>
        <div className={accountStyle ? "text-center mt-3" : centeredActions ? "d-flex justify-content-center align-items-center gap-3 my-3" : undefined}>
          <button type="submit" className={accountStyle ? `${loginStyle.loginButton} my-2` : centeredActions ? "btn btn-success" : "btn btn-success w-100 rounded-0 my-3"}
            disabled={!ready}>
            <ActionLabel action={editing ? "save" : "register"}>{busy ? "Saving..." : submitLabel ?? (editing ? "Save Changes" : "Register Member")}</ActionLabel>
          </button>
          {onCancel && <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}><ActionLabel action="cancel">Cancel</ActionLabel></button>}
        </div>
      </form>
    </>
  );
};

MemberRegistrationForm.propTypes = {
  accountEmail: PropTypes.string.isRequired, onSuccess: PropTypes.func.isRequired,
  initialAccount: PropTypes.shape({
    first_name: PropTypes.string.isRequired, last_name: PropTypes.string.isRequired, account_email: PropTypes.string.isRequired,
  }),
  memberId: PropTypes.string,
  variant: PropTypes.oneOf(["default", "account"]),
  submitLabel: PropTypes.string, centeredActions: PropTypes.bool,
  onCancel: PropTypes.func, onBusyChange: PropTypes.func, onError: PropTypes.func,
};

export default MemberRegistrationForm;
