import ActionLabel from "../ActionLabel";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Axios from "axios";
import { usePopup } from "../../Utilities/usePopup";

const Members = () => {
  const { showAlert } = usePopup("Members");
  const [members, setMembers] = useState([]);

  useEffect(() => {
    Axios.get("http://localhost:3000/auth/members")
      .then(async (result) => {
        if (result.data.Status) {
          setMembers(result.data.Result);
        } else {
          await showAlert(result.data.Error);
        }
      })
      .catch((error) => console.log(error));
  }, [showAlert]);

  /*
  const handleDelete = (id) => {
    Axios.delete("http://localhost:3000/auth/deleteMember/" + id).then(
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
        <h3>Member List</h3>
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
              <th>Membership Category</th>
              <th>Membership Date</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {members.map((x) => (
              <tr key={x.id}>
                <td>{x.account_email}</td>
                <td>{x.first_name}</td>
                <td>{x.last_name}</td>
                <td>{x.age_group}</td>
                <td>{x.member_email}</td>
                <td>{x.membership_category}</td>
                <td>{x.membership_date}</td>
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
                    disabled={x.membership_status !== "active"}
                    //onClick={() => handleDelete(member.id)}
                  >
                    <ActionLabel action="delete">Delete</ActionLabel>
                  </button>
                  {x.membership_status === "inactive" && <p className="small mb-0">Inactive details cannot be edited. The account holder can remove an unpaid registration from their cart.</p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default Members;
