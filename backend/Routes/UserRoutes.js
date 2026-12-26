import Express from "express";
import {
  createAccountUserAccess,
  loginUserAccess,
  viewEventUserAccess,
  viewPageUserAccess,
} from "../Controllers/UserAccess.js";
import {
  generatePasswordCode,
  resetAccountPassword,
  verifyPasswordCode,
} from "../Controllers/AccountAccess.js";
import { createDatastoreConnection } from "../Utilities/Datastore.js";
import { createPublicMainMenuRouter } from "./MainMenuRoutes.js";

export function createUserRouter(google) {
  const router = Express.Router();
  router.use("/google", google);
  router.use(Express.json());
  router.use("/mainMenu", createPublicMainMenuRouter(() => createDatastoreConnection().promise()));
  router.get("/events/:event_url", viewEventUserAccess);
  router.get("/pages/:page_url", viewPageUserAccess);
  router.post("/createAccount", createAccountUserAccess);
  router.post("/requestPasswordReset", generatePasswordCode);
  router.post("/verifyPasswordCode", verifyPasswordCode);
  router.post("/resetPassword", resetAccountPassword);
  router.post("/", loginUserAccess);
  return router;
}
