import BCrypt from "bcrypt";
import { sendLogin } from "../Utilities/LoginSession.js";

export function passwordLogin(db) {
  return async (request, response) => {
    const { account_email: email, account_password: password } = request.body ?? {};
    const failure = { login_status: false, Error: "Login failed." };
    if (typeof email !== "string" || typeof password !== "string") return response.status(400).json(failure);
    try {
      const [rows] = await db.promise().execute(
        `SELECT a.id,a.first_name,a.last_name,a.account_email,a.account_password,r.account_role
         FROM accounts a JOIN account_roles r USING(account_email) WHERE a.account_email=?`, [email]);
      const account = rows[0];
      if (!account) return response.status(401).json(failure);
      if (!account.account_password || !await BCrypt.compare(password, account.account_password)) {
        return response.status(403).json(failure);
      }
      return sendLogin(response, account, rows.map(row => row.account_role));
    } catch {
      return response.status(500).json(failure);
    }
  };
}

export function passwordReset(db) {
  const generatePasswordCode = (request, response) => {
    const accountEmail = request.body.account_email;
    const resetCode = Math.floor(100000 + Math.random() * 900000);
    const accountQuery =
      "SELECT account_email, account_password FROM accounts WHERE account_email = ? AND account_password IS NOT NULL";

    db.query(accountQuery, [accountEmail], (error, result) => {
      if (error) {
        console.log("Account lookup for password reset failed: " + error);
        return response.json({
          Status: false,
          Error: "Password reset request failed.",
        });
      }

      if (result.length === 0) {
        return response.json({
          Status: false,
          Error: "No account was found with that email address.",
        });
      }

      const resetQuery = `
        INSERT INTO password_reset
          (account_email, old_account_password, reset_code)
        VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE
          old_account_password = VALUES(old_account_password),
          reset_code = VALUES(reset_code),
          expiry_date = DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE)
      `;

      db.query(
        resetQuery,
        [accountEmail, result[0].account_password, resetCode],
        (resetError) => {
          if (resetError) {
            console.log("Password reset code assignment failed: " + resetError);
            return response.json({
              Status: false,
              Error: "Password reset code generation failed.",
            });
          }

          return response.json({ Status: true, reset_code: resetCode });
        }
      );
    });
  };

  const verifyPasswordCode = (request, response) => {
    const { account_email: accountEmail, reset_code: resetCode } = request.body;
    const query =
      "SELECT r.id FROM password_reset r JOIN accounts a USING(account_email) WHERE a.account_password IS NOT NULL AND account_email = ? AND reset_code = ? AND expiry_date > CURRENT_TIMESTAMP";

    db.query(query, [accountEmail, resetCode], (error, result) => {
      if (error) {
        return response.json({ Status: false, Error: "Code verification failed." });
      }

      return response.json({
        Status: result.length > 0,
        Error: result.length > 0 ? undefined : "The reset code is invalid or expired.",
      });
    });
  };

  const resetAccountPassword = (request, response) => {
    const {
      account_email: accountEmail,
      reset_code: resetCode,
      account_password: accountPassword,
    } = request.body;
    const query =
      "SELECT r.id FROM password_reset r JOIN accounts a USING(account_email) WHERE a.account_password IS NOT NULL AND account_email = ? AND reset_code = ? AND expiry_date > CURRENT_TIMESTAMP";

    db.query(query, [accountEmail, resetCode], (error, result) => {
      if (error || result.length === 0) {
        return response.json({
          Status: false,
          Error: "The reset code is invalid or expired.",
        });
      }

      BCrypt.hash(accountPassword, 10, (hashError, hash) => {
        if (hashError) {
          return response.json({ Status: false, Error: "Password update failed." });
        }

        db.query(
          "UPDATE accounts SET account_password = ? WHERE account_email = ? AND account_password IS NOT NULL",
          [hash, accountEmail],
          (updateError, update) => {
            if (updateError || update.affectedRows !== 1) {
              return response.json({ Status: false, Error: "Password update failed." });
            }

            db.query(
              "DELETE FROM password_reset WHERE account_email = ?",
              [accountEmail],
              (deleteError) => {
                if (deleteError) {
                  return response.json({ Status: false, Error: "Password update failed." });
                }
                return response.json({ Status: true });
              }
            );
          }
        );
      });
    });
  };

  return { generatePasswordCode, verifyPasswordCode, resetAccountPassword };
}
