import { useEffect, useState } from "react";
import Axios from "axios";
import { usePopup } from "../../Utilities/usePopup";
import { usd } from "../../Utilities/CommerceApi";

const MembershipReport = () => {
  const { showAlert } = usePopup("Membership Report");
  const [summary, setSummary] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    const loadReport = async () => {
      try {
        const [categoriesResponse, membersResponse] = await Promise.all([
          Axios.get("http://localhost:3000/auth/membershipCategories"),
          Axios.get("http://localhost:3000/auth/members"),
        ]);
        if (!categoriesResponse.data.Status) {
          throw new Error(categoriesResponse.data.Error || "Unable to load membership categories.");
        }
        if (!membersResponse.data.Status) {
          throw new Error(membersResponse.data.Error || "Unable to load members.");
        }

        const categories = categoriesResponse.data.Result;
        const members = membersResponse.data.Result;
        if (!Array.isArray(categories) || !Array.isArray(members)) {
          throw new Error("Unable to load membership report data.");
        }

        const categoryNames = [...new Set(categories.map(({ category }) => {
          if (typeof category !== "string" || category.length === 0) {
            throw new Error("Membership report contains an invalid category.");
          }
          return category;
        }))];
        const memberCounts = new Map();
        const memberRevenue = new Map();
        let totalRevenueCents = 0;
        for (const member of members) {
          if (typeof member.membership_category !== "string" || member.membership_category.length === 0) {
            throw new Error("Membership report contains a member with an invalid category.");
          }
          const paidCents = member.membership_price_paid_cents;
          const revenueCents = paidCents == null ? 0 : Number(paidCents);
          if (!Number.isSafeInteger(revenueCents) || revenueCents < 0) {
            throw new Error("Membership report contains an invalid payment amount.");
          }
          const category = member.membership_category;
          const nextCategoryRevenue = (memberRevenue.get(category) || 0) + revenueCents;
          totalRevenueCents += revenueCents;
          if (!Number.isSafeInteger(nextCategoryRevenue) || !Number.isSafeInteger(totalRevenueCents)) {
            throw new Error("Membership report revenue exceeds the supported amount.");
          }
          memberCounts.set(category, (memberCounts.get(category) || 0) + 1);
          memberRevenue.set(category, nextCategoryRevenue);
        }
        const reportSummary = [
          { title: "Total", label: "Members:", count: members.length, revenueCents: totalRevenueCents },
          ...categoryNames.map((category) => ({
            title: category,
            label: "Members:",
            count: memberCounts.get(category) || 0,
            revenueCents: memberRevenue.get(category) || 0,
          })),
        ];

        if (active) setSummary(reportSummary);
      } catch (requestError) {
        if (!active) return;
        const message = requestError.response?.data?.Error || requestError.message ||
          "Unable to load membership report. Please try again.";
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
        <h3>Membership Report</h3>
      </div>
      {error && <p role="alert">{error}</p>}
      {loading && <p role="status">Loading membership report...</p>}
      {!loading && !error && summary.length === 0 && <p>No membership categories configured.</p>}
      {!loading && !error && summary.length > 0 && (
        <>
          {Array.from({ length: Math.ceil(summary.length / 3) }, (_, rowIndex) => (
            <div key={rowIndex} className="p-3 d-flex gap-4 mt-3 text-white">
              {summary.slice(rowIndex * 3, rowIndex * 3 + 3).map(({ title, label, count, revenueCents }) => (
                <div key={title} className="px-3 pt-2 pb-3 border shadow-sm w-25">
                  <div className="text-center pb-1">
                    <h4>{title}</h4>
                  </div>
                  <hr />
                  <div className="d-flex justify-content-between">
                    <h5>{label}</h5>
                    <h5>{count} ({usd(revenueCents)})</h5>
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

export default MembershipReport;
