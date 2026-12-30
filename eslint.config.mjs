import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const coreRestrictedImports = [
  "app",
  "app/**",
  "@/app",
  "@/app/**",
  "lib",
  "lib/**",
  "@/lib",
  "@/lib/**",
  "**/app",
  "**/app/**",
  "**/lib",
  "**/lib/**",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
  ]),
  {
    files: ["core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: coreRestrictedImports,
              message: "core/ is pure: it must not import from app/ or lib/.",
            },
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message: "core/ is pure: no network calls. Pass data in.",
        },
        {
          name: "process",
          message: "core/ is pure: do not read process.env. Pass config in.",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "Date",
          property: "now",
          message: "core/ is pure: pass time in instead of Date.now().",
        },
        {
          object: "Math",
          property: "random",
          message: "core/ is pure: pass a seed/random source in instead of Math.random().",
        },
        {
          object: "process",
          property: "env",
          message: "core/ is pure: do not read process.env. Pass config in.",
        },
      ],
    },
  },
]);

export default eslintConfig;
