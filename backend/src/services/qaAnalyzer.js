/**
 * services/qaAnalyzer.js
 *
 * QA & Test Coverage analysis from repository file tree.
 * ENHANCED: returns full scoreExplainer breakdown alongside score.
 *
 * DATA FLOW:
 *   Worker → qaAnalyzer.analyze(fileTree)
 *          → detect test files/frameworks → estimate coverage
 *          → scoreExplainer.explainQA() → per-factor breakdown
 *          → return { qa_score, test_files_count, score_explanation, ... }
 */
const logger = require('../utils/logger');
const { explainQA } = require('../utils/scoreExplainer');

class QAAnalyzer {
  analyze(files) {
    logger.info('Running QA analysis...');

    const testPatterns = [
      /\.(test|spec)\.(js|ts|jsx|tsx|py|java|go|rb|php|cs)$/i,
      /^(tests?|__tests__|spec|e2e|cypress|playwright)\//i,
      /\/(tests?|__tests__|spec)\//i,
      /test_[a-zA-Z]/,
      /[a-zA-Z]_test\.(go|py|rb)$/,
    ];

    const testFrameworkIndicators = {
      jest:       (p) => /jest\.config\.(js|ts|json)$/.test(p) || /package\.json$/.test(p),
      pytest:     (p) => /pytest\.ini$/.test(p) || /conftest\.py$/.test(p),
      mocha:      (p) => /\.mocharc\.(js|yml|json)$/.test(p),
      vitest:     (p) => /vitest\.config\.(js|ts)$/.test(p),
      cypress:    (p) => /cypress\.config\.(js|ts)$/.test(p) || /^cypress\//.test(p),
      playwright: (p) => /playwright\.config\.(js|ts)$/.test(p),
      junit:      (p) => /junit.*\.xml$/.test(p) || /pom\.xml$/.test(p),
      rspec:      (p) => /\.rspec$/.test(p) || /spec\/spec_helper\.rb$/.test(p),
    };

    const allPaths    = files.map((f) => f.path);
    const testFiles   = files.filter((f) => testPatterns.some((p) => p.test(f.path)));
    const sourceFiles = files.filter((f) => {
      const ext    = f.path.split('.').pop()?.toLowerCase();
      const isCode = ['js','ts','jsx','tsx','py','java','go','rb','php','cs'].includes(ext || '');
      const isSrc  = !testPatterns.some((p) => p.test(f.path));
      return isCode && isSrc;
    });

    // Detect test frameworks
    const detectedFrameworks = Object.entries(testFrameworkIndicators)
      .filter(([, fn]) => allPaths.some(fn))
      .map(([name]) => name);

    // Estimate coverage (heuristic: ratio of test files to source files × 1.5 factor)
    const coverage = sourceFiles.length > 0
      ? Math.min(100, Math.round((testFiles.length / sourceFiles.length) * 100 * 1.5))
      : 0;

    // Find untested modules (source files with no corresponding test)
    const sourceModules = sourceFiles.map((f) => {
      const base = f.path.replace(/\.(js|ts|jsx|tsx|py|java|go|rb|php|cs)$/, '');
      return { path: f.path, base };
    });

    const testedBases = new Set(
      testFiles.map((f) =>
        f.path
          .replace(/\.(test|spec)\.(js|ts|jsx|tsx|py)$/, '')
          .replace(/^tests?\//, 'src/')
          .replace(/\/__tests__\//, '/')
      )
    );

    const untestedModules = sourceModules
      .filter(({ base }) => {
        const name = base.split('/').pop() || '';
        return !Array.from(testedBases).some(
          (t) => t.includes(name) || name.includes(t.split('/').pop() || '')
        );
      })
      .map(({ path }) => path)
      .slice(0, 20);

    // QA Score (max 100)
    let qaScore = 0;
    if (testFiles.length > 0)          qaScore += 30;
    if (coverage >= 50)                qaScore += 20;
    if (coverage >= 80)                qaScore += 15;
    if (detectedFrameworks.length > 0) qaScore += 20;
    if (allPaths.some((p) => /cypress|playwright|e2e/i.test(p))) qaScore += 15;
    qaScore = Math.min(100, qaScore);

    const has_e2e_tests = allPaths.some((p) => /cypress|playwright|e2e/i.test(p));

    // ── Explainability breakdown ────────────────────────────────────────────
    const qaResult = {
      test_files_count:       testFiles.length,
      test_coverage_estimate: coverage,
      detected_frameworks:    detectedFrameworks,
      has_e2e_tests,
    };
    const score_explanation = explainQA({ qaResult });

    return {
      total_source_files:     sourceFiles.length,
      test_files_count:       testFiles.length,
      test_coverage_estimate: coverage,
      detected_frameworks:    detectedFrameworks,
      untested_modules:       untestedModules,
      test_files:             testFiles.slice(0, 20).map((f) => f.path),
      qa_score:               qaScore,
      has_e2e_tests,
      score_explanation,    // ← NEW: per-factor breakdown
    };
  }
}

module.exports = new QAAnalyzer();
