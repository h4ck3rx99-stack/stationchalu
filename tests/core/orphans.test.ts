import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "out",
  "coverage",
  "playwright-report",
  "test-results",
]);

function collectFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) {
      return SKIP_DIRS.has(entry.name) ? [] : collectFiles(join(dir, entry.name));
    }
    return [join(dir, entry.name)];
  });
}

describe("test file layout", () => {
  it("has no test or spec files outside the folders Vitest and Playwright collect", () => {
    const files = collectFiles(ROOT).map((file) => relative(ROOT, file).replace(/\\/g, "/"));
    const orphans = files.filter((file) => {
      const isVitestFile = /\.test\.tsx?$/.test(file);
      const isPlaywrightFile = /\.spec\.tsx?$/.test(file);
      if (isVitestFile && !file.startsWith("tests/")) {
        return true;
      }
      if (isPlaywrightFile && !file.startsWith("tests/e2e/")) {
        return true;
      }
      return false;
    });

    expect(orphans, `orphan test files: ${orphans.join(", ")}`).toEqual([]);
  });
});
