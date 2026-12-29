export function accountCommercePath(sessionEmail, page) {
  const accountPath = sessionEmail ? `/accountDashboard/${encodeURIComponent(sessionEmail)}` : "";
  return `${accountPath}/${page}`;
}
