import { cents, dollars, integer, CommerceError } from "./CommerceMoney.js";

function validateProducts(products, member, { allowPartial = false } = {}) {
  if (!Array.isArray(products) || products.length > 100) throw new CommerceError(400, "Products must be a list of at most 100 product details.");
  const ids = new Set();
  return products.map((product) => {
    if (!product || typeof product !== "object" || Array.isArray(product)) throw new CommerceError(400, "Product details are required.");
    product = { ...product };
    const missing = (value) => value == null || (typeof value === "string" && !value.trim());
    for (const [key, limit] of Object.entries({ productName: 512, productType: 256, ...(member ? { productTarget: 128 } : {}) })) {
      if ((allowPartial || key === "productTarget") && missing(product[key])) {
        product[key] = null;
        continue;
      }
      if (typeof product[key] !== "string" || !product[key].trim() || [...product[key]].length > limit) {
        throw new CommerceError(400, `Complete ${key} (at most ${limit} characters).`);
      }
    }
    if (allowPartial && missing(product.eventDate)) product.eventDate = null;
    else {
      const date = new Date(`${product.eventDate}T00:00:00Z`);
      if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(product.eventDate) || !Number.isFinite(date.getTime()) ||
          date.toISOString().slice(0, 10) !== product.eventDate) throw new CommerceError(400, "Product event date is invalid.");
    }
    if (product.productImage != null && (typeof product.productImage !== "string" ||
        product.productImage.length > 128 || /[\\/\x00-\x1f]/.test(product.productImage))) {
      throw new CommerceError(400, "Product image must be an uploaded filename.");
    }
    if (product.productId != null) {
      integer(product.productId, "Product ID");
      integer(product.version, "Product version");
      if (ids.has(product.productId)) throw new CommerceError(400, "Duplicate product ID.");
      ids.add(product.productId);
    }
    return { ...product, productPrice: allowPartial && missing(product.productPrice) ? null : dollars(cents(product.productPrice)),
      productInventory: allowPartial && missing(product.productInventory) ? null : integer(product.productInventory, "Inventory", 0, 2147483647) };
  });
}

export const validateMemberProducts = (products, options) => validateProducts(products, true, options);
export const validateNonMemberProducts = (products, options) => validateProducts(products, false, options);
