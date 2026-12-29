import { passwordLogin } from "./PasswordAccess.js";
import BCrypt from "bcrypt";
import DatastoreConnection from "../Utilities/Datastore.js";
import { createEventHandlers } from "./EventAccess.js";
import { createPageUserAccess } from "./PageAccess.js";

export const createAccountUserAccess = (request, response) => {
  const SQLQuery =
    "INSERT INTO accounts (first_name, last_name, account_email, account_password) VALUES (?)";

  const SQLAccountRoleQuery =
    "INSERT INTO account_roles (account_email, account_role) VALUES (?)";

  BCrypt.hash(request.body.account_password, 10, (error, hash) => {
    if (error) {
      console.log("Hashing failed: " + error);

      return response.json({
        Status: false,
        Error: "Account password hashing failed.",
      });
    }

    const accountRoleDetails = [request.body.account_email, "Non-member"];

    const accountDetails = [
      request.body.first_name,
      request.body.last_name,
      request.body.account_email,
      hash,
    ];

    DatastoreConnection.query(SQLQuery, [accountDetails], (error, result) => {
      if (error) {
        console.log("Create account failed: " + error);

        return response.json({
          Status: false,
          Error: "Create account failed.",
        });
      }

      return response.json({ Status: true });
    });

    DatastoreConnection.query(
      SQLAccountRoleQuery,
      [accountRoleDetails],
      (error, result) => {
        if (error) {
          console.log("Non-member role assignment failed: " + error);

          return response.json({
            Status: false,
            Error: "Create account failed.",
          });
        }
      }
    );
  });
};

export const loginUserAccess = passwordLogin(DatastoreConnection);

export const { viewEventUserAccess } = createEventHandlers(DatastoreConnection);

export const viewPageUserAccess = createPageUserAccess(DatastoreConnection);
