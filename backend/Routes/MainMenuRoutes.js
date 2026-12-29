import Express from "express";
import { createMainMenuHandlers } from "../Controllers/MainMenuAccess.js";
import { ROLES } from "../Configurations/Roles.js";
import AuthenticateToken from "../Middlewares/TokenValidation.js";
import AuthorizeRoles from "../Middlewares/RoleAuthorization.js";
import { createMainMenuStore } from "../Utilities/MainMenuStore.js";

export function createAdminMainMenuRouter(connectionFactory) {
  const router = Express.Router();
  const store = createMainMenuStore(connectionFactory);
  const handlers = createMainMenuHandlers(store);
  router.get("/", AuthenticateToken, AuthorizeRoles(ROLES.ADMINISTRATOR), handlers.getAdminMenu);
  router.put("/", AuthenticateToken, AuthorizeRoles(ROLES.ADMINISTRATOR), handlers.saveMenu);
  return router;
}

export function createPublicMainMenuRouter(connectionFactory) {
  const router = Express.Router();
  const store = createMainMenuStore(connectionFactory);
  const handlers = createMainMenuHandlers(store);
  router.get("/", handlers.getPublicMenu);
  return router;
}
