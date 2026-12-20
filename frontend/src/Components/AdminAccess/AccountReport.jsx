import { useEffect, useState } from "react";
import Axios from "axios";
import { usePopup } from "../../Utilities/usePopup";

const displayRoleName = (role) => {
  const normalizedRole = role.trim().toLowerCase();
  if (normalizedRole === "non-member") return "Accounts";
  if (normalizedRole === "administrator") return "Administrators";
  if (normalizedRole === "member") return "Members";
  if (normalizedRole === "volunteer") return "Volunteers";
  return role;
};

const AccountReport = () => {
  const { showAlert } = usePopup("Account Report");
  const [roleCounts, setRoleCounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    const loadReport = async () => {
      try {
        const [roleTypesResponse, accountsResponse] = await Promise.all([
          Axios.get("http://localhost:3000/auth/roleTypes"),
          Axios.get("http://localhost:3000/auth/accounts"),
        ]);
        if (!roleTypesResponse.data.Status) {
          throw new Error(roleTypesResponse.data.Error || "Unable to load role types.");
        }
        if (!accountsResponse.data.Status) {
          throw new Error(accountsResponse.data.Error || "Unable to load accounts.");
        }

        const roleTypes = roleTypesResponse.data.Result;
        const accounts = accountsResponse.data.Result;
        if (!Array.isArray(roleTypes) || !Array.isArray(accounts)) {
          throw new Error("Unable to load account report data.");
        }

        const summary = roleTypes.map(({ role }) => {
          if (typeof role !== "string" || role.length === 0) {
            throw new Error("Account report contains an invalid role type.");
          }
          const count = accounts.reduce((total, account) => {
            const assignedRoles = new Set(String(account.assigned_roles ?? "")
              .split(",").map((assignedRole) => assignedRole.trim()).filter(Boolean));
            return total + (assignedRoles.has(role) ? 1 : 0);
          }, 0);
          return { role, count };
        });
        summary.sort((first, second) => {
          const firstIsNonMember = first.role.trim().toLowerCase() === "non-member";
          const secondIsNonMember = second.role.trim().toLowerCase() === "non-member";
          return Number(secondIsNonMember) - Number(firstIsNonMember);
        });

        if (active) setRoleCounts(summary);
      } catch (requestError) {
        if (!active) return;
        const message = requestError.response?.data?.Error || requestError.message ||
          "Unable to load account report. Please try again.";
        setError(message);
        await showAlert(message);
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadReport();
    return () => {
      active = false;
    };
  }, [showAlert]);

  return (
    <div className="mt-3 text-white">
      <div className="d-flex justify-content-center">
        <h3>Account Report</h3>
      </div>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading account report...</p>}
      {!loading && !error && roleCounts.length === 0 && <p>No role types configured.</p>}
      {!loading && !error && roleCounts.length > 0 && (
        <>
          {Array.from({ length: Math.ceil(roleCounts.length / 3) }, (_, rowIndex) => (
            <div key={rowIndex} className="p-3 d-flex gap-4 mt-3 text-white">
              {roleCounts.slice(rowIndex * 3, rowIndex * 3 + 3).map(({ role, count }) => (
                <div key={role} className="px-3 pt-2 pb-3 border shadow-sm w-25">
                  <div className="text-center pb-1">
                    <h4>{displayRoleName(role)}</h4>
                  </div>
                  <hr />
                  <div className="d-flex justify-content-between">
                    <h5>Total:</h5>
                    <h5>{count}</h5>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </>
      )}
    </div>
  );
};

export default AccountReport;
