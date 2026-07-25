import { describe, it, expect } from "vitest";
import { stripLiteralsAndComments } from "../src/utils/strip-literals.js";

describe("stripLiteralsAndComments", () => {
  it("blanks string contents but keeps quote delimiters", () => {
    const out = stripLiteralsAndComments(`const s = 'hello';`);
    expect(out).toBe(`const s = '     ';`);
  });

  it("keeps delimiters so require() patterns still match stripped output", () => {
    const out = stripLiteralsAndComments(`const l = require('lodash');`);
    expect(out).toMatch(/require\s*\(\s*['"][^'"]*['"]\s*\)/);
  });

  it("blanks single-line comments", () => {
    const out = stripLiteralsAndComments(`code(); // require('lodash')`);
    expect(out).not.toContain("require");
    expect(out).toContain("code();");
  });

  it("blanks multi-line comments while preserving newlines", () => {
    const src = `a();\n/*\nrequire('x')\n*/\nb();`;
    const out = stripLiteralsAndComments(src);
    expect(out).not.toContain("require");
    expect(out.split("\n").length).toBe(src.split("\n").length);
  });

  it("blanks template literal contents including interpolations", () => {
    const out = stripLiteralsAndComments("const t = `import ${x} from 'y'`;");
    expect(out).not.toContain("import");
    expect(out).toContain("`");
  });

  it("preserves byte offsets", () => {
    const src = `const a = "x"; window.foo = 1;`;
    const out = stripLiteralsAndComments(src);
    expect(out.length).toBe(src.length);
    expect(out.indexOf("window")).toBe(src.indexOf("window"));
  });

  it("handles escape sequences inside strings", () => {
    const out = stripLiteralsAndComments(`const s = 'it\\'s';`);
    expect(out).toBe(`const s = '     ';`);
  });
});
