import { GALLERY_FIELDS, parseEventImagePaths, serializeEventImagePaths } from "./EventImages.js";
import { DEFAULT_EVENT_TEMPLATE, EVENT_TEMPLATES } from "./EventTemplates.js";

const fieldColumns = {
  viewTemplate: "view_template",
  pageTitle: "page_title", eventURL: "url", eventTitle: "event_title",
  startDate: "start_date", startTime: "start_time", endDate: "end_date",
  endTime: "end_time", venueAddress: "venue_address", mapLink: "map_link",
  bannerBackground: "banner_background_image_name",
  upperHubContent: "upper_hub_content", upperHubBackground: "upper_hub_background_image_name",
  upperHubEventImages: "upper_hub_event_image_names", lowerHubContent: "lower_hub_content",
  lowerHubBackground: "lower_hub_background_image_name", lowerHubEventImages: "lower_hub_event_image_names",
  createdBy: "created_by", modifiedBy: "modified_by",
};

const requiredFields = {
  pageTitle: "Page title", eventURL: "URL", eventTitle: "Event title",
  startDate: "Start date", startTime: "Start time", endDate: "End date",
  endTime: "End time", venueAddress: "Venue", bannerBackground: "Banner background image",
};

export function prepareEventPayload(details) {
  const payload = {};
  for (const key of Object.keys(fieldColumns)) {
    let value = details[key];
    if (key === "viewTemplate") {
      if (!Object.hasOwn(details, key)) continue;
      if (!EVENT_TEMPLATES.some((template) => template.id === value)) {
        throw new Error("Select an available Event View template.");
      }
    }
    if (GALLERY_FIELDS.includes(key)) {
      if (Object.hasOwn(details, key)) {
        payload[key] = serializeEventImagePaths(Array.isArray(value) ? value : parseEventImagePaths(value));
      }
      continue;
    }
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      value = value.join(",");
    }
    payload[key] = typeof value === "string" ? value.trim() || null : null;
  }
  payload.eventURL = (payload.pageTitle || "").replace(/ /g, "_").toLocaleLowerCase();
  payload.isPublished = details.isPublished === true || details.isPublished === 1;
  return payload;
}

export function missingEventFields(payload) {
  const keys = payload.isPublished ? Object.keys(requiredFields) : ["pageTitle", "eventURL"];
  return keys.filter((key) => typeof payload[key] !== "string" || !payload[key].trim())
    .map((key) => requiredFields[key]);
}

export function eventFromRow(row) {
  const details = { eventId: row.id, productsVersion: row.products_version ?? 1,
    nonMemberProductsVersion: row.non_member_products_version ?? 1, isPublished: row.published === true || row.published === 1 };
  for (const [key, column] of Object.entries(fieldColumns)) {
    details[key] = row[column] ?? (key === "viewTemplate" ? DEFAULT_EVENT_TEMPLATE : "");
  }
  details.startDate = details.startDate.slice(0, 10);
  details.endDate = details.endDate.slice(0, 10);
  return details;
}

export function productValidationErrors(products, { requiresTarget = true, allowPartial = false } = {}) {
  if (!Array.isArray(products)) return ["Products have not loaded. Wait for loading to finish, or reload the event if loading failed."];
  const errors = [];
  const missing = (value) => value == null || (typeof value === "string" && !value.trim());
  products.forEach((product, index) => {
    const report = (message) => errors.push(`Product ${index + 1}: ${message}`);
    if (!product || typeof product !== "object" || Array.isArray(product)) {
      report("Product details are invalid. Reload the event before saving.");
      return;
    }
    const textFields = { productName: "Product Name", productType: "Product Type",
      ...(requiresTarget ? { productTarget: "Product Target" } : {}) };
    for (const [key, label] of Object.entries(textFields)) {
      if (!((allowPartial || key === "productTarget") && missing(product[key])) && (typeof product[key] !== "string" || !product[key].trim())) {
        report(`${label} must be completed.`);
      }
    }
    if (!(allowPartial && missing(product.productPrice)) &&
        (!/^\d{1,10}(\.\d{1,2})?$/.test(String(product.productPrice)) || Number(product.productPrice) < 0)) {
      report(`Product Price must be zero or more with at most two decimal places.${allowPartial ? " Leave it blank to save an unfinished row." : ""}`);
    }
    if (!(allowPartial && missing(product.productInventory)) && (missing(product.productInventory) ||
        !Number.isInteger(Number(product.productInventory)) || Number(product.productInventory) < 0)) {
      report("Product Inventory must be a whole number of zero or more.");
    }
    if (product.productId != null && (!Number.isSafeInteger(product.productId) || product.productId <= 0 ||
        !Number.isSafeInteger(product.version) || product.version <= 0)) {
      report("The saved product ID or version is invalid. Reload the event before saving.");
    }
    if (!(allowPartial && missing(product.eventDate))) {
      const date = typeof product.eventDate === "string" ? new Date(`${product.eventDate}T00:00:00Z`) : new Date(NaN);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== product.eventDate) {
        report("Event Date must be a valid calendar date.");
      }
    }
    if (product.productImage != null && typeof product.productImage !== "string") {
      report("Product Image must be uploaded; upload the selected image or clear the file selection before saving.");
    }
  });
  return errors;
}

export function completeProducts(products, options) {
  return productValidationErrors(products, options).length === 0;
}
