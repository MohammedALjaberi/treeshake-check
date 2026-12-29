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

  it("ignores cycles formed only by type-only or dynamic imports", async () => {
    const issues = await analyze({
      // Type-only edge a -> b (erased at compile time)
      "src/a.ts": `import type { B } from "./b";\nexport const mkA = (b: B): number => b.x;`,
      "src/b.ts": `import { mkA } from "./a";\nexport interface B { x: number }\nexport const useB = (): number => mkA({ x: 1 });`,
      // Lazy edge routes -> page
      "src/routes.ts": `export const routes = { page: (): Promise<unknown> => import("./page") };`,
      "src/page.ts": `import { routes } from "./routes";\nexport default function Page(): unknown { return routes; }`,
    });

    expect(issues.filter((i) => i.type === "circular-dependency")).toHaveLength(0);
  });

  it("handles inline `type` modifiers and comments in specifier lists", async () => {
    const issues = await analyze({
      "src/types.ts": `export interface Cfg { a: string }\nexport const make = (): number => 1;`,
      "src/barrel.ts": `export { type Cfg, make } from "./types";`,
      "src/use.ts": [
        `import {`,
        `  type Cfg, // config shape`,
        `  make /* factory */`,
        `} from "./barrel";`,
        `export const c = (x: Cfg): number => make();`,
      ].join("\n"),
    });

    const flagged = issues
      .filter((i) => i.type === "unused-export")
      .map((i) => `${i.file}:${i.pattern}`);
    expect(flagged).toEqual([expect.stringContaining("use.ts:export c")]);
  });

  it("resolves imports of .d.ts files", async () => {
    const issues = await analyze({
      "src/types.d.ts": `export interface Thing { a: string }`,
      "src/use.ts": `import type { Thing } from "./types";\nexport const t = (x: Thing): string => x.a;`,
    });

    expect(issues.some((i) => i.file.includes("types.d.ts"))).toBe(false);
  });

  it("names `export const enum` correctly and reports the exact line", async () => {
    const issues = await analyze({
      "src/e.ts": `export const ab: number = 1;\nexport const enum Dir { Up }`,
      "src/u.ts": `import { ab } from "./e";\nexport const q = ab;`,
    });

    const dir = issues.find((i) => i.pattern === "export Dir");
    expect(dir?.line).toBe(2);
    expect(issues.some((i) => i.pattern === "export enum")).toBe(false);
  });

  it("treats namespace imports as using all exports", async () => {
    const issues = await analyze({
      "src/util.js": `export const a = 1;\nexport const b = 2;`,
      "src/consumer.js": `import * as util from "./util.js";\nconsole.log(util);`,
    });

    expect(issues.filter((i) => i.type === "unused-export")).toHaveLength(0);
  });
});
