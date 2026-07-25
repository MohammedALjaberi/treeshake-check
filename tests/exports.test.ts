import { describe, it, expect, afterEach } from "vitest";
import { analyzeUnusedExports } from "../src/analyzers/exports";
import { makeTmpProject, type TmpProject } from "./helpers";

let project: TmpProject | undefined;
afterEach(() => {
  project?.cleanup();
  project = undefined;
});

async function analyze(files: Record<string, string>) {
  project = makeTmpProject(files);
  return analyzeUnusedExports(Object.values(project.paths), project.dir);
}

describe("analyzeUnusedExports", () => {
  it("flags exports never imported and keeps used ones", async () => {
    const issues = await analyze({
      "src/util.js": `export const used = 1;\nexport const unusedThing = 2;`,
      "src/consumer.js": `import { used } from "./util.js";\nconsole.log(used);`,
    });

    const unused = issues.filter((i) => i.type === "unused-export");
    expect(unused.some((i) => i.pattern.includes("unusedThing"))).toBe(true);
    expect(unused.some((i) => i.pattern.includes("export used"))).toBe(false);
  });

  it("understands mixed default+named imports in the TS regex fallback", async () => {
    const issues = await analyze({
      // TS annotations force the regex fallback in both files
      "src/lib.ts": [
        `export const alpha = (): number => 1;`,
        `export default function main(): number { return alpha(); }`,
      ].join("\n"),
      "src/app.tsx": [
        `import Main, { alpha } from "./lib";`,
        `type X = { a: string };`,
        `export const App = (): number => Main() + alpha();`,
      ].join("\n"),
    });

    const libUnused = issues.filter(
      (i) => i.type === "unused-export" && i.file.includes("lib"),
    );
    expect(libUnused).toHaveLength(0);
  });

  it("understands `export type { }` re-exports in the TS regex fallback", async () => {
    const issues = await analyze({
      "src/types.ts": `export interface Config { a: string }`,
      "src/barrel.ts": [
        `export type { Config } from "./types";`,
        `export const marker: number = 1;`,
      ].join("\n"),
      "src/use.ts": [
        `import type { Config } from "./barrel";`,
        `import { marker } from "./barrel";`,
        `export const c: Config = { a: String(marker) };`,
      ].join("\n"),
    });

    const typesUnused = issues.filter(
      (i) => i.type === "unused-export" && i.file.includes("types"),
    );
    expect(typesUnused).toHaveLength(0);
  });

  it("resolves tsconfig path aliases", async () => {
    const issues = await analyze({
      "tsconfig.json": JSON.stringify({
        compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
      }),
      "src/util.ts": `export const helper = (): number => 1;`,
      "src/feature.ts": `import { helper } from "@/util";\nexport const run = (): number => helper();`,
    });

    const helperUnused = issues.filter(
      (i) => i.type === "unused-export" && i.pattern.includes("helper"),
    );
    expect(helperUnused).toHaveLength(0);
  });

  it("skips entry point files", async () => {
    const issues = await analyze({
      "src/index.js": `export const bootstrap = () => {};`,
    });

    expect(issues.filter((i) => i.type === "unused-export")).toHaveLength(0);
  });

  it("detects circular dependencies", async () => {
    const issues = await analyze({
      "src/c1.js": `import { two } from "./c2.js";\nexport const one = () => two();`,
      "src/c2.js": `import { one } from "./c1.js";\nexport const two = () => one();`,
    });

    const cycles = issues.filter((i) => i.type === "circular-dependency");
    expect(cycles).toHaveLength(1);
    expect(cycles[0].severity).toBe("high");
  });

  it("treats namespace imports as using all exports", async () => {
    const issues = await analyze({
      "src/util.js": `export const a = 1;\nexport const b = 2;`,
      "src/consumer.js": `import * as util from "./util.js";\nconsole.log(util);`,
    });

    expect(issues.filter((i) => i.type === "unused-export")).toHaveLength(0);
  });
});
