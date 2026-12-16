// Writes docs/openapi.json from the zod schemas: `npm run openapi`.
import { writeFileSync } from "node:fs";

import { openApiDocument } from "../lib/openapi";

writeFileSync("docs/openapi.json", `${JSON.stringify(openApiDocument, null, 2)}\n`);
console.log("Wrote docs/openapi.json");
