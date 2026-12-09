export interface LighthouseScores {
  performance: number;
  accessibility: number;
  bestPractices: number;
  seo?: number;
}

export interface LighthouseThresholds {
  performance: number;
  accessibility: number;
  bestPractices: number;
  seo?: number;
}

export interface LighthouseCategoryResult {
  category: keyof LighthouseScores;
  score: number;
  threshold: number;
  passed: boolean;
}

export interface LighthouseGateEvaluation {
  passed: boolean;
  results: LighthouseCategoryResult[];
  violations: LighthouseCategoryResult[];
}

export const DEFAULT_LIGHTHOUSE_THRESHOLDS: LighthouseThresholds = {
  performance: 0.85,
  accessibility: 0.9,
  bestPractices: 0.9,
  seo: 0.85,
};

export function evaluateLighthouseGate(
  scores: LighthouseScores,
  thresholds: LighthouseThresholds = DEFAULT_LIGHTHOUSE_THRESHOLDS,
): LighthouseGateEvaluation {
  const categories: Array<keyof LighthouseScores> = [
    "performance",
    "accessibility",
    "bestPractices",
  ];
  if (typeof scores.seo === "number" && typeof thresholds.seo === "number") {
    categories.push("seo");
  }

  const results: LighthouseCategoryResult[] = categories.map((category) => {
    const score = scores[category] ?? 0;
    const threshold = thresholds[category] ?? 0;
    return {
      category,
      score,
      threshold,
      passed: score >= threshold,
    };
  });

  const violations = results.filter((r) => !r.passed);
  return {
    passed: violations.length === 0,
    results,
    violations,
  };
}

export function formatLighthouseScorecard(
  evaluation: LighthouseGateEvaluation,
): string {
  const header = [
    "### Lighthouse CI Performance Scorecard",
    "",
    "| Category | Score | Threshold | Status |",
    "|---|---:|---:|---|",
  ];
  const rows = evaluation.results.map((r) => {
    const scorePct = Math.round(r.score * 100);
    const thresholdPct = Math.round(r.threshold * 100);
    const status = r.passed ? "PASS" : "FAIL";
    return `| ${r.category} | ${scorePct} | ${thresholdPct} | ${status} |`;
  });
  return [...header, ...rows].join("\n");
}
