import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, dirname } from "path";

export interface TmpProject {
  dir: string;
  /** Absolute paths of the created files, keyed by their relative path */
  paths: Record<string, string>;
  cleanup: () => void;
}

/**
 * Create a temporary project directory with the given files.
 * Keys are relative paths, values are file contents.
 */
export function makeTmpProject(files: Record<string, string>): TmpProject {
  const dir = mkdtempSync(join(tmpdir(), "treeshake-check-"));
  const paths: Record<string, string> = {};

  for (const [relPath, content] of Object.entries(files)) {
    const absPath = join(dir, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, "utf-8");
    paths[relPath] = absPath;
  }

  return {
    dir,
    paths,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
