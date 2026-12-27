import { describe, expect, it } from "vitest";
import { buildSemgrepArgs } from "../../src/analysis/semgrep.js";

describe("buildSemgrepArgs", () => {
  it("adds no limit flags by default", () => {
    expect(buildSemgrepArgs({ maxMemoryMb: 0 })).toEqual([
      "scan", "--json", "--quiet", "--config", "auto", ".",
    ]);
  });

  it("adds --jobs and --max-memory when set, before the target", () => {
    expect(buildSemgrepArgs({ jobs: 1, maxMemoryMb: 300 })).toEqual([
      "scan", "--json", "--quiet", "--config", "auto",
      "--jobs", "1", "--max-memory", "300", ".",
    ]);
  });

  it("ignores non-positive values", () => {
    expect(buildSemgrepArgs({ jobs: 0, maxMemoryMb: -5 })).not.toContain("--jobs");
    expect(buildSemgrepArgs({ jobs: 0, maxMemoryMb: -5 })).not.toContain("--max-memory");
  });
});
