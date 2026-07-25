import { describe, it, expect } from "vitest";
import { resolve } from "path";
import { analyzeProject } from "../src/cli/commands";
import type { AnalysisConfig } from "../src/types/index";

const FIXTURE = resolve(__dirname, "fixtures/sample-project");

function config(overrides: Partial<AnalysisConfig> = {}): AnalysisConfig {
  return {
    projectPath: FIXTURE,
    outputFormat: "json",
    threshold: 0,
    showSuggestions: true,
    ...overrides,
  };
}

describe("analyzeProject (integration, sample-project fixture)", () => {
  it("finds the intentional issues in the fixture", async () => {
    const report = await analyzeProject(config());
    const { summary, issues } = report;

    expect(summary.analyzedFiles).toBe(3);
    expect(summary.totalIssues).toBeGreaterThan(0);

    // Issue 1: wildcard re-exports in the barrel file (3 of them)
    expect(
      issues.filter((i) => i.type === "wildcard-reexport"),
    ).toHaveLength(3);

    // Issue 2: top-level console.log side effect
    expect(issues.some((i) => i.pattern.includes("console."))).toBe(true);

    // Issue 3: global assignment
    expect(issues.some((i) => i.pattern.includes("Global assignment"))).toBe(
      true,
    );

    // Issue 4: CommonJS require('lodash') mixed with ESM — reported once
    // (deduped) at critical severity
    const lodashIssues = issues.filter(
      (i) => i.type === "commonjs-module" && i.pattern === `require('lodash')`,
    );
    expect(lodashIssues).toHaveLength(1);
    expect(lodashIssues[0].severity).toBe("critical");

    // Issue 5: default import of moment
    expect(
      issues.some((i) => i.severity === "critical" && i.pattern.includes("moment")),
    ).toBe(true);

    // Issue 6: namespace import of @mui/icons-material
    expect(
      issues.some((i) => i.pattern.includes("@mui/icons-material")),
    ).toBe(true);

    // Issue 7: bare side-effect import
    expect(issues.some((i) => i.pattern === `import './polyfills'`)).toBe(true);

    // Issue 8: non-static dynamic import
    expect(issues.some((i) => i.type === "dynamic-import")).toBe(true);

    // Unused export
    expect(
      issues.some(
        (i) =>
          i.type === "unused-export" && i.pattern.includes("UNUSED_CONSTANT"),
      ),
    ).toBe(true);

    // Circular dependency between utils/a.js and utils/b.js
    expect(issues.some((i) => i.type === "circular-dependency")).toBe(true);

    // Summary counts must equal the number of reported issues
    expect(
      summary.criticalCount +
        summary.highCount +
        summary.mediumCount +
        summary.lowCount,
    ).toBe(issues.length);
  });

  it("filters by threshold", async () => {
    const report = await analyzeProject(config({ threshold: 60000 }));
    expect(report.issues.every((i) => i.estimatedImpact >= 60000)).toBe(true);
  });

  it("omits suggestions when showSuggestions is false", async () => {
    const report = await analyzeProject(config({ showSuggestions: false }));
    expect(report.issues.every((i) => i.suggestion === undefined)).toBe(true);
  });

  it("honors include patterns", async () => {
    const report = await analyzeProject(
      config({ include: ["src/utils/**/*.js"] }),
    );
    expect(report.summary.analyzedFiles).toBe(2);
  });
});
