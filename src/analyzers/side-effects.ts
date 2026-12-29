import * as acorn from "acorn";
import { readFileSync, existsSync } from "fs";
import { join, relative } from "path";
import type { TreeShakingIssue, IssueSeverity } from "../types/index.js";
import { stripLiteralsAndComments } from "../utils/strip-literals.js";

// Known side-effect patterns at the top level. `[ \t]*`, not `\s*`: with the
// m flag `\s*` crosses newlines and puts the match on an earlier blank line.
const SIDE_EFFECT_PATTERNS = [
  /^[ \t]*console\./gm,
  /^[ \t]*window\./gm,
  /^[ \t]*document\./gm,
  /^[ \t]*globalThis\./gm,
  /^[ \t]*global\./gm,
  /^[ \t]*localStorage\./gm,
  /^[ \t]*sessionStorage\./gm,
];

// Known side-effect function calls
const SIDE_EFFECT_CALLS = new Set([
  "require",
  "fetch",
  "setTimeout",
  "setInterval",
  "addEventListener",
  "removeEventListener",
  "dispatchEvent",
  "alert",
  "confirm",
  "prompt",
]);

// Regex-fallback twin of the AST call check; keep the two in sync.
// `require` is left to the module-type analyzer.
const TOP_LEVEL_CALL_REGEX = new RegExp(
  `^(?:(?:export\\s+)?(?:const|let|var)\\s+[\\w$]+(?:\\s*:[^=\\n]+)?\\s*=\\s*)?(?:await\\s+)?(?:[\\w$]+\\.)?(${[
    ...SIDE_EFFECT_CALLS,
  ]
    .filter((name) => name !== "require")
    .join("|")})\\s*\\(`,
  "gm",
);

// Known CSS / style extensions that are expected bare imports
const STYLE_EXTENSIONS = /\.(css|scss|sass|less|styl|stylus|pcss|postcss)(\?.*)?$/;

// Known polyfill / side-effect modules that should be flagged
const KNOWN_SIDE_EFFECT_MODULES = [
  "core-js",
  "regenerator-runtime",
  "whatwg-fetch",
  "raf/polyfill",
  "intersection-observer",
  "resize-observer-polyfill",
  "reflect-metadata",
  "zone.js",
  "@babel/polyfill",
  "react-app-polyfill",
];

/**
 * Analyze files for side effects that prevent tree-shaking
 */
export async function analyzeSideEffects(
  files: string[],
  projectPath: string,
): Promise<TreeShakingIssue[]> {
  const issues: TreeShakingIssue[] = [];

  for (const file of files) {
    try {
      const content = readFileSync(file, "utf-8");
      const fileIssues = analyzeFileSideEffects(content, file, projectPath);
      issues.push(...fileIssues);
    } catch {
      // Skip files that can't be read
    }
  }

  return issues;
}

