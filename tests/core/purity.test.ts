import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { findPurityViolations } from "./purity-guard";

const CORE_DIR = join(process.cwd(), "core");
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

function collectSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      return collectSourceFiles(fullPath);
    }
    return SOURCE_EXTENSIONS.has(extname(entry.name)) ? [fullPath] : [];
  });
}

const coreFiles = collectSourceFiles(CORE_DIR);

describe("core/ purity", () => {
  it("finds core source files to scan", () => {
    expect(coreFiles.length).toBeGreaterThan(0);
  });

  it("keeps every core/ file free of imports outside core/ and forbidden globals", () => {
    const violations = coreFiles.flatMap((file) => {
      const relativePath = relative(process.cwd(), file).replace(/\\/g, "/");
      return findPurityViolations(readFileSync(file, "utf8"), relativePath).map(
        (violation) => `${violation.file}:${violation.line} [${violation.rule}] ${violation.message}`,
      );
    });

    expect(violations, violations.join("\n")).toEqual([]);
  });
});
