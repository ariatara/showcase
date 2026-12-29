import { Buffer } from "node:buffer";
import { deflateSync } from "node:zlib";

export function imageBytes(width = 800, height = 600, color = [34, 125, 160]) {
  function chunk(type, data) {
    const content = Buffer.concat([Buffer.from(type), data]);
    let crc = 0xffffffff;
    for (const byte of content) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([size, content, checksum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = y * (width * 3 + 1) + 1 + x * 3;
      color.forEach((value, index) => { pixels[offset + index] = (value + Math.floor(x / width * 35)) % 256; });
    }
  }
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

export function selectedImage(name = "selected.png") {
  return { name, mimeType: "image/png", buffer: imageBytes(40, 30) };
}

export async function galleryFixture(page, { upper = 3, lower = 3 } = {}) {
  await page.route(/^https:\/\/(?:fonts\.(?:googleapis|gstatic)\.com|use\.fontawesome\.com)\//,
    (route) => route.abort());
  const paths = (hub, count) => Array.from({ length: count }, (_, index) => `${hub}_${index + 1}.png`);
  const state = {
    row: {
      id: 7, page_title: "Gallery Event", url: "gallery_event", event_title: "Gallery Event",
      start_date: "2026-04-01", start_time: "10:00:00", end_date: "2026-04-02", end_time: "17:00:00",
      venue_address: "Event Hall", map_link: "#", banner_background_image_name: "banner.png",
      upper_hub_background_image_name: "", lower_hub_background_image_name: "",
      upper_hub_content: "Upper hub text", lower_hub_content: "Lower hub text",
      upper_hub_event_image_names: paths("upper", upper).join(",") || null,
      lower_hub_event_image_names: paths("lower", lower).join(",") || null,
      published: 1, view_template: "classic", products_version: 1, non_member_products_version: 1,
    },
    writes: [], uploadAttempts: [], uploadNames: [], failUploads: new Set(), failSave: false, uploadGate: null,
    nonMemberProducts: [], nonMemberWrites: [], failNonMemberSave: false, failNonMemberLoad: false,
  };
  await page.addInitScript(() => {
    sessionStorage.setItem("loginSession", JSON.stringify({
      expiry: Math.floor(Date.now() / 1000) + 3600, roles: ["Administrator"],
    }));
  });
  const images = {
    default: imageBytes(), lower: imageBytes(800, 600, [173, 75, 40]),
    portrait: imageBytes(240, 480), small: imageBytes(8, 8),
  };
  await page.route("http://localhost:3000/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (method === "OPTIONS") return route.fulfill({
      status: 204, headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:5174",
        "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,x-product-version,x-product-save-mode,x-commerce-csrf",
        "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS" },
    });
    if (path.startsWith("/Uploads/")) {
      if (path === "/Uploads/" || path.includes("broken")) return route.fulfill({ status: 404, body: "Image not found" });
      const kind = ["portrait", "small", "lower"].find((key) => path.includes(key)) || "default";
      return route.fulfill({ contentType: "image/png", body: images[kind] });
    }
    if (path === "/user/google/config" && route.request().method() === "GET") {
      return route.fulfill({ json: { enabled: false } });
    }
    if (path === "/user/mainMenu") return route.fulfill({ json: { Status: true, Result: [
      { title: "Charter", children: [] },
      { title: "Membership", children: [
        { label: "Membership Benefits", pageUrl: null },
        { label: "Become A Member", pageUrl: null },
        { label: "Membership Agreement", pageUrl: null },
        { label: "Membership FAQ", pageUrl: null },
      ] },
      { title: "Events", children: [
        { label: "Event Calendar", pageUrl: null },
        { label: "Summer Picnic", pageUrl: null },
        { label: "Event FAQ", pageUrl: null },
      ] },
      { title: "Youth of Uttoron (YOU)", children: [
        { label: "Event Calendar", pageUrl: null },
        { label: "Bangla School", pageUrl: null },
        { label: "Submit Program Ideas", pageUrl: null },
        { label: "YOU FAQ", pageUrl: null },
      ] },
      { title: "Resources", children: [
        { label: "New To Seattle", pageUrl: null },
        { label: "Publications", pageUrl: null },
        { label: "Cultural Program Policy", pageUrl: null },
        { label: "Communication FAQ", pageUrl: null },
      ] },
      { title: "Fund Raising", children: [
        { label: "Sponsor Events", pageUrl: null },
        { label: "Donate to Uttoron", pageUrl: null },
      ] },
      { title: "About Us", children: [
        { label: "Contact Us", pageUrl: null },
        { label: "Organization", pageUrl: null },
        { label: "Constitution", pageUrl: null },
        { label: "By-Laws", pageUrl: null },
        { label: "Amendments", pageUrl: null },
        { label: "Past Executive Committees", pageUrl: null },
      ] },
    ] } });
    if (path.startsWith("/auth/upload/")) {
      const field = path.split("/").at(-1);
      state.uploadAttempts.push(field);
      state.uploadNames.push(/filename="([^"]+)"/.exec(route.request().postDataBuffer().toString())[1]);
      const attempt = state.uploadAttempts.length;
      if (state.uploadGate) await state.uploadGate;
      if (state.failUploads.has(attempt)) {
        return route.fulfill({ status: 503, json: { Status: false, Error: "Upload temporarily unavailable." } });
      }
      return route.fulfill({ json: `${field}_${attempt}.png` });
    }
    if (/^\/auth\/events(?:\/\d+)?$/.test(path) && ["POST", "PUT"].includes(method)) {
      const payload = route.request().postDataJSON();
      state.writes.push({ method, payload });
      if (state.failSave) return route.fulfill({ status: 500, json: { Status: false, Error: "Event save unavailable." } });
      const columns = {
        viewTemplate: "view_template",
        pageTitle: "page_title", eventTitle: "event_title", eventURL: "url",
        upperHubEventImages: "upper_hub_event_image_names", lowerHubEventImages: "lower_hub_event_image_names",
        upperHubBackground: "upper_hub_background_image_name", lowerHubBackground: "lower_hub_background_image_name",
        upperHubContent: "upper_hub_content", lowerHubContent: "lower_hub_content",
      };
      for (const [field, column] of Object.entries(columns)) {
        if (Object.hasOwn(payload, field)) state.row[column] = payload[field];
      }
      state.row.published = Number(payload.isPublished);
      return route.fulfill({ json: { Status: true, Result: { id: 7, url: state.row.url } } });
    }
    if (path.startsWith("/user/events/") && !state.row.published) {
      return route.fulfill({ status: 404, json: { Status: false, Error: "Event not found." } });
    }
    if (path.startsWith("/user/events/") && path.endsWith("/non-member-products")) {
      return route.fulfill({ json: { Status: true, Result: { products: state.nonMemberProducts.map((product) => ({
        id: product.id, name: product.name, image_name: product.image_name, available: product.inventory,
        unit_cents: Math.round(Number(product.price) * 100), event_date: product.event_date,
      })), next: null } } });
    }
    if (path.startsWith("/user/events/") || path.startsWith("/auth/events/url/")) {
      return route.fulfill({ json: { Status: true, Result: [state.row] } });
    }
    if (path === "/auth/events") return route.fulfill({ json: { Status: true, Result: [state.row] } });
    if (path === "/account/commerce/context" || /^\/account\/commerce\/events\/[^/]+\/products$/.test(path)) {
      return route.fulfill({ status: 401, json: { Status: false, Error: "Sign in to purchase." } });
    }
    if (path.startsWith("/auth/nonMemberProducts/")) {
      if (method === "GET") {
        if (state.failNonMemberLoad) return route.fulfill({ status: 500, json: { Status: false, Error: "Non-member products unavailable." } });
        return route.fulfill({ json: { Status: true, Result: state.nonMemberProducts, Version: state.row.non_member_products_version } });
      }
      if (method !== "PUT") throw new Error(`Unexpected non-member method: ${method}`);
      const products = route.request().postDataJSON();
      const version = Number(route.request().headers()["x-product-version"]);
      state.nonMemberWrites.push({ products, version });
      if (state.failNonMemberSave || version !== state.row.non_member_products_version) {
        return route.fulfill({ status: 409, json: { Status: false, Error: "Non-member products changed. Reopen the event." } });
      }
      const saved = products.map((product, index) => ({ ...product, productId: product.productId ?? 201 + index,
        version: (product.version ?? 0) + 1 }));
      state.nonMemberProducts = saved.map((product) => ({ id: product.productId, version: product.version,
        name: product.productName || null, type: product.productType || null, image_name: product.productImage,
        price: product.productPrice === "" ? null : product.productPrice, inventory: product.productInventory === "" ? null : product.productInventory,
        event_date: product.eventDate || null }));
      state.row.non_member_products_version++;
      return route.fulfill({ json: { Status: true, Result: { products: saved, version: state.row.non_member_products_version } } });
    }
    if (path.startsWith("/auth/memberProducts") && method === "PUT") {
      state.row.products_version++;
      return route.fulfill({ json: { Status: true, Result: { products: [], version: state.row.products_version } } });
    }
    if (["/auth/productTypes", "/auth/membershipCategories"].includes(path) || path.startsWith("/auth/memberProducts")) {
      return route.fulfill({ json: { Status: true, Result: [] } });
    }
    if (path.startsWith("/account/accountDetails/")) {
      const account_email = path.slice("/account/accountDetails/".length);
      return route.fulfill({ json: { Status: true, Result: [{ first_name: "Test", last_name: "Buyer", account_email }] } });
    }
    throw new Error(`Unexpected gallery fixture API request: ${method} ${path}`);
  });
  return state;
}
