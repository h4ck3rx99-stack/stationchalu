// npm run eval -- --source <file> --seeds <n>
// A held-out source writes eval/REPORT.md, any other writes eval/REPORT-dev.md.
// Loads the TypeScript harness through Vite (already a dev dependency).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
};

const seeds = Number(option("seeds", "300"));
if (!Number.isInteger(seeds) || seeds < 1) throw new Error("--seeds must be a whole number above 0");
const sourceFile = resolve(root, option("source", "eval/dev/dev-source.ts"));

const git = (...parts) => execFileSync("git", parts, { cwd: root, encoding: "utf8" }).trim();
const edited = git("status", "--porcelain", "--", "core/diagnose") === "" ? "" : " plus uncommitted edits";
const diagnoseTree = `${git("rev-parse", "HEAD:core/diagnose")}${edited}`;

const server = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const load = (file) => server.ssrLoadModule(pathToFileURL(file).href);
  const harness = await server.ssrLoadModule("/eval/run.ts");
  const source = (await load(sourceFile)).default;
  if (typeof source?.scenario !== "function") throw new Error(`${sourceFile} has no default ScenarioSource`);
  const started = Date.now();
  const text = harness.report({
    source,
    seeds,
    diagnoseTree,
    // Line endings are normalised so the hash is the same on every machine.
    sourceSha256: createHash("sha256").update(readFileSync(sourceFile, "utf8").replaceAll("\r\n", "\n")).digest("hex"),
    attacks: JSON.parse(readFileSync(resolve(root, "eval/attacks/attack-set.json"), "utf8")),
  });
  const out = source.kind === "held-out" ? "eval/REPORT.md" : "eval/REPORT-dev.md";
  writeFileSync(resolve(root, out), text);
  console.log(`Wrote ${out}: ${seeds} scenarios in ${((Date.now() - started) / 1000).toFixed(1)} s`);
} finally {
  await server.close();
}
