import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

it("the hosting file has only keys that the free plan accepts: one region, and a short limit", () => {
  const config = JSON.parse(read("vercel.json")) as { regions: string[]; functions: Record<string, { maxDuration: number }> };
  expect(Object.keys(config).sort()).toEqual(["$schema", "functions", "regions"]);
  expect(config.regions).toEqual(["sin1"]);
  for (const settings of Object.values(config.functions)) {
    expect(Object.keys(settings)).toEqual(["maxDuration"]);
    expect(settings.maxDuration).toBeLessThanOrEqual(300);
  }
});

it("memory instead of a database is allowed by the browser tests only", () => {
  expect(read("playwright.config.ts")).toContain("ALLOW_MEMORY_STORAGE");
  for (const path of ["vercel.json", "package.json", "next.config.ts", ".github/workflows/ci.yml"]) expect(read(path)).not.toContain("ALLOW_MEMORY_STORAGE");
  // The example names it and gives it no value.
  expect(read(".env.example")).toMatch(/^ALLOW_MEMORY_STORAGE=$/m);
});

it("the required check runs even when a part of the browser tests fails, and is green only if all are", () => {
  const workflow = read(".github/workflows/ci.yml").replaceAll("\r\n", "\n");
  const required = workflow.split(/\n(?= {2}\S)/).find((job) => job.startsWith("  build-e2e:")) ?? "";
  expect(required).toContain("name: build-e2e\n");
  expect(required).toContain("needs: e2e-part\n");
  expect(required).toContain("if: ${{ always() }}\n");
  expect(required).toContain('test "${{ needs.e2e-part.result }}" = "success"');
});
