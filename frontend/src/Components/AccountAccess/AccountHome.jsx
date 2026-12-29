import { useParams } from "react-router-dom";
import AccountMembers from "./AccountMembers";

const AccountHome = () => {
  const { account_email } = useParams();

  return (
    <div>
      <div>
        <AccountMembers account_email={account_email}></AccountMembers>
      </div>
    </div>
  );
};

export default AccountHome;
