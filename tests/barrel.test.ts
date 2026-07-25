import { describe, it, expect, afterEach } from "vitest";
import { analyzeBarrelFiles } from "../src/analyzers/barrel";
import { makeTmpProject, type TmpProject } from "./helpers";

let project: TmpProject | undefined;
afterEach(() => {
  project?.cleanup();
  project = undefined;
});

async function analyze(files: Record<string, string>) {
  project = makeTmpProject(files);
  return analyzeBarrelFiles(Object.values(project.paths), project.dir);
}

describe("analyzeBarrelFiles", () => {
  it("flags wildcard re-exports in index files", async () => {
    const issues = await analyze({
      "src/components/index.js": `export * from "./button";\nexport * from "./input";`,
    });

    const wildcards = issues.filter((i) => i.type === "wildcard-reexport");
    expect(wildcards).toHaveLength(2);
    expect(wildcards[0].severity).toBe("high");
  });

  it("escalates to critical with more than 3 wildcard re-exports", async () => {
    const issues = await analyze({
      "src/components/index.js": [
        `export * from "./a";`,
        `export * from "./b";`,
        `export * from "./c";`,
        `export * from "./d";`,
      ].join("\n"),
    });

    expect(
      issues.every(
        (i) => i.type === "wildcard-reexport" && i.severity === "critical",
      ),
    ).toBe(true);
  });

  it("ignores non-index files", async () => {
    const issues = await analyze({
      "src/exports.js": `export * from "./button";`,
    });

    expect(issues).toHaveLength(0);
  });

  it("flags large barrel files with many named re-exports", async () => {
    const reexports = Array.from(
      { length: 6 },
      (_, n) => `export { C${n} } from "./c${n}";`,
    ).join("\n");
    const issues = await analyze({ "src/index.js": reexports });

    expect(issues.some((i) => i.type === "barrel-file")).toBe(true);
  });

  it("does not count re-exports inside comments (TS regex fallback)", async () => {
    const issues = await analyze({
      "src/widgets/index.ts": [
        `// export * from "./button";`,
        `/* export * from "./input"; */`,
        `export const version: number = 1;`,
      ].join("\n"),
    });

    expect(issues).toHaveLength(0);
  });

  it("counts `export * as ns` in the TS regex fallback", async () => {
    const issues = await analyze({
      "src/widgets/index.ts": [
        `export * as widgets from "./widgets";`,
        `export const version: number = 1;`,
      ].join("\n"),
    });

    expect(issues.some((i) => i.type === "wildcard-reexport")).toBe(true);
  });
});
