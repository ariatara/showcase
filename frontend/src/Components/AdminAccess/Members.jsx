import ActionLabel from "../ActionLabel";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Axios from "axios";
import { usePopup } from "../../Utilities/usePopup";
import { usd } from "../../Utilities/CommerceApi";

const formatPaidPrice = (value) => {
  if (value == null) return "Not paid";
  const cents = Number(value);
  return Number.isSafeInteger(cents) && cents >= 0 ? usd(cents) : "Unavailable";
};

const Members = () => {
  const { showAlert, showConfirm } = usePopup("Members");
  const [members, setMembers] = useState([]);
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [categoryFilterOpen, setCategoryFilterOpen] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [loading, setLoading] = useState(false);
  const categoryFilterRef = useRef(null);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    try {
      const result = await Axios.get("http://localhost:3000/auth/members");
      if (result.data.Status) setMembers(result.data.Result);
      else await showAlert(result.data.Error);
    } catch (failure) {
      await showAlert(failure.response?.data?.Error || failure.message || "Unable to load members. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [showAlert]);

  useEffect(() => { void loadMembers(); }, [loadMembers]);

  useEffect(() => {
    if (!categoryFilterOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!categoryFilterRef.current?.contains(event.target)) setCategoryFilterOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setCategoryFilterOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [categoryFilterOpen]);

  const categories = [...new Set(members.map((member) => member.membership_category).filter(Boolean))].sort();
  const categoryFilterLabel = selectedCategories.length === 0 ? "All categories" : selectedCategories.join(", ");
  const visibleMembers = members.filter((member) => selectedCategories.length === 0 ||
    selectedCategories.includes(member.membership_category));

  const handleDelete = async (member) => {
    if (deleting !== null) return;
    setDeleting(member.id);
    try {
      if (!await showConfirm(`Delete ${member.first_name} ${member.last_name} (${member.member_email})? This cannot be undone.`,
        { title: "Delete Member", confirmLabel: "Delete", confirmAction: "delete" })) return;
      const { data } = await Axios.delete(`http://localhost:3000/auth/members/${member.id}`);
      if (!data.Status) throw new Error(data.Error || "Delete member failed.");
      setMembers((current) => current.filter((item) => item.id !== member.id));
    } catch (failure) {
      await showAlert(failure.response?.data?.Error || failure.message || "Unable to delete member. Please try again.");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="px-5 mt-3">
      <div className="d-flex justify-content-center align-items-center position-relative">
        <h3>Member List</h3>
        <button type="button" className="btn btn-dark btn-sm position-absolute end-0"
          aria-label="Refresh members" disabled={loading} onClick={() => { void loadMembers(); }}>
          <i className="bi bi-arrow-clockwise" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-3 mb-3">
        <div className="card bg-dark border-secondary p-2 mb-2" ref={categoryFilterRef} style={{ width: "20%" }}>
          <label htmlFor="membership-category-filter-toggle" className="form-label text-white mb-1">Select Categories</label>
          <div className="position-relative">
          <button id="membership-category-filter-toggle" type="button" className="btn btn-outline-dark text-white" aria-label={categoryFilterLabel}
            aria-haspopup="true" aria-expanded={categoryFilterOpen} aria-controls="membership-category-filter-menu"
            onClick={() => setCategoryFilterOpen((open) => !open)}>
            {categoryFilterLabel}
            <i className="bi bi-chevron-down ms-2" aria-hidden="true" />
          </button>
          {categoryFilterOpen && <div id="membership-category-filter-menu"
            className="position-absolute start-0 top-100 bg-body text-white border rounded shadow p-2"
            role="group" aria-label="Membership category filters"
            style={{ maxHeight: "20rem", minWidth: "14rem", overflowY: "auto", zIndex: 5 }}>
            <label className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
              <input type="checkbox" className="form-check-input m-0" checked={selectedCategories.length === 0}
                onChange={() => setSelectedCategories([])} />
              <span>All categories</span>
            </label>
            {categories.map((category) => (
              <label key={category} className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
                <input type="checkbox" className="form-check-input m-0" checked={selectedCategories.includes(category)}
                  onChange={() => setSelectedCategories((current) => current.includes(category)
                    ? current.filter((selected) => selected !== category) : [...current, category])} />
                <span>{category}</span>
              </label>
            ))}
          </div>}
          </div>
        </div>
      </div>
      <div className="mt-3">
        <table className="table">
          <thead>
            <tr>
              <th>Account Email</th>
              <th>First Name</th>
              <th>Last Name</th>
              <th>Age Group</th>
              <th>Member Email</th>
              <th>Category</th>
              <th>Purchase Date</th>
              <th>Price Paid</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {visibleMembers.map((x) => (
              <tr key={x.id}>
                <td>{x.account_email}</td>
                <td>{x.first_name}</td>
                <td>{x.last_name}</td>
                <td>{x.age_group}</td>
                <td>{x.member_email}</td>
                <td>{x.membership_category}</td>
                <td>{String(x.membership_date ?? "").split(/[T ]/, 1)[0]}</td>
                <td>{formatPaidPrice(x.membership_price_paid_cents)}</td>
                <td>{x.membership_status === "active" ? "Active" : x.membership_status === "inactive" ? "Inactive" : "Unavailable"}</td>
                <td>
                  {x.membership_status === "active" ? <Link
                    //to={"/adminDashboard/editMember/" + member.id}
                    className="btn btn-success btn-sm me-2"
                  >
                    <ActionLabel action="edit">Edit</ActionLabel>
                  </Link> : <button type="button" className="btn btn-success btn-sm me-2" disabled>
                    <ActionLabel action="edit">Edit</ActionLabel>
                  </button>}
                  <button
                    className="btn btn-danger btn-sm"
                    disabled={deleting !== null}
                    onClick={() => handleDelete(x)}
                  >
                    <ActionLabel action="delete">{deleting === x.id ? "Deleting..." : "Delete"}</ActionLabel>
                  </button>
                </td>
              </tr>
            ))}
            {visibleMembers.length === 0 && <tr><td colSpan="10">No memberships match the selected categories.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default Members;
