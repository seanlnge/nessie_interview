// Runs the built bundle, since tsx can't load the .sql import.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const bundle = pathToFileURL(resolve(import.meta.dirname, "../dist/index.mjs")).href;
const { handler } = (await import(bundle)) as { handler: () => Promise<unknown> };

try {
  await handler();
  process.exit(0);
} catch {
  process.exit(1);
}
