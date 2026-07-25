import { describe, it, expect, afterEach } from "vitest";
import { detectBundler } from "../src/bundlers/detector";
import { makeTmpProject, type TmpProject } from "./helpers";

let project: TmpProject | undefined;
afterEach(() => {
  project?.cleanup();
  project = undefined;
});

describe("detectBundler", () => {
  it("detects vite from a config file", () => {
    project = makeTmpProject({ "vite.config.ts": `export default {};` });
    expect(detectBundler(project.dir)).toBe("vite");
  });

  it("detects webpack from a config file", () => {
    project = makeTmpProject({ "webpack.config.js": `module.exports = {};` });
    expect(detectBundler(project.dir)).toBe("webpack");
  });

  it("detects a bundler from package.json dependencies", () => {
    project = makeTmpProject({
      "package.json": JSON.stringify({
        name: "app",
        devDependencies: { webpack: "^5.0.0" },
      }),
    });
    expect(detectBundler(project.dir)).toBe("webpack");
  });

  it("detects a bundler from package.json scripts", () => {
    project = makeTmpProject({
      "package.json": JSON.stringify({
        name: "app",
        scripts: { build: "vite build" },
      }),
    });
    expect(detectBundler(project.dir)).toBe("vite");
  });

  it("returns unknown when nothing matches", () => {
    project = makeTmpProject({ "readme.md": "hello" });
    expect(detectBundler(project.dir)).toBe("unknown");
  });
});
