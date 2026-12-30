import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const CORE_DIR = join(process.cwd(), "core");
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

function collectSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      return collectSourceFiles(fullPath);
    }
    return SOURCE_EXTENSIONS.has(extname(entry.name)) ? [fullPath] : [];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function importSpecifiers(source: string): string[] {
  const clean = stripComments(source);
  const patterns = [
    /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g,
    /(?:^|[\n;])\s*import\s*["']([^"']+)["']/g,
  ];
  const specifiers: string[] = [];
  for (const pattern of patterns) {
    for (const match of clean.matchAll(pattern)) {
      if (match[1]) {
        specifiers.push(match[1]);
      }
    }
  }
  return specifiers;
}

function normalizeSpecifier(specifier: string): string {
  let normalized = specifier;
  while (normalized.startsWith("./") || normalized.startsWith("../")) {
    normalized = normalized.replace(/^\.\.?\//, "");
  }
  return normalized.replace(/^@\//, "");
}

function targetsAppOrLib(specifier: string): boolean {
  const normalized = normalizeSpecifier(specifier);
  return (
    normalized === "app" ||
    normalized.startsWith("app/") ||
    normalized === "lib" ||
    normalized.startsWith("lib/")
  );
}

const FORBIDDEN_APIS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
  { name: "Date.now", pattern: /\bDate\s*\.\s*now\b/ },
  { name: "Math.random", pattern: /\bMath\s*\.\s*random\b/ },
  { name: "fetch", pattern: /\bfetch\b/ },
  { name: "process.env", pattern: /\bprocess\s*(?:\.\s*env|\[\s*["']env["']\s*\])/ },
];

const coreFiles = collectSourceFiles(CORE_DIR);

describe("core/ purity", () => {
  it("finds core source files to scan", () => {
    expect(coreFiles.length).toBeGreaterThan(0);
  });

  it("does not import from app/ or lib/", () => {
    const violations: string[] = [];

    for (const file of coreFiles) {
      const source = readFileSync(file, "utf8");
      for (const specifier of importSpecifiers(source)) {
        if (targetsAppOrLib(specifier)) {
          violations.push(`${relative(process.cwd(), file)} imports "${specifier}"`);
        }
      }
    }

    expect(violations, violations.join("\n")).toEqual([]);
  });

  it("does not use Date.now, Math.random, fetch or process.env", () => {
    const violations: string[] = [];

    for (const file of coreFiles) {
      const source = stripComments(readFileSync(file, "utf8"));
      for (const api of FORBIDDEN_APIS) {
        if (api.pattern.test(source)) {
          violations.push(`${relative(process.cwd(), file)} uses ${api.name}`);
        }
      }
    }

    expect(violations, violations.join("\n")).toEqual([]);
  });
});
