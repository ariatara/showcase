export const MAX_MENU_LABEL_LENGTH = 128;
export const MAX_MENU_ENTRIES = 120;
export const MAX_MENU_VERSION = 0xffffffff;

export class MainMenuError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "MainMenuError";
    this.status = status;
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOnlyKeys(value, allowedKeys) {
  return Object.keys(value).every((key) => allowedKeys.includes(key));
}

function menuLabel(value, description) {
  if (typeof value !== "string") {
    throw new MainMenuError(400, `${description} must be text.`);
  }
  const label = value.trim();
  if (!label || [...label].length > MAX_MENU_LABEL_LENGTH || /[\u0000-\u001f\u007f]/u.test(label)) {
    throw new MainMenuError(400, `${description} must be between 1 and ${MAX_MENU_LABEL_LENGTH} characters.`);
  }
  return label;
}

function pageTarget(entry) {
  const { pageId = null, unavailablePageTitle } = entry;
  if (pageId !== null && (!Number.isSafeInteger(pageId) || pageId < 1 || pageId > 2147483647)) {
    throw new MainMenuError(400, "Menu page targets must be valid published page IDs.");
  }
  if (unavailablePageTitle == null) return { pageId };
  if (pageId !== null || typeof unavailablePageTitle !== "string") {
    throw new MainMenuError(400, "Unavailable page details are only valid for a missing page target.");
  }
  const title = unavailablePageTitle.trim();
  if (!title || [...title].length > 64 || /[\u0000-\u001f\u007f]/u.test(title)) {
    throw new MainMenuError(400, "Unavailable page titles must be between 1 and 64 characters.");
  }
  return { pageId, unavailablePageTitle: title };
}

export function validateMenuPayload(payload) {
  if (!isRecord(payload) || !hasOnlyKeys(payload, ["version", "items"]) ||
      !Number.isSafeInteger(payload.version) || payload.version < 1 || payload.version > MAX_MENU_VERSION) {
    throw new MainMenuError(400, "A valid menu version and item list are required.");
  }
  if (!Array.isArray(payload.items)) {
    throw new MainMenuError(400, "Menu items must be a list.");
  }

  let entryCount = payload.items.length;
  if (entryCount > MAX_MENU_ENTRIES) {
    throw new MainMenuError(400, `A menu can contain at most ${MAX_MENU_ENTRIES} entries.`);
  }

  const items = payload.items.map((item) => {
    if (!isRecord(item) || !hasOnlyKeys(item, ["title", "children", "pageId", "unavailablePageTitle"]) ||
        !Array.isArray(item.children)) {
      throw new MainMenuError(400, "Each menu item must have a title and one-level submenu list.");
    }

    entryCount += item.children.length;
    if (entryCount > MAX_MENU_ENTRIES) {
      throw new MainMenuError(400, `A menu can contain at most ${MAX_MENU_ENTRIES} entries.`);
    }

    const title = menuLabel(item.title, "Menu title");
    const children = item.children.map((child) => {
      if (!isRecord(child) || !hasOnlyKeys(child, ["label", "pageId", "unavailablePageTitle"]) ||
          !Object.hasOwn(child, "label") || !Object.hasOwn(child, "pageId")) {
        throw new MainMenuError(400, "Each submenu item must have a label and a page target.");
      }

      return { label: menuLabel(child.label, "Submenu label"), ...pageTarget(child) };
    });

    return { title, ...pageTarget(item), children };
  });

  return { version: payload.version, items };
}
