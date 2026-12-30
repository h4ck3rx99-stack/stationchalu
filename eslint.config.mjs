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
  "node:*",
  "fs",
  "fs/promises",
  "http",
  "https",
  "http2",
  "net",
  "tls",
  "dns",
  "dgram",
  "child_process",
  "worker_threads",
  "cluster",
  "process",
  "path",
  "os",
  "vm",
  "module",
  "crypto",
  "stream",
  "timers",
  "timers/promises",
  "zlib",
  "buffer",
  "events",
  "url",
  "util",
  "assert",
  "readline",
  "repl",
  "inspector",
  "v8",
  "perf_hooks",
  "async_hooks",
  "diagnostics_channel",
  "trace_events",
  "wasi",
  "querystring",
  "string_decoder",
  "punycode",
];

const forbiddenGlobals = [
  ["globalThis", "core/ is pure: no globalThis."],
  ["window", "core/ is pure: no browser globals."],
  ["self", "core/ is pure: no browser/worker globals."],
  ["global", "core/ is pure: no global object."],
  ["process", "core/ is pure: do not read process.env. Pass config in."],
  ["fetch", "core/ is pure: no network calls. Pass data in."],
  ["XMLHttpRequest", "core/ is pure: no network calls."],
  ["WebSocket", "core/ is pure: no network calls."],
  ["setTimeout", "core/ is pure: timers are not allowed."],
  ["setInterval", "core/ is pure: timers are not allowed."],
  ["setImmediate", "core/ is pure: timers are not allowed."],
  ["clearTimeout", "core/ is pure: timers are not allowed."],
  ["clearInterval", "core/ is pure: timers are not allowed."],
  ["clearImmediate", "core/ is pure: timers are not allowed."],
  ["performance", "core/ is pure: no clock/perf globals."],
  ["crypto", "core/ is pure: pass a seeded random source in."],
  ["require", "core/ is pure: no require."],
  ["eval", "core/ is pure: no eval."],
  ["Function", "core/ is pure: no Function constructor."],
].map(([name, message]) => ({ name, message }));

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
              message: "core/ is pure: only relative imports inside core/ are allowed.",
            },
          ],
        },
      ],
      "no-restricted-globals": ["error", ...forbiddenGlobals],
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
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression",
          message: "core/ is pure: dynamic import() is not allowed.",
        },
        {
          selector: "CallExpression[callee.type='Import']",
          message: "core/ is pure: dynamic import() is not allowed.",
        },
        {
          selector: "MetaProperty[meta.name='import']",
          message: "core/ is pure: import.meta is not allowed.",
        },
        {
          selector: "TSImportEqualsDeclaration",
          message: "core/ is pure: import = require(...) is not allowed.",
        },
        {
          selector: "ImportDeclaration[source.value=/^(?!\\.\\.?\\/)/]",
          message: "core/ is pure: imports must be static relative paths inside core/.",
        },
        {
          selector: "ExportNamedDeclaration[source.value=/^(?!\\.\\.?\\/)/]",
          message: "core/ is pure: re-exports must be relative paths inside core/.",
        },
        {
          selector: "ExportAllDeclaration[source.value=/^(?!\\.\\.?\\/)/]",
          message: "core/ is pure: re-exports must be relative paths inside core/.",
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: "core/ is pure: Date() is not allowed except new Date(arg) with an argument.",
        },
        {
          selector: "CallExpression[callee.name='Date']",
          message: "core/ is pure: Date() is not allowed except new Date(arg) with an argument.",
        },
        {
          selector: "MemberExpression[object.name='Date']",
          message: "core/ is pure: Date is not allowed except new Date(arg).",
        },
        {
          selector:
            "Identifier[name='Date']:not(NewExpression[callee.name='Date'][arguments.length>0] Identifier)",
          message: "core/ is pure: Date is not allowed except new Date(arg).",
        },
        {
          selector: "CallExpression[callee.name='Function']",
          message: "core/ is pure: Function is not allowed.",
        },
        {
          selector: "MemberExpression[computed=true][object.name='Math']",
          message: "core/ is pure: computed Math access is not allowed; do not use Math.random.",
        },
        {
          selector: "MemberExpression[object.name='Math'][property.name='random']",
          message: "core/ is pure: pass a seed/random source in instead of Math.random().",
        },
        {
          selector:
            "Identifier[name='Math']:not(MemberExpression[computed=false][object.name='Math'][property.name!='random'] Identifier)",
          message: "core/ is pure: do not alias or pass Math; call allowed Math methods directly.",
        },
      ],
    },
  },
]);

export default eslintConfig;
