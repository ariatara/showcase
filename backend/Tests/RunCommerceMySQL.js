import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// Opt-in runner: inherit the application connection settings, never its database.
const log = console.log;
let options;
try {
  console.log = () => undefined;
  const { default: connection } = await import("../Utilities/Datastore.js");
  options = { ...connection.config };
  await new Promise((resolve, reject) => connection.end((error) => error ? reject(error) : resolve()));
} finally { console.log = log; }
const files = process.argv.slice(2);
if (!files.length || files.some((file) => !/^[A-Za-z]+\.(integration|test)\.js$/.test(file))) {
  throw new Error("Supply backend test filenames to run against disposable databases.");
}
const child = spawn(process.execPath, ["--test", ...files.map((file) => `Tests\\${file}`)], {
  cwd: fileURLToPath(new URL("../", import.meta.url)), stdio: "inherit",
  env: { ...process.env, EVENT_TEST_MYSQL: "1", NON_MEMBER_PRODUCTS_TEST_MYSQL: "1",
    MYSQL_TEST_HOST: options.host, MYSQL_TEST_PORT: String(options.port), MYSQL_TEST_USER: options.user,
    MYSQL_TEST_PASSWORD: options.password || "" },
});
child.on("error", (error) => { console.error("Unable to start commerce integration tests:", error.message); process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
