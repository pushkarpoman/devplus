/**
 * services/devopsAnalyzer.js
 *
 * DevOps Readiness analysis from repository file tree.
 * ENHANCED: returns full scoreExplainer breakdown alongside score.
 *
 * DATA FLOW:
 *   Worker → devopsAnalyzer.analyze(fileTree)
 *          → detect files/patterns → weighted scoring
 *          → scoreExplainer.explainDevOps() → per-factor breakdown
 *          → return { devops_score, suggestions, score_explanation, ... }
 */
const logger = require('../utils/logger');
const { explainDevOps } = require('../utils/scoreExplainer');

class DevOpsAnalyzer {
  analyze(files) {
    logger.info('Running DevOps readiness analysis...');

    const paths = files.map((f) => f.path.toLowerCase());

    const checks = {
      has_dockerfile:    this._check(paths, ['dockerfile', 'dockerfile.prod', 'dockerfile.dev']),
      has_dockercompose: this._check(paths, ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml']),
      has_cicd:          this._checkPattern(paths, /^\.github\/workflows\/.+\.ya?ml$/),
      has_makefile:      this._check(paths, ['makefile']),
      has_env_config:    this._check(paths, ['.env.example', '.env.sample', '.env.template']),
      has_readme:        this._check(paths, ['readme.md', 'readme.rst', 'readme.txt', 'readme']),
      has_license:       this._check(paths, ['license', 'license.md', 'license.txt']),
      has_gitignore:     this._check(paths, ['.gitignore']),
      has_editorconfig:  this._check(paths, ['.editorconfig']),
      has_package_json:  this._check(paths, ['package.json']),
      has_requirements:  this._check(paths, ['requirements.txt', 'pyproject.toml', 'setup.py']),
      has_k8s:           this._checkPattern(paths, /^(k8s|kubernetes|helm|deploy)\//),
      has_terraform:     this._checkPattern(paths, /\.tf$/),
    };

    const ciFiles = files.filter((f) => /^\.github\/workflows\/.+\.ya?ml$/.test(f.path));
    checks.cicd_files = ciFiles.map((f) => f.path);

    // Weighted score
    const weights = {
      has_dockerfile:    20,
      has_cicd:          20,
      has_readme:        10,
      has_gitignore:     10,
      has_env_config:    10,
      has_dockercompose:  8,
      has_license:        7,
      has_makefile:       5,
      has_editorconfig:   5,
      has_k8s:            5,
    };

    let score = 0;
    for (const [key, weight] of Object.entries(weights)) {
      if (checks[key]) score += weight;
    }

    // Actionable suggestions
    const suggestions = [];
    if (!checks.has_dockerfile)    suggestions.push({ priority: 'high',   text: 'Add a Dockerfile to containerize your application.', impact: '+20 pts' });
    if (!checks.has_cicd)          suggestions.push({ priority: 'high',   text: 'Set up CI/CD with GitHub Actions (.github/workflows/).', impact: '+20 pts' });
    if (!checks.has_readme)        suggestions.push({ priority: 'high',   text: 'Add a README.md with setup and usage instructions.', impact: '+10 pts' });
    if (!checks.has_gitignore)     suggestions.push({ priority: 'medium', text: 'Add a .gitignore to prevent committing sensitive files.', impact: '+10 pts' });
    if (!checks.has_env_config)    suggestions.push({ priority: 'medium', text: 'Add a .env.example to document required environment variables.', impact: '+10 pts' });
    if (!checks.has_license)       suggestions.push({ priority: 'low',    text: 'Add a LICENSE file to clarify usage rights.', impact: '+7 pts' });
    if (!checks.has_dockercompose) suggestions.push({ priority: 'low',    text: 'Add a docker-compose.yml for local development orchestration.', impact: '+8 pts' });
    if (!checks.has_k8s && checks.has_dockerfile) {
      suggestions.push({ priority: 'low', text: 'Consider Kubernetes manifests for production-grade orchestration.', impact: '+5 pts' });
    }

    const devops_score = Math.round(score);

    // ── Explainability breakdown ────────────────────────────────────────────
    const score_explanation = explainDevOps({ devopsResult: checks });

    return {
      ...checks,
      devops_score,
      devops_suggestions: suggestions,
      score_explanation,   // ← NEW: per-factor breakdown
    };
  }

  _check(paths, targets) {
    return targets.some((t) => paths.includes(t));
  }

  _checkPattern(paths, pattern) {
    return paths.some((p) => pattern.test(p));
  }
}

module.exports = new DevOpsAnalyzer();
