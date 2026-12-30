import { describe, expect, it } from "vitest";
import { findPurityViolations } from "./purity-guard";

const CORE_FILE = "core/sim/example.ts";

function violationsFor(source: string, file = CORE_FILE): string[] {
  return findPurityViolations(source, file).map((violation) => `${violation.rule}: ${violation.message}`);
}

function expectRejected(source: string, file = CORE_FILE): void {
  expect(violationsFor(source, file).length, `expected rejection for:\n${source}`).toBeGreaterThan(0);
}

function expectAccepted(source: string, file = CORE_FILE): void {
  expect(violationsFor(source, file), `expected acceptance for:\n${source}`).toEqual([]);
}

describe("core/ purity guard", () => {
  it("accepts static relative imports that stay inside core/", () => {
    expectAccepted(
      [
        'import type { SlotReading } from "../types";',
        'import { THRESHOLDS } from "./../types";',
        'export { helper } from "./helper";',
        "export const x = Math.max(1, 2) + Math.floor(1.5);",
        "export function when(arg: number) { return new Date(arg).getTime(); }",
        'export const note = "never call Date.now() or fetch() // not code";',
      ].join("\n"),
    );
  });

  it("rejects static imports that leave core/ or are not relative", () => {
    expectRejected('import { x } from "../../lib/db";');
    expectRejected('import { x } from "../../app/page";');
    expectRejected('import { x } from "@/lib/llm/types";');
    expectRejected('import { env } from "node:process";');
    expectRejected('import process from "process";');
    expectRejected('import fs from "node:fs";');
    expectRejected('import http from "node:http";');
    expectRejected('import https from "node:https";');
    expectRejected('import net from "node:net";');
    expectRejected('export * from "../../lib/secret";');
    expectRejected('import { x } from "../lib/db";', "core/example.ts");
    expectRejected('import { x } from "../x/../app/api/health/route";', "core/example.ts");
  });

  it("rejects relative paths whose normalised form leaves core/", () => {
    expectRejected('import { db } from "../../core/../lib/db";');
    expectRejected('import { db } from "../core/../lib/db";', "core/example.ts");
    expectRejected('import { route } from "./../../app/api/health/route";');
    expectRejected('import { route } from "./../sim/../../lib/db";');
    expectRejected('import { x } from "@/core/../lib/db";');
    expectRejected('import { x } from "/core/x";');
    expectRejected('import { x } from "./sub\\\\..\\\\..\\\\lib\\\\db";');
  });

  it("rejects dynamic import and require in every form", () => {
    expectRejected('export async function load() { return import("../lib/db"); }');
    expectRejected('export async function load() { return import("../x/../app/api/health/route"); }');
    expectRejected('export async function load() { return import(["..","x","..","app"].join("/")); }');
    expectRejected('export const x = require("node:fs");');
    expectRejected('import x = require("./types");');
  });

  it("rejects forbidden globals and computed bypass strings", () => {
    expectRejected('(globalThis as Record<string, unknown>)["fe" + "tch"]("https://x");');
    expectRejected('(globalThis as Record<string, unknown>)["Math"]["random"]();');
    expectRejected('(globalThis as Record<string, unknown>)["process"]["env"];');
    expectRejected('(globalThis as Record<string, unknown>)["require"]("node:fs");');
    expectRejected('const root: any = window;');
    expectRejected('const root: any = self;');
    expectRejected('const root: any = global;');
    expectRejected('const p = process;');
    expectRejected('const f = fetch;');
    expectRejected('const r = new XMLHttpRequest();');
    expectRejected('const ws = new WebSocket("wss://x");');
    expectRejected('setTimeout(() => {}, 1);');
    expectRejected('setInterval(() => {}, 1);');
    expectRejected('setImmediate(() => {});');
    expectRejected('clearTimeout(1);');
    expectRejected('clearInterval(1);');
    expectRejected('const t = performance.now();');
    expectRejected('const r = crypto.getRandomValues(new Uint8Array(4));');
    expectRejected('const x = eval("1 + 1");');
    expectRejected('const f = new Function("return 1");');
    expectRejected('const f = Function("return 1");');
    expectRejected('const x = import.meta.url;');
  });

  it("rejects Date except new Date(arg)", () => {
    expectRejected("const now = Date.now();");
    expectRejected('const now = Date["now"]();');
    expectRejected("const now = new Date().getTime();");
    expectRejected("const now = new Date();");
    expectRejected("const ctor = Date;");
  });

  it("rejects Math.random in dot, bracket and concatenated bracket forms", () => {
    expectRejected("const r = Math.random();");
    expectRejected('const r = Math["random"]();');
    expectRejected('const r = Math["ran" + "dom"]();');
    expectRejected('const r = Math[`ran${"dom"}`]();');
    expectRejected('const r = (Math as unknown as { random(): number })["random"]();');
    expectRejected("const r = Math[key]();");
  });

  it("rejects aliasing or passing Math", () => {
    expectRejected("const m = Math;");
    expectRejected("const m = Math as unknown;");
    expectRejected("let m = Math;");
    expectRejected("const { random } = Math;");
    expectRejected("const { max } = Math;");
    expectRejected("const f = (m: unknown) => m; f(Math);");
    expectRejected("const m = (Math); m.random();");
    expectRejected("function take(value: unknown) { return value; } take(Math);");
    expectAccepted("export const v = Math.max(1, 2) + Math.floor(1.5) * Math.PI;");
  });

  it("does not swallow code after a string containing comment markers", () => {
    expectRejected('const url = "https://example.test/a"; const t = Date.now();');
    expectRejected('const note = "// not a comment"; const r = Math.random();');
  });
});
