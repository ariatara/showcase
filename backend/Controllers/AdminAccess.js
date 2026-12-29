import DatastoreConnection, { createDatastoreConnection } from "../Utilities/Datastore.js";
import FileUpload from "../Utilities/FileUpload.js";
import { createEventHandlers } from "./EventAccess.js";
import { replaceMemberProducts } from "../Utilities/MemberProductWrites.js";
import { uploadGalleryImage } from "./GalleryImageUpload.js";
import { GALLERY_FIELDS } from "../Utilities/EventValidation.js";

export const addRoleTypeAdminAccess = (request, response) => {
  const SQLQuery = "INSERT INTO role_types (`role`) VALUES (?)";
  DatastoreConnection.query(
    SQLQuery,
    [request.body.roleType],
    (error, result) => {
      if (error)
        return response.json({
          Status: false,
          Error: "Add role type failed.",
        });
      return response.json({ Status: true });
    }
  );
};

export const roleTypesAdminAccess = (request, response) => {
  const SQLQuery = "SELECT * FROM role_types";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get role types failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const addAgeGroupAdminAccess = (request, response) => {
  const SQLQuery = "INSERT INTO age_groups (`group`) VALUES (?)";
  DatastoreConnection.query(
    SQLQuery,
    [request.body.ageGroup],
    (error, result) => {
      if (error)
        return response.json({
          Status: false,
          Error: "Add age group failed.",
        });
      return response.json({ Status: true });
    }
  );
};

export const ageGroupsAdminAccess = (request, response) => {
  const SQLQuery = "SELECT * FROM age_groups";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get age groups failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const addMembershipCategoryAdminAccess = (request, response) => {
  const SQLQuery = "INSERT INTO membership_categories (`category`) VALUES (?)";
  DatastoreConnection.query(
    SQLQuery,
    [request.body.membershipCategory],
    (error, result) => {
      if (error)
        return response.json({
          Status: false,
          Error: "Add membership category failed.",
        });
      return response.json({ Status: true });
    }
  );
};

export const membershipCategoriesAdminAccess = (request, response) => {
  const SQLQuery = "SELECT * FROM membership_categories";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get membership categories failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const addMembershipPriceAdminAccess = (request, response) => {
  const SQLQuery = "INSERT INTO membership_prices (category, price) VALUES (?)";

  const priceDetails = [request.body.category, request.body.price];

  DatastoreConnection.query(SQLQuery, [priceDetails], (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Add membership price failed.",
      });
    return response.json({ Status: true });
  });
};

export const membershipPricesAdminAccess = (request, response) => {
  const SQLQuery = "SELECT * FROM membership_prices";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get membership prices failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const addProductTypeAdminAccess = (request, response) => {
  const SQLQuery = "INSERT INTO product_types (`type`) VALUES (?)";
  DatastoreConnection.query(
    SQLQuery,
    [request.body.productType],
    (error, result) => {
      if (error)
        return response.json({
          Status: false,
          Error: "Add product type failed.",
        });
      return response.json({ Status: true });
    }
  );
};

export const productTypesAdminAccess = (request, response) => {
  const SQLQuery = "SELECT * FROM product_types";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get product types failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const allAccountsAdminAccess = (request, response) => {
  const SQLQuery = `SELECT a.*,
    COALESCE((SELECT GROUP_CONCAT(r.account_role ORDER BY r.account_role SEPARATOR ',')
      FROM account_roles r WHERE r.account_email=a.account_email),'') AS assigned_roles
    FROM accounts a`;
  DatastoreConnection.query(
    SQLQuery,
    (error, result) => {
      if (error)
        return response.json({
          Status: false,
          Error: "Get accounts failed.",
        });
      return response.json({ Status: true, Result: result });
    }
  );
};

export const accountAdminAccess = (request, response) => {
  const id = request.params.id;
  const SQLQuery = "SELECT * FROM accounts WHERE id = ?";
  DatastoreConnection.query(SQLQuery, [id], (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get account failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const editAccountAdminAccess = (request, response) => {
  const id = request.params.id;
  const SQLQuery =
    "UPDATE accounts set first_name = ?, last_name= ?, account_email = ? WHERE id = ?";

  const accountDetails = [
    request.body.first_name,
    request.body.last_name,
    request.body.account_email,
  ];

  DatastoreConnection.query(
    SQLQuery,
    [...accountDetails, id],
    (error, result) => {
      if (error)
        return response.json({
          Status: false,
          Error: "Edit account failed: " + error,
        });
      return response.json({ Status: true, Result: result });
    }
  );
};

export const accountRolesAdminAccess = (request, response) => {
  const account_email = request.params.account_email;

  const SQLQuery = "SELECT * FROM account_roles WHERE account_email = ?";

  DatastoreConnection.query(SQLQuery, [account_email], (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get account roles failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const addAccountRoleAdminAccess = (request, response) => {
  const SQLQuery =
    "INSERT INTO account_roles (account_email, account_role) VALUES (?)";

  const accountRoleDetails = [
    request.body.account_email,
    request.body.account_role,
  ];

  DatastoreConnection.query(SQLQuery, [accountRoleDetails], (error, result) => {
    if (error) {
      console.log("Add account role failed: " + error);
      return response.json({
        Status: false,
        Error: "Add account role failed.",
      });
    }
    return response.json({ Status: true });
  });
};

export const deleteAccountRoleAdminAccess = (request, response) => {
  const id = request.params.id;

  const SQLQuery = "DELETE FROM account_roles WHERE id = ?";

  DatastoreConnection.query(SQLQuery, [id], (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Delete account role failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

const memberProfileColumns = "m.id,m.account_email,m.first_name,m.last_name,m.age_group,m.member_email,m.membership_category,m.membership_date,m.membership_status";

export const allMembersAdminAccess = (request, response) => {
  const SQLQuery = `SELECT ${memberProfileColumns},
    (SELECT CAST(ROUND(i.unit_price * 100) AS SIGNED)
      FROM membership_order_items i
      JOIN commerce_orders o ON o.id=i.order_id
      JOIN accounts a ON a.id=o.account_id AND a.account_email=m.account_email
      WHERE JSON_UNQUOTE(JSON_EXTRACT(i.product_snapshot,'$.memberEmail'))=m.member_email
        AND JSON_UNQUOTE(JSON_EXTRACT(i.product_snapshot,'$.membershipCategory'))=m.membership_category
        AND o.created_at>=m.membership_date
        AND ((o.status='paid' AND o.payment_method='paypal' AND NULLIF(TRIM(o.capture_id),'') IS NOT NULL)
          OR (o.status='completed' AND o.payment_method='none'))
      ORDER BY o.created_at DESC,o.id DESC LIMIT 1) AS membership_price_paid_cents
    FROM members m`;
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get members failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const memberAdminAccess = (request, response) => {
  const id = request.params.id;
  const SQLQuery = `SELECT ${memberProfileColumns} FROM members m WHERE m.id = ?`;
  DatastoreConnection.query(SQLQuery, [id], (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get member failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const editMemberAdminAccess = (request, response) => {
  DatastoreConnection.query("SELECT membership_status FROM members WHERE id=?", [request.params.id], (error, rows) => {
    if (error) {
      console.error("Member edit check failed:", error.code);
      return response.status(500).json({ Status: false, Error: "Unable to check member status." });
    }
    if (!rows.length) return response.status(404).json({ Status: false, Error: "Member not found." });
    if (rows[0].membership_status !== "active") return response.status(409).json({ Status: false,
      Error: "Inactive member details cannot be edited. Remove an unpaid membership and register again; pending or paid registrations cannot be changed." });
    return updateActiveMember(request, response);
  });
};

const updateActiveMember = (request, response) => {
  const id = request.params.id;
  const SQLQuery =
    "UPDATE members set account_email = ?, first_name = ?, last_name = ?, age_group = ?, member_email = ?, member_category = ? WHERE id = ? AND membership_status='active'";

  const memberDetails = [
    request.body.account_email,
    request.body.first_name,
    request.body.last_name,
    request.body.age_group,
    request.body.member_email,
    request.body.member_category,
  ];

  DatastoreConnection.query(
    SQLQuery,
    [...memberDetails, id],
    (error, result) => {
      if (error)
        return response.json({
          Status: false,
          Error: "Edit member failed: " + error,
        });
      return response.json({ Status: true, Result: result });
    }
  );
};

//Admin Metrics

export const adminCountAdminAccess = (request, response) => {
  const SQLQuery =
    "SELECT COUNT(id) AS count FROM account_roles WHERE account_role='Administrator'";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error) {
      console.log("Administrator count failed:" + error);

      return response.json({
        Status: false,
        Error: "Administrator count failed.",
      });
    }

    return response.json({ Status: true, Result: result });
  });
};

export const accountCountAdminAccess = (request, response) => {
  const SQLQuery = "SELECT COUNT(id) AS count FROM accounts";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error) {
      console.log("Account count failed:" + error);

      return response.json({
        Status: false,
        Error: "Account count failed.",
      });
    }

    return response.json({ Status: true, Result: result });
  });
};

export const memberCountAdminAccess = (request, response) => {
  const SQLQuery = "SELECT COUNT(id) as count FROM members";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error) {
      console.log("Member count failed: " + error);

      return response.json({
        Status: false,
        Error: "Member count failed.",
      });
    }

    return response.json({ Status: true, Result: result });
  });
};

export const adminRecordsAdminAccess = (request, response) => {
  const SQLQuery =
    "SELECT * FROM account_roles WHERE account_role='Administrator'";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error) {
      console.log("Admin record fetch failed: " + error);

      return response.json({
        Status: false,
        Error: "Admin records fetch failed.",
      });
    }
    return response.json({ Status: true, Result: result });
  });
};

//Event Pages

export const getEventsAdminAccess = (request, response) => {
  const SQLQuery = "SELECT * FROM events";

  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Get events failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const { createEventAdminAccess, updateEventAdminAccess, getEventAdminAccess } =
  createEventHandlers(DatastoreConnection);

export const deleteEventAdminAccess = (request, response) => {
  const id = request.params.id;

  const SQLQuery = "DELETE FROM events WHERE id = ?";

  DatastoreConnection.query(SQLQuery, [id], (error, result) => {
    if (error)
      return response.status(error.code === "ER_ROW_IS_REFERENCED_2" ? 409 : 500).json({
        Status: false,
        Error: error.code === "ER_ROW_IS_REFERENCED_2" ? "This event has cart or order references. Unpublish it instead." : "Delete event failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

export const getPagesAdminAccess = (request, response) => {
  const SQLQuery = "SELECT * FROM pages";
  DatastoreConnection.query(SQLQuery, (error, result) => {
    if (error) {
      console.log("Get pages error: " + error + "; result: " + result);
      return response.json({
        Status: false,
        Error: "Get pages failed.",
      });
    }
    return response.json({ Status: true, Result: result });
  });
};

export const createPageAdminAccess = (request, response) => {
  const SQLQuery =
    "INSERT INTO pages (url, page_title, page_background_image_name, page_content, published, created_by, created_date, modified_by, modified_date) VALUES (?)";

    const pageDetails = [
    request.body.pageURL,
    request.body.pageTitle,
    request.body.pageBackground,
    request.body.pageContent.value,
    request.body.isPublished,
    request.body.createdBy,
    request.body.createdDateTime,
    request.body.modifiedBy,
    request.body.modifiedDateTime,
  ];
  DatastoreConnection.query(SQLQuery, [pageDetails], (error, result) => {
    if (error) {
      console.log("Create page error: " + error + "; result: " + result);
      return response.json({
        Status: false,
        Error: "Create page failed.",
      });
    }
    return response.json({ Status: true });
  });
};
export const updatePageAdminAccess = (request, response) => {
  const id = request.params.id;
  const pageDetails = [
    request.body.pageURL,
    request.body.pageTitle,
    request.body.pageBackground,
    request.body.pageContent.value,
    request.body.modifiedBy,
    request.body.modifiedDateTime,
    id,
  ];  
  const SQLQuery =
    "UPDATE pages \
      SET url = COALESCE(?, url), \
        page_title = COALESCE(?, page_title), \
        page_background_image_name = COALESCE(?, page_background_image_name), \
        page_content = COALESCE(?, page_content), \
        modified_by = COALESCE(?, modified_by), \
        modified_date = COALESCE(?, modified_date) \
      WHERE id = ?";
  DatastoreConnection.query(SQLQuery, pageDetails, (error, result) => {
    if (error) {
      console.log("Update page error: " + error + "; result: " + result);
      return response.json({
        Status: false,
        Error: "Update page failed.",
      });
    }
    return response.json({ Status: true });
  });
};

export const deletePageAdminAccess = (request, response) => {
  const id = request.params.id;
  const SQLQuery = "DELETE FROM pages WHERE id = ?";
  DatastoreConnection.query(SQLQuery, [id], (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Delete page failed.",
      });
    return response.json({ Status: true, Result: result });
  }
  );
};

export const uploadFileAdminAccess = (request, response, next) => {
  const fieldName = request.params.fieldName;
  if (GALLERY_FIELDS.includes(fieldName)) return uploadGalleryImage(request, response);

  FileUpload.single(fieldName)(request, response, (error) => {
    if (error) {
      console.log("File upload failed: " + error);

      return response.status(500).json({ Error: "File upload failed." });
    }

    if (request.file == null) {
      return response.status(400).json({ Error: "File name not found." });
    }

    return response.status(200).json(request.file.filename);
  });
};

//Member Products

export const getMemberProductsAdminAccess = (request, response) => {
  const eventURL = request.params.event_url;

  if (eventURL) {
    const SQLQuery = "SELECT *, DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date FROM member_products WHERE event_url = ? AND active = TRUE ORDER BY id";

    DatastoreConnection.query(SQLQuery, [eventURL], (error, result) => {
      if (error) {
        console.log(
          "Get member products error: " + error + "; result: " + result
        );
        return response.json({
          Status: false,
          Error: "Get member products failed.",
        });
      }

      return response.json({ Status: true, Result: result });
    });
  }
};

export const createMemberProductsAdminAccess = async (request, response) => {
  const products = Array.isArray(request.body) ? request.body : [request.body];
  if (!products.length) return response.json({ Status: true, ProductsCreated: 0 });
  if (!products[0]?.eventURL || products.some((product) => product?.eventURL !== products[0].eventURL)) {
    return response.status(400).json({ Status: false, Error: "Products must belong to one event." });
  }
  request.params.event_url = products[0].eventURL;
  request.body = products;
  return updateMemberProductsByEventAdminAccess(request, response);
};

export const updateMemberProductsByEventAdminAccess = async (request, response) => {
  // A dedicated connection prevents interleaving unrelated requests in this transaction.
  const connection = createDatastoreConnection().promise();
  try {
    const expectedVersion = request.get("X-Product-Version");
    if (!/^[1-9]\d*$/.test(expectedVersion || "")) {
      return response.status(400).json({ Status: false, Error: "Product collection version is required. Reopen the event." });
    }
    const saved = await replaceMemberProducts(connection, request.params.event_url, request.body, expectedVersion,
      { allowPartial: request.get("X-Product-Save-Mode") === "draft" });
    return response.json({ Status: true, ProductsUpdated: saved.products.length, Result: saved });
  } catch (error) {
    console.error("Update member products failed:", error.code || error.message);
    return response.status(error.status || 400).json({
      Status: false,
      Error: error.status ? error.message : "Member products were not saved. Check product fields and try again.",
    });
  } finally {
    await connection.end();
  }
};

export const deleteMemberProductsByEventAdminAccess = (
  request,
  response,
  callback = null
) => {
  const eventURL = request.params.event_url;

  const SQLQuery = "UPDATE member_products SET active=FALSE, version=version+1 WHERE event_url = ?";

  DatastoreConnection.query(SQLQuery, [eventURL], (error, result) => {
    if (error) {
      const errorResponse = {
        Status: false,
        Error: "Delete member products failed.",
      };

      if (callback) {
        return callback(error, null);
      }
      return response.json(errorResponse);
    }

    const successResponse = { Status: true, Result: result };

    if (callback) {
      return callback(null, successResponse);
    }
    return response.json(successResponse);
  });
};

export const deleteMemberProductByIdAdminAccess = (request, response) => {
  const id = request.params.id;

  const SQLQuery = "UPDATE member_products SET active=FALSE, version=version+1 WHERE id = ?";

  DatastoreConnection.query(SQLQuery, [id], (error, result) => {
    if (error)
      return response.json({
        Status: false,
        Error: "Delete member product failed.",
      });
    return response.json({ Status: true, Result: result });
  });
};

//Admin Logout

export const logoutAdminAccess = (request, response) => {
  response.clearCookie("loginToken");
  return response.json({ Status: true });
};
