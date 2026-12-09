import { useNavigate, useParams } from "react-router-dom";
import MemberRegistrationForm from "./MemberRegistrationForm";
import styles from "../../../css/RegisterMember.module.css";
import loginStyle from "../../../css/Login.module.css";

const RegisterMember = () => {
  const { account_email } = useParams();
  const navigate = useNavigate();
  return (
    <div className={`${styles.page} d-flex justify-content-center align-items-center`}>
      <div className={`${loginStyle.loginForm} ${loginStyle.registrationForm} ${styles.form} rounded-5 border text-orangered`}>
        <h3>Add Member Details</h3>
        <MemberRegistrationForm key={account_email} accountEmail={account_email} variant="account" submitLabel="Add Member"
          onSuccess={() => navigate("/accountDashboard/" + encodeURIComponent(account_email))} />
      </div>
    </div>
  );
};

export default RegisterMember;
