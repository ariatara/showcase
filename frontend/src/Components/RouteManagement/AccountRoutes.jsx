import { Navigate, useMatch } from "react-router-dom";
import PropTypes from "prop-types";
import { ROLES } from "../../Configurations/Roles";

const AccountRoutes = ({ children }) => {
  const history = useMatch("/accountDashboard/:account_email/viewOrders");
  const shoppingArea = useMatch("/accountDashboard/:account_email/shoppingArea");
  const checkout = useMatch("/accountDashboard/:account_email/shoppingCheckout");
  if (history || shoppingArea || checkout) return children;
  const loginSession = JSON.parse(sessionStorage.getItem("loginSession"));

  const sessionValid = loginSession?.expiry * 1000 > Date.now() && Array.isArray(loginSession.roles);

  return sessionValid &&
    (loginSession.roles.includes(ROLES.NONMEMBER) ||
      loginSession.roles.includes(ROLES.MEMBER) ||
      loginSession.roles.includes(ROLES.ADMINISTRATOR)) ? (
    children
  ) : (
    <Navigate to="/" />
  );
};

/*
const AccountRoutes = ({ children }) => {
  Axios.get("http://localhost:3000/verifyRole/" + ROLES.NONMEMBER)
    .then((result) => {
      if (result.data.Status) {
        console.log("Verify role: " + result.data.Status);
        return children;
      } else {
        console.log("Verify role: " + result.data.Status);
        return <Navigate to="/" />;
      }
    })
    .catch((error) => console.log(error));
};
*/

AccountRoutes.propTypes = { children: PropTypes.node.isRequired };
export default AccountRoutes;
