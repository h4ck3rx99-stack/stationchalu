import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** A file with an empty database, just as a new one. Starting from it takes a sixth of the time. */
    emptyDatabase: string;
  }
}

/** Once for all test files. Each one starts from its own copy and runs the migrations itself. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const folder = await mkdtemp(join(tmpdir(), "stationchalu-"));
  const file = join(folder, "empty.tar");
  const db = await PGlite.create();
  await writeFile(file, Buffer.from(await (await db.dumpDataDir("none")).arrayBuffer()));
  await db.close();
  project.provide("emptyDatabase", file);
  return () => rm(folder, { recursive: true, force: true });
}
