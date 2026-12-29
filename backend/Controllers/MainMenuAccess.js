import { MainMenuError } from "../Utilities/MainMenuValidation.js";

function sendFailure(response, error, action) {
  if (error instanceof MainMenuError) {
    return response.status(error.status).json({ Status: false, Error: error.message });
  }
  console.error(`Main menu ${action} failed:`, error?.code || error?.message || error);
  if (error?.code === "ER_NO_SUCH_TABLE" || error?.code === "ER_BAD_FIELD_ERROR") {
    return response.status(503).json({
      Status: false,
      Error: "Main menu storage is not available. Check that database migrations 031 and 032 have been applied.",
    });
  }
  return response.status(500).json({
    Status: false,
    Error: `${action} main menu failed. Please try again.`,
  });
}

export function createMainMenuHandlers(store) {
  if (!store || typeof store.getAdminMenu !== "function" ||
      typeof store.getPublicMenu !== "function" || typeof store.saveMenu !== "function") {
    throw new TypeError("Main menu handlers require a complete store.");
  }

  async function getAdminMenu(request, response) {
    try {
      return response.json({ Status: true, Result: await store.getAdminMenu() });
    } catch (error) {
      return sendFailure(response, error, "Get");
    }
  }

  async function getPublicMenu(request, response) {
    try {
      return response.json({ Status: true, Result: await store.getPublicMenu() });
    } catch (error) {
      return sendFailure(response, error, "Get");
    }
  }

  async function saveMenu(request, response) {
    try {
      return response.json({ Status: true, Result: await store.saveMenu(request.body) });
    } catch (error) {
      return sendFailure(response, error, "Save");
    }
  }

  return { getAdminMenu, getPublicMenu, saveMenu };
}
