import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // n8n/src runs inside an n8n Code node (top-level return, $env globals)
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "n8n/src/**", "brag-output/**"]),
]);
