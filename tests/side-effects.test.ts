import { describe, it, expect, afterEach } from "vitest";
import {
  analyzeSideEffects,
  checkSideEffectsConfig,
} from "../src/analyzers/side-effects";
import { makeTmpProject, type TmpProject } from "./helpers";

let project: TmpProject | undefined;
afterEach(() => {
  project?.cleanup();
  project = undefined;
});

async function analyze(files: Record<string, string>) {
  project = makeTmpProject(files);
  return analyzeSideEffects(Object.values(project.paths), project.dir);
}

describe("analyzeSideEffects", () => {
  it("flags top-level fetch() calls", async () => {
    const issues = await analyze({
      "src/init.js": `fetch("/api/config");\nexport const ready = true;`,
    });

    expect(issues.some((i) => i.pattern.includes("fetch()"))).toBe(true);
  });

  it("does NOT flag fetch() inside a function body", async () => {
    const issues = await analyze({
      "src/api.js": [
        `export async function loadConfig() {`,
        `  return fetch("/api/config");`,
        `}`,
      ].join("\n"),
    });

    expect(issues.filter((i) => i.pattern.includes("fetch"))).toHaveLength(0);
  });

  it("flags top-level global assignments", async () => {
    const issues = await analyze({
      "src/globals.js": `window.myLib = { version: 1 };\nexport const v = 1;`,
    });

    expect(issues.some((i) => i.pattern.includes("Global assignment"))).toBe(
      true,
    );
  });

  it("does NOT flag global assignments inside a function body", async () => {
    const issues = await analyze({
      "src/globals.js": [
        `export function install() {`,
        `  window.myLib = { version: 1 };`,
        `}`,
      ].join("\n"),
    });

    expect(
      issues.filter((i) => i.pattern.includes("Global assignment")),
    ).toHaveLength(0);
  });

  it("flags guarded top-level side effects inside if blocks", async () => {
    const issues = await analyze({
      "src/guarded.js": [
        `if (typeof window !== "undefined") {`,
        `  window.myLib = 1;`,
        `}`,
        `export const v = 1;`,
      ].join("\n"),
    });

    expect(issues.some((i) => i.pattern.includes("Global assignment"))).toBe(
      true,
    );
  });

  it("uses the regex fallback for TypeScript files and skips function bodies", async () => {
    const issues = await analyze({
      // `: number` makes acorn throw, forcing the regex fallback
      "src/app.ts": [
        `const version: number = 1;`,
        `window.appVersion = version;`,
        `export function start(): void {`,
        `  setTimeout(() => {}, 100);`,
        `}`,
      ].join("\n"),
    });

    expect(issues.some((i) => i.pattern.includes("Global assignment"))).toBe(
      true,
    );
    expect(issues.filter((i) => i.pattern.includes("setTimeout"))).toHaveLength(
      0,
    );
  });

  it("does not flag side-effect calls that only appear in comments (TS fallback)", async () => {
    const issues = await analyze({
      "src/doc.ts": [
        `const version: number = 1;`,
        `/*`,
        `fetch("/api")`,
        `*/`,
        `export const v = version;`,
      ].join("\n"),
    });

    expect(issues.filter((i) => i.pattern.includes("fetch"))).toHaveLength(0);
  });

  it("flags bare polyfill imports as medium severity", async () => {
    const issues = await analyze({
      "src/polyfills.js": `import "core-js";\nexport const ready = true;`,
    });

    const issue = issues.find((i) => i.pattern === `import 'core-js'`);
    expect(issue).toBeDefined();
    expect(issue!.severity).toBe("medium");
  });

  it("does not flag bare CSS imports", async () => {
    const issues = await analyze({
      "src/styles.js": `import "./styles.css";\nexport const themed = true;`,
    });

    expect(issues.filter((i) => i.pattern.includes("styles.css"))).toHaveLength(
      0,
    );
  });
});

describe("checkSideEffectsConfig", () => {
  it("flags a missing sideEffects field", async () => {
    project = makeTmpProject({
      "package.json": JSON.stringify({ name: "app", version: "1.0.0" }),
    });
    const issues = await checkSideEffectsConfig(project.dir);
    expect(issues.some((i) => i.type === "missing-sideeffects-config")).toBe(
      true,
    );
  });

  it("flags sideEffects: true", async () => {
    project = makeTmpProject({
      "package.json": JSON.stringify({ name: "app", sideEffects: true }),
    });
    const issues = await checkSideEffectsConfig(project.dir);
    expect(issues.some((i) => i.pattern === "sideEffects: true")).toBe(true);
  });

  it("accepts sideEffects: false", async () => {
    project = makeTmpProject({
      "package.json": JSON.stringify({ name: "app", sideEffects: false }),
    });
    const issues = await checkSideEffectsConfig(project.dir);
    expect(issues).toHaveLength(0);
  });
});
