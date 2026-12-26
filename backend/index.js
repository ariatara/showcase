import Express from "express";
import Cors from "cors";
import CookieParser from "cookie-parser";
import DotEnv from "dotenv";
import Morgan from "morgan";
import AdminRouter from "./Routes/AdminRoutes.js";
import { createAccountRouter } from "./Routes/AccountRoutes.js";
import { createUserRouter } from "./Routes/UserRoutes.js";
import { googleConfig } from "./Configurations/Google.js";
import { googleRouters } from "./Routes/GoogleRoutes.js";
import VerifyRole from "./Middlewares/RoleVerification.js";
import { PublicDirectory } from "./Utilities/FileUpload.js";
import { createDatastoreConnection } from "./Utilities/Datastore.js";
import { CommerceStore } from "./Utilities/CommerceStore.js";
import { OrderService } from "./Utilities/OrderService.js";
import { PayPalClient } from "./Services/PayPalClient.js";
import { commerceConfig } from "./Configurations/Commerce.js";
import { commerceRouters } from "./Routes/CommerceRoutes.js";

DotEnv.config();

const adminRouteVersion = process.env.ADMIN_API_VERSION;
const accountRouteVersion = process.env.ACCOUNT_ROUTE_VERSION;
const memberRouteVersion = process.env.MEMBER_ROUTE_VERSION;
const userRouteVersion = process.env.USER_ROUTE_VERSION;

const Server = Express();
const commerce = commerceConfig(process.env, { simulatedPayments: process.argv.includes("--dev") });
const store = new CommerceStore(() => createDatastoreConnection().promise());
const google = googleRouters(store, googleConfig(process.env, commerce.origin));
const commerceRoutes = commerceRouters(store, new OrderService(store, new PayPalClient(commerce)), commerce);

Server.use(
  Cors({
    origin: [commerce.origin],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    credentials: true,
  })
);
Server.use(CookieParser());
Server.use(Morgan("tiny"));
Server.use("/account/commerce", Express.json({ limit: "32kb" }), commerceRoutes.member);
Server.use("/auth/commerce", Express.json({ limit: "32kb" }), commerceRoutes.admin);
Server.use("/payments", Express.json({ limit: "256kb" }), commerceRoutes.payments);
const mainMenuJsonParser = Express.json({ limit: "100kb" });
Server.use(["/auth/mainMenu", "/user/mainMenu"], (request, response, next) => {
  mainMenuJsonParser(request, response, (error) => {
    if (!error) return next();
    const oversized = error.status === 413;
    return response.status(oversized ? 413 : 400).json({
      Status: false,
      Error: oversized ? "Main menu request exceeds the allowed size." : "Invalid JSON request body.",
    });
  });
});

Server.use("/user", commerceRoutes.publicProducts, createUserRouter(google.public));
Server.use("/auth", Express.json(), AdminRouter);
Server.use("/account", createAccountRouter(store, commerce, google.account));
Server.use(Express.static(PublicDirectory));

Server.get("/verifyRole/:account_role", VerifyRole, (request, response) => {
  return response.status(200).json({ Status: true });
});

Server.listen(3000, commerce.simulatedPayments ? "localhost" : undefined, () => {
  if (commerce.simulatedPayments) console.log("Local development: payments are simulated. No money will be charged.");
  console.log("Server is running.");
});