function analyzeFileSideEffects(
  content: string,
  filePath: string,
  projectPath: string,
): TreeShakingIssue[] {
  const issues: TreeShakingIssue[] = [];
  const relPath = relative(projectPath, filePath);
  const strippedContent = stripLiteralsAndComments(content);

  const isTopLevel = topLevelChecker(strippedContent);

  // AST-based analysis for more complex patterns.
  // IMPORTANT: only inspect statements that actually run on import — direct
  // top-level statements plus statements inside top-level if/blocks (guarded
  // side effects). Never descend into function bodies.
  try {
    const ast = acorn.parse(content, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true,
    });

    const topLevelStatements: any[] = [];
    collectTopLevelStatements((ast as any).body, topLevelStatements);

    for (const statement of topLevelStatements) {
      // `export const x = fetch()` runs on import just like `const x = fetch()`
      const node =
        statement.type === "ExportNamedDeclaration" && statement.declaration
          ? statement.declaration
          : statement;
      const isDeclaration = node.type === "VariableDeclaration";
      if (node.type !== "ExpressionStatement" && !isDeclaration) continue;

      const expressions: any[] = isDeclaration
        ? node.declarations.map((d: any) => d.init)
        : [node.expression];

      for (const raw of expressions) {
        const expression = raw?.type === "AwaitExpression" ? raw.argument : raw;
        if (!expression) continue;

        // Check for top-level function calls
        if (expression.type === "CallExpression") {
          const callee = expression.callee;
          let calleeName = "";

          if (callee.type === "Identifier") {
            calleeName = callee.name;
          } else if (
            callee.type === "MemberExpression" &&
            callee.property.type === "Identifier"
          ) {
            calleeName = callee.property.name;
          }

          // `const x = require(...)` is a CJS import, not a bare side effect
          if (
            SIDE_EFFECT_CALLS.has(calleeName) &&
            !(isDeclaration && calleeName === "require")
          ) {
            issues.push({
              type: "side-effect",
              severity: "high",
              file: relPath,
              line: node.loc?.start?.line,
              pattern: `${calleeName}() at top level`,
              description: `Top-level call to ${calleeName}() is a side effect that prevents tree-shaking.`,
              estimatedImpact: 1000,
              suggestion: {
                title: "Move to an initialization function",
                description: `Wrap ${calleeName}() call in an exported function.`,
              },
            });
          }
        }

        // Check for global assignments at top level
        if (expression.type === "AssignmentExpression") {
          const left = expression.left;
          if (left.type === "MemberExpression") {
            const obj = left.object;
            if (
              obj.type === "Identifier" &&
              ["window", "global", "globalThis"].includes(obj.name)
            ) {
              issues.push({
                type: "side-effect",
                severity: "high",
                file: relPath,
                line: node.loc?.start?.line,
                pattern: `Global assignment: ${obj.name}.${left.property?.name || "..."}`,
                description:
                  "Global variable assignment is a side effect that prevents tree-shaking.",
                estimatedImpact: 500,
                suggestion: {
                  title: "Avoid global assignments",
                  description:
                    "Use module-scoped variables or dependency injection instead.",
                },
              });
            }
          }
        }
      }
    }
  } catch {
    // AST parsing failed (likely TypeScript / JSX) — use regex fallback
    // for side-effect function calls at top level.
    // Match against strippedContent so comments and strings can't produce
    // false positives; line numbers are identical since newlines are kept.
    for (const match of strippedContent.matchAll(TOP_LEVEL_CALL_REGEX)) {
      const calleeName = match[1];
      const line = strippedContent.substring(0, match.index).split("\n").length;
      if (isTopLevel(match.index || 0)) {
        issues.push({
          type: "side-effect",
          severity: "high",
          file: relPath,
          line,
          pattern: `${calleeName}() at top level`,
          description: `Top-level call to ${calleeName}() is a side effect that prevents tree-shaking.`,
          estimatedImpact: 1000,
          suggestion: {
            title: "Move to an initialization function",
            description: `Wrap ${calleeName}() call in an exported function.`,
          },
        });
      }
    }

    // Regex fallback for global assignments: window.X = ... / global.X = ...
    const globalAssignRegex =
      /^[ \t]*(window|global|globalThis)\.([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=(?!=)/gm;
    for (const match of strippedContent.matchAll(globalAssignRegex)) {
      const objName = match[1];
      const propName = match[2];
      const line = strippedContent.substring(0, match.index).split("\n").length;
      if (isTopLevel(match.index || 0)) {
        issues.push({
          type: "side-effect",
          severity: "high",
          file: relPath,
          line,
          pattern: `Global assignment: ${objName}.${propName}`,
          description:
            "Global variable assignment is a side effect that prevents tree-shaking.",
          estimatedImpact: 500,
          suggestion: {
            title: "Avoid global assignments",
            description:
              "Use module-scoped variables or dependency injection instead.",
          },
        });
      }
    }
  }

  // Generic patterns run after the specific checks and skip lines those already
  // flagged, so e.g. `window.x = 1` isn't reported (and counted in savings) twice.
  const flaggedLines = new Set(issues.map((issue) => issue.line));
  for (const pattern of SIDE_EFFECT_PATTERNS) {
    for (const match of strippedContent.matchAll(pattern)) {
      const index = match.index || 0;
      const line = strippedContent.substring(0, index).split("\n").length;
      // We only care about top-level code, never function bodies
      if (!isTopLevel(index) || flaggedLines.has(line)) continue;
      const matchedText = match[0].trim();

      issues.push({
        type: "side-effect",
        severity: "medium",
        file: relPath,
        line,
        pattern: matchedText,
        description: `Top-level side effect detected. This code runs when the module is imported, preventing tree-shaking.`,
        estimatedImpact: 500,
        suggestion: {
          title: "Move side effect into a function",
          description:
            "Wrap side effects in functions that are called explicitly.",
          code: `export function init() { ${matchedText}... }`,
        },
      });
      break; // one report per pattern per file
    }
  }

  // ── Bare / side-effect imports ────────────────────────────────────────
  // Detect `import './file'` and `import 'polyfill'` style imports
  // Use content for value extraction; the `^` anchor + `import` keyword
  // provide enough context to avoid false positives from strings
  const bareImportRegex = /^[ \t]*import\s+['"]([^'"]+)['"][ \t]*;?[ \t]*$/gm;
  for (const match of content.matchAll(bareImportRegex)) {
    // Validate against strippedContent
    if (match.index !== undefined && strippedContent[match.index + match[0].search(/import/)] === " ") continue;
    const importPath = match[1];
    const line = content.substring(0, match.index).split("\n").length;

    // Skip CSS/style imports — those are expected bare imports
    if (STYLE_EXTENSIONS.test(importPath)) continue;

    const isKnownPolyfill = KNOWN_SIDE_EFFECT_MODULES.some((mod) =>
      importPath.startsWith(mod),
    );

    const severity: IssueSeverity = isKnownPolyfill ? "medium" : "low";

    issues.push({
      type: "side-effect",
      severity,
      file: relPath,
      line,
      pattern: `import '${importPath}'`,
      description: `Bare import of '${importPath}' is a side-effect import. The entire module is executed on import, which prevents tree-shaking of this dependency.${isKnownPolyfill ? " Consider loading this polyfill conditionally." : ""}`,
      estimatedImpact: isKnownPolyfill ? 5000 : 1000,
      suggestion: {
        title: isKnownPolyfill
          ? "Load polyfill conditionally"
          : "Review if side-effect import is necessary",
        description: isKnownPolyfill
          ? "Load polyfills only when needed, or use a service like polyfill.io."
          : "If this import has exports you use, import them explicitly. If it's only for side effects, document why.",
        code: isKnownPolyfill
          ? `if (!('fetch' in window)) { await import('${importPath}') }`
          : undefined,
      },
    });
  }

  return issues;
}

/**
 * Collect statements that execute when the module is imported: direct
 * top-level statements, plus statements inside top-level blocks and
 * if-statement branches (guarded side effects still run on import).
 * Function bodies are intentionally NOT descended into.
 */
function collectTopLevelStatements(nodes: any[], out: any[]): void {
  for (const node of nodes) {
    if (!node) continue;
    if (node.type === "BlockStatement") {
      collectTopLevelStatements(node.body, out);
    } else if (node.type === "IfStatement") {
      collectTopLevelStatements(
        [node.consequent, node.alternate].filter(Boolean),
        out,
      );
    } else {
      out.push(node);
    }
  }
}

/**
 * Build a check for whether a position is at the top level (brace depth 0,
 * i.e. not inside a function). Expects STRIPPED content (strings/comments
 * blanked) so that braces inside literals don't skew the count. Depth is
 * precomputed once so each lookup is O(1).
 */
function topLevelChecker(
  strippedContent: string,
): (position: number) => boolean {
  const depth = new Int32Array(strippedContent.length + 1);
  for (let i = 0, d = 0; i < strippedContent.length; i++) {
    if (strippedContent[i] === "{") d++;
    else if (strippedContent[i] === "}") d--;
    depth[i + 1] = d;
  }
  return (position) => depth[position] === 0;
}

/**
 * Check package.json for sideEffects configuration
 */
export async function checkSideEffectsConfig(
  projectPath: string,
): Promise<TreeShakingIssue[]> {
  const issues: TreeShakingIssue[] = [];
  const packageJsonPath = join(projectPath, "package.json");

  if (!existsSync(packageJsonPath)) {
    return issues;
  }

  try {
    const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf-8"));

    // Check if sideEffects is configured
    if (!("sideEffects" in packageJson)) {
      issues.push({
        type: "missing-sideeffects-config",
        severity: "medium",
        file: "package.json",
        pattern: "missing sideEffects field",
        description:
          "No sideEffects field in package.json. Bundlers cannot optimize tree-shaking without this hint.",
        estimatedImpact: 5000,
        suggestion: {
          title: "Add sideEffects field",
          description:
            "Add sideEffects: false if your code has no side effects, or list files with side effects.",
          code: `"sideEffects": false // or ["*.css", "*.scss"]`,
        },
      });
    } else if (packageJson.sideEffects === true) {
      issues.push({
        type: "side-effect",
        severity: "high",
        file: "package.json",
        pattern: "sideEffects: true",
        description:
          "sideEffects is set to true, which prevents all tree-shaking.",
        estimatedImpact: 10000,
        suggestion: {
          title: "Optimize sideEffects configuration",
          description:
            "Set sideEffects to false or specify only files that have side effects.",
          code: `"sideEffects": ["*.css", "./src/polyfills.js"]`,
        },
      });
    }
  } catch {
    // Ignore JSON parsing errors
  }

  return issues;
}
