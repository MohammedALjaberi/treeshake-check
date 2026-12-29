import { describe, it, expect, afterEach } from "vitest";
import { analyzeModuleTypes } from "../src/analyzers/module-type";
import { makeTmpProject, type TmpProject } from "./helpers";

let project: TmpProject | undefined;
afterEach(() => {
  project?.cleanup();
  project = undefined;
});

async function analyze(files: Record<string, string>) {
  project = makeTmpProject(files);
  return analyzeModuleTypes(Object.values(project.paths), project.dir);
}

describe("analyzeModuleTypes", () => {
  it("flags require('lodash') mixed with ESM imports as critical", async () => {
    const issues = await analyze({
      "src/mixed.js": [
        `import { helper } from "./helper.js";`,
        `const _ = require("lodash");`,
        `export const chunked = _.chunk([1, 2], 1);`,
      ].join("\n"),
    });

    const lodashIssue = issues.find(
      (i) => i.type === "commonjs-module" && i.severity === "critical",
    );
    expect(lodashIssue).toBeDefined();
    expect(lodashIssue!.pattern).toContain("lodash");
  });

  it("does not flag require() that only appears inside a string literal", async () => {
    const issues = await analyze({
      "src/docs.js": [
        `import { a } from "./x.js";`,
        `const example = "require('lodash')";`,
        `export const y = a + example;`,
      ].join("\n"),
    });

    expect(issues.filter((i) => i.type === "commonjs-module")).toHaveLength(0);
  });

  it("does not flag require() that only appears inside a comment", async () => {
    const issues = await analyze({
      "src/docs.js": [
        `import { a } from "./x.js";`,
        `// const _ = require('lodash');`,
        `export const y = a;`,
      ].join("\n"),
    });

    expect(issues.filter((i) => i.type === "commonjs-module")).toHaveLength(0);
  });

  it("flags pure CommonJS module.exports files", async () => {
    const issues = await analyze({
      "src/legacy.js": `const x = 1;\nmodule.exports = { x };`,
    });

    expect(
      issues.some(
        (i) => i.type === "commonjs-module" && i.pattern.includes("module.exports"),
      ),
    ).toBe(true);
  });

  it("flags default import of a non-tree-shakeable library", async () => {
    const issues = await analyze({
      "src/dates.js": `import moment from "moment";\nexport const now = () => moment();`,
    });

    const issue = issues.find(
      (i) => i.severity === "critical" && i.pattern.includes("moment"),
    );
    expect(issue).toBeDefined();
  });

  it("flags named imports from a CJS library as high, but not type-only or subpath imports", async () => {
    const issues = await analyze({
      "src/a.ts": [
        `import { debounce, throttle } from "lodash";`,
        `import type { DebouncedFunc } from "lodash";`,
        `import chunk from "lodash/chunk";`,
        `export const f: DebouncedFunc<() => void> = debounce(throttle(chunk), 1);`,
      ].join("\n"),
    });

    const lodash = issues.filter((i) => i.pattern.includes("lodash"));
    expect(lodash).toHaveLength(1);
    expect(lodash[0]).toMatchObject({
      severity: "high",
      line: 1,
      pattern: `import { debounce, throttle } from 'lodash'`,
    });
  });

  it("flags namespace import of a large library with subpaths", async () => {
    const issues = await analyze({
      "src/icons.js": `import * as Icons from "react-icons";\nexport const Icon = Icons.FaBeer;`,
    });

    expect(
      issues.some((i) => i.severity === "high" && i.pattern.includes("react-icons")),
    ).toBe(true);
  });

  it("warns on namespace imports of unknown external packages", async () => {
    const issues = await analyze({
      "src/ns.js": `import * as utils from "some-lib";\nexport const u = utils.x;`,
    });

    expect(
      issues.some((i) => i.severity === "medium" && i.pattern.includes("some-lib")),
    ).toBe(true);
  });

  it("flags non-static dynamic imports", async () => {
    const issues = await analyze({
      "src/dyn.js": `const page = "home";\nexport const load = () => import(page);`,
    });

    expect(issues.some((i) => i.type === "dynamic-import")).toBe(true);
  });

  it("does not flag static dynamic imports", async () => {
    const issues = await analyze({
      "src/dyn.js": `export const load = () => import("./page.js");`,
    });

    expect(issues.filter((i) => i.type === "dynamic-import")).toHaveLength(0);
  });
});
