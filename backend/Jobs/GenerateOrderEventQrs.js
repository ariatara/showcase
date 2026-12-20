import "dotenv/config";
import DatastoreConnection, { createDatastoreConnection } from "../Utilities/Datastore.js";
import { CommerceStore } from "../Utilities/CommerceStore.js";
import { generateOrderEventQrs, qrCounts, retryFailed } from "../Utilities/OrderEventQr.js";

const [command = "run", limit = 50, batches = 1] = process.argv.slice(2);
try {
  await new Promise((resolve, reject) => DatastoreConnection.end((error) => error ? reject(error) : resolve()));
  const store = new CommerceStore(() => createDatastoreConnection().promise());
  if (command === "counts") {
    console.log(JSON.stringify(await qrCounts(store)));
  } else if (command === "retry") {
    console.log(JSON.stringify({ requeued: await retryFailed(store, limit) }));
  } else if (command === "run") {
    const result = await generateOrderEventQrs(store, { limit, batches });
    console.log(JSON.stringify(result));
    if (result.errors) process.exitCode = 1;
  } else {
    console.error("Usage: npm run orders:qr -- run [size] [batches] | counts | retry [size]");
    process.exitCode = 1;
  }
} catch (error) {
  console.error("Event QR job failed:", error.status === 400 ? error.message : "Check the database and order schema.");
  process.exitCode = 1;
}
