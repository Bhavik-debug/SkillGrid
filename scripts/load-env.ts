// Import this first in a long-running script: other modules read process.env as they load.
// Values that are already set win over .env, as they do in Next.js.

import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
