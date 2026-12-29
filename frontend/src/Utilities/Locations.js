const apiOrigin = import.meta.env?.VITE_API_ORIGIN?.replace(/\/$/, "") || "http://localhost:3000";

export function ServerLocation(relativePath) {
  return apiOrigin + (relativePath.startsWith("/") ? relativePath : "/" + relativePath);
}
