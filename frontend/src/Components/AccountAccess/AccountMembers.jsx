import ActionLabel from "../ActionLabel";
import { useEffect, useState, useRef } from "react";
import { Link, useParams, useLocation } from "react-router-dom";
import Axios from "axios";
import Popup, { PopupButton } from "../Popup";
import loginStyle from "../../../css/Login.module.css";
import styles from "../../../css/AccountMembers.module.css";
import { useCommerceContext } from "../../Utilities/CommerceApi";
import { accountCommercePath } from "../../Utilities/CommerceNavigation";
import { ServerLocation } from "../../Utilities/Locations";

const AccountMembers = () => {
  const { account_email } = useParams();
  const { state } = useLocation();
  const commerce = useCommerceContext();

  const requestScope = useRef(null);
  const deleteDialog = useRef(null);
  const [members, setMembers] = useState([]);
  const [refreshVersion, setRefreshVersion] = useState(0), [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!pendingDelete) return;
    const dialog = deleteDialog.current;
    dialog.showModal();
    return () => dialog.close();
  }, [pendingDelete]);

  useEffect(() => {
    const controller = new AbortController();
    requestScope.current = controller;
    setMembers([]); setDeleting(null); setPendingDelete(null); setError(""); setLoading(true);
    setNotice(state?.memberUpdatedFor === account_email ? "Member updated successfully." : "");
    Axios.get(
      ServerLocation("/account/" + encodeURIComponent(account_email) + "/accountMembers"), { signal: controller.signal }
    )
      .then((result) => {
        if (!result.data.Status) throw new Error(result.data.Error || "Unable to load members. Please try again.");
        if (!controller.signal.aborted) setMembers(result.data.Result);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.response?.data?.Error || failure.message || "Unable to load members. Please try again.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [account_email, state?.memberUpdatedFor, refreshVersion]);

  const handleDelete = async (id) => {
    if (deleting !== null) return;
    const { signal } = requestScope.current;
    setDeleting(id); setError(""); setNotice("");
    try {
      await commerce.deleteMember(id);
      if (!signal.aborted) {
        setMembers((current) => current.filter((member) => member.id !== id));
      }
    } catch (failure) {
      if (!signal.aborted) setError(failure.response?.data?.Error || failure.message || "Unable to delete member. Please try again.");
    } finally {
      if (!signal.aborted) setDeleting(null);
    }
  };

  return (
    <div className={styles.window}>
      <div role="region" aria-label="Member List" className={`${loginStyle.loginForm} ${styles.panel} rounded-3 border text-orangered`}>
        <div className={styles.panelHeader}>
          <div className="d-flex justify-content-center">
            <h3>Member List</h3>
          </div>
          <button type="button" className={`btn btn-dark btn-sm ${styles.refresh}`} aria-label="Refresh members"
            disabled={loading} onClick={() => setRefreshVersion((version) => version + 1)}>
            <i className="bi bi-arrow-clockwise" aria-hidden="true" />
          </button>
        </div>
        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="table-responsive mt-3" role="region" aria-label="Member table" tabIndex={0}>
          <table className="table mb-0">
            <thead>
              <tr>
                <th>First Name</th>
                <th>Last Name</th>
                <th>Age Group</th>
                <th>Member Email</th>
                <th>Membership Category</th>
                <th>Membership Date</th>
                <th>Membership Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {members.map((x) => (
                <tr key={x.id}>
                  <td>{x.first_name}</td>
                  <td>{x.last_name}</td>
                  <td>{x.age_group}</td>
                  <td>{x.member_email}</td>
                  <td>{x.membership_category}</td>
                  <td>{String(x.membership_date ?? "").split(/[T ]/, 1)[0]}</td>
                  <td>{x.membership_status === "active" ? "Active" : x.membership_status === "inactive" ? "Inactive" : "Unavailable"}</td>
                  <td>
                    <div className="text-nowrap">
                    {x.membership_status === "active" ? <Link
                      to={"/accountDashboard/" + encodeURIComponent(account_email) + "/editMember/" + x.id}
                      className="btn btn-success btn-sm me-2"
                    >
                      <ActionLabel action="edit">Edit</ActionLabel>
                    </Link> : x.membership_status === "inactive" && x.can_delete !== false ? <Link
                      to={accountCommercePath(account_email, "shoppingArea")}
                      className="btn btn-success btn-sm me-2"
                    >
                      <ActionLabel action="checkout">Pay</ActionLabel>
                    </Link> : <button type="button" className="btn btn-success btn-sm me-2" disabled><ActionLabel action="edit">Edit</ActionLabel></button>}
                    <button
                      className="btn btn-danger btn-sm"
                      disabled={deleting !== null || commerce.busy || commerce.status !== "ready" || x.can_delete === false}
                      onClick={() => setPendingDelete(x)}
                    >
                      <ActionLabel action="delete">{deleting === x.id ? "Deleting..." : "Delete"}</ActionLabel>
                    </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <Popup ref={deleteDialog} title="Delete Member"
        message={pendingDelete && <>Delete <strong>{pendingDelete.first_name} {pendingDelete.last_name}</strong> ({pendingDelete.member_email})?
          {pendingDelete.membership_status === "inactive" && " Its unpaid membership fee will also be removed from the cart."} This cannot be undone.</>}
        onCancel={(event) => { event.preventDefault(); setPendingDelete(null); }}
        actions={pendingDelete && <>
          <PopupButton action="cancel" autoFocus onClick={() => setPendingDelete(null)}>Cancel</PopupButton>
          <PopupButton action="delete" danger onClick={() => {
            setPendingDelete(null);
            handleDelete(pendingDelete.id);
          }}>Delete</PopupButton>
        </>} />
    </div>
  );
};

export default AccountMembers;
