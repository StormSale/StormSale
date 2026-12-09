import { describe, it, expect } from "vitest";
import {
  DEFAULT_LIGHTHOUSE_THRESHOLDS,
  evaluateLighthouseGate,
  formatLighthouseScorecard,
} from "./lighthouseGate";

describe("lighthouseGate", () => {
  it("passes when all categories meet default thresholds", () => {
    const result = evaluateLighthouseGate({
      performance: 0.92,
      accessibility: 0.96,
      bestPractices: 0.95,
      seo: 0.91,
    });
    expect(result.passed).toBe(true);
    expect(result.violations).toHaveLength(0);
    expect(result.results).toHaveLength(4);
  });

  it("fails when performance or accessibility regresses below threshold", () => {
    const result = evaluateLighthouseGate({
      performance: 0.81,
      accessibility: 0.88,
      bestPractices: 0.94,
    });
    expect(result.passed).toBe(false);
    expect(result.violations.map((v) => v.category)).toEqual([
      "performance",
      "accessibility",
    ]);
  });

  it("supports custom thresholds and exact boundary equality", () => {
    const result = evaluateLighthouseGate(
      {
        performance: DEFAULT_LIGHTHOUSE_THRESHOLDS.performance,
        accessibility: DEFAULT_LIGHTHOUSE_THRESHOLDS.accessibility,
        bestPractices: DEFAULT_LIGHTHOUSE_THRESHOLDS.bestPractices,
      },
      DEFAULT_LIGHTHOUSE_THRESHOLDS,
    );
    expect(result.passed).toBe(true);
  });

  it("formats a markdown PR scorecard with PASS and FAIL badges", () => {
    const evaluation = evaluateLighthouseGate({
      performance: 0.9,
      accessibility: 0.84,
      bestPractices: 0.95,
    });
    const md = formatLighthouseScorecard(evaluation);
    expect(md).toContain("### Lighthouse CI Performance Scorecard");
    expect(md).toContain("| performance | 90 | 85 | PASS |");
    expect(md).toContain("| accessibility | 84 | 90 | FAIL |");
  });
});
