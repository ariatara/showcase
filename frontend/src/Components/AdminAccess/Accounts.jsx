import ActionLabel from "../ActionLabel";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Axios from "axios";
import { usePopup } from "../../Utilities/usePopup";

const Accounts = () => {
  const { showAlert } = usePopup("Accounts");
  const [accounts, setAccounts] = useState([]);
  const [selectedRoles, setSelectedRoles] = useState([]);
  const [roleFilterOpen, setRoleFilterOpen] = useState(false);
  const roleFilterRef = useRef(null);

  useEffect(() => {
    Axios.get("http://localhost:3000/auth/accounts")
      .then(async (result) => {
        if (result.data.Status) {
          if (!Array.isArray(result.data.Result)) throw new Error("Unable to load accounts.");
          setAccounts(result.data.Result);
        } else {
          await showAlert(result.data.Error);
        }
      })
      .catch(async (error) => {
        await showAlert(error.response?.data?.Error || error.message || "Unable to load accounts. Please try again.");
      });
  }, [showAlert]);

  useEffect(() => {
    if (!roleFilterOpen) return undefined;
    const closeOnOutsideClick = (event) => {
      if (!roleFilterRef.current?.contains(event.target)) setRoleFilterOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setRoleFilterOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [roleFilterOpen]);

  const roles = [...new Set(accounts.flatMap((account) =>
    String(account.assigned_roles ?? "").split(",").map((role) => role.trim()).filter(Boolean)))].sort();
  const roleFilterLabel = selectedRoles.length === 0 ? "All roles" : selectedRoles.join(", ");
  const visibleAccounts = accounts.filter((account) => selectedRoles.length === 0 ||
    String(account.assigned_roles ?? "").split(",").some((role) => selectedRoles.includes(role.trim())));

  /*
  const handleDelete = (id) => {
    Axios.delete("http://localhost:3000/auth/deleteAccount/" + id).then(
      (result) => {
        if (result.data.Status) {
          window.location.reload();
        } else {
          alert(result.data.Error);
        }
      }
    );
  };
  */

  return (
    <div className="px-5 mt-3">
      <div className="d-flex justify-content-center">
        <h3>Account List</h3>
      </div>
      <div className="mt-3 mb-3">
        <div className="card bg-dark border-secondary p-2 mb-2" ref={roleFilterRef} style={{ width: "20%" }}>
          <label htmlFor="account-role-filter-toggle" className="form-label text-white mb-1">Select Roles</label>
          <div className="position-relative">
          <button id="account-role-filter-toggle" type="button" className="btn btn-outline-dark text-white" aria-label={roleFilterLabel}
            aria-haspopup="true" aria-expanded={roleFilterOpen} aria-controls="account-role-filter-menu"
            onClick={() => setRoleFilterOpen((open) => !open)}>
            {roleFilterLabel}
            <i className="bi bi-chevron-down ms-2" aria-hidden="true" />
          </button>
          {roleFilterOpen && <div id="account-role-filter-menu"
            className="position-absolute start-0 top-100 bg-body text-white border rounded shadow p-2"
            role="group" aria-label="Account role filters"
            style={{ maxHeight: "20rem", minWidth: "14rem", overflowY: "auto", zIndex: 5 }}>
            <label className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
              <input type="checkbox" className="form-check-input m-0" checked={selectedRoles.length === 0}
                onChange={() => setSelectedRoles([])} />
              <span>All roles</span>
            </label>
            {roles.map((role) => (
              <label key={role} className="d-flex align-items-center gap-2 px-2 py-1" style={{ cursor: "pointer" }}>
                <input type="checkbox" className="form-check-input m-0" checked={selectedRoles.includes(role)}
                  onChange={() => setSelectedRoles((current) => current.includes(role)
                    ? current.filter((selected) => selected !== role) : [...current, role])} />
                <span>{role}</span>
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
              <th>First Name</th>
              <th>Last Name</th>
              <th>Account Email</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleAccounts.map((x) => (
              <tr key={x.id}>
                <td>{x.first_name}</td>
                <td>{x.last_name}</td>
                <td>{x.account_email}</td>
                <td>
                  <Link
                    to={"/accountDashboard/" + x.account_email}
                    className="btn btn-dashboard btn-sm me-2"
                  >
                    <ActionLabel action="dashboard">Dashboard</ActionLabel>
                  </Link>
                  <Link
                    to={"/adminDashboard/accountRoles/" + x.account_email}
                    className="btn btn-roles btn-sm me-2"
                  >
                    <ActionLabel action="roles">Roles</ActionLabel>
                  </Link>
                  <Link
                    to={"/adminDashboard/editAccount/" + x.id}
                    className="btn btn-success btn-sm me-2"
                  >
                    <ActionLabel action="edit">Edit</ActionLabel>
                  </Link>
                  <button
                    className="btn btn-danger btn-sm"
                    //onClick={() => handleDelete(account.id)}
                  >
                    <ActionLabel action="delete">Delete</ActionLabel>
                  </button>
                </td>
              </tr>
            ))}
            {visibleAccounts.length === 0 && <tr><td colSpan="4">No accounts match the selected roles.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default Accounts;
