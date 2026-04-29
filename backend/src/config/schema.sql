-- ============================================================
-- DevPulse Database Schema
-- PostgreSQL | Normalized | Indexed | Production-ready
-- ============================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================
-- USERS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email        VARCHAR(255) UNIQUE NOT NULL,
  username     VARCHAR(100) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role         VARCHAR(20) DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at   TIMESTAMPTZ DEFAULT NOW(),
  updated_at   TIMESTAMPTZ DEFAULT NOW(),
  last_login   TIMESTAMPTZ
);

CREATE INDEX idx_users_email    ON users(email);
CREATE INDEX idx_users_username ON users(username);

-- ============================================================
-- REPOSITORIES TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS repositories (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  github_url      TEXT NOT NULL,
  owner           VARCHAR(255) NOT NULL,
  name            VARCHAR(255) NOT NULL,
  full_name       VARCHAR(511) NOT NULL,
  description     TEXT,
  language        VARCHAR(100),
  stars           INTEGER DEFAULT 0,
  forks           INTEGER DEFAULT 0,
  open_issues     INTEGER DEFAULT 0,
  default_branch  VARCHAR(100) DEFAULT 'main',
  is_private      BOOLEAN DEFAULT FALSE,
  github_created  TIMESTAMPTZ,
  github_updated  TIMESTAMPTZ,
  last_analyzed   TIMESTAMPTZ,
  status          VARCHAR(20) DEFAULT 'pending'
                  CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, full_name)
);

CREATE INDEX idx_repos_user_id   ON repositories(user_id);
CREATE INDEX idx_repos_full_name ON repositories(full_name);
CREATE INDEX idx_repos_status    ON repositories(status);

-- ============================================================
-- COMMITS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS commits (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  repo_id         UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  sha             VARCHAR(40) NOT NULL,
  message         TEXT,
  author_name     VARCHAR(255),
  author_email    VARCHAR(255),
  author_login    VARCHAR(255),
  committed_at    TIMESTAMPTZ,
  additions       INTEGER DEFAULT 0,
  deletions       INTEGER DEFAULT 0,
  files_changed   INTEGER DEFAULT 0,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(repo_id, sha)
);

CREATE INDEX idx_commits_repo_id      ON commits(repo_id);
CREATE INDEX idx_commits_committed_at ON commits(committed_at DESC);
CREATE INDEX idx_commits_author_login ON commits(author_login);

-- ============================================================
-- CONTRIBUTORS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS contributors (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  repo_id         UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  login           VARCHAR(255) NOT NULL,
  avatar_url      TEXT,
  profile_url     TEXT,
  commit_count    INTEGER DEFAULT 0,
  additions       INTEGER DEFAULT 0,
  deletions       INTEGER DEFAULT 0,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(repo_id, login)
);

CREATE INDEX idx_contributors_repo_id ON contributors(repo_id);

-- ============================================================
-- FILE METRICS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS file_metrics (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  repo_id         UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  file_path       TEXT NOT NULL,
  file_type       VARCHAR(50),
  change_count    INTEGER DEFAULT 0,
  last_modified   TIMESTAMPTZ,
  is_test_file    BOOLEAN DEFAULT FALSE,
  risk_level      VARCHAR(20) DEFAULT 'low'
                  CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(repo_id, file_path)
);

CREATE INDEX idx_file_metrics_repo_id    ON file_metrics(repo_id);
CREATE INDEX idx_file_metrics_risk_level ON file_metrics(risk_level);
CREATE INDEX idx_file_metrics_is_test    ON file_metrics(is_test_file);

-- ============================================================
-- ANALYSIS RESULTS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS analysis_results (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  repo_id               UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,

  -- Health Scores
  health_score          NUMERIC(5,2) DEFAULT 0,
  devops_score          NUMERIC(5,2) DEFAULT 0,
  qa_score              NUMERIC(5,2) DEFAULT 0,
  activity_score        NUMERIC(5,2) DEFAULT 0,

  -- Code Metrics
  total_commits         INTEGER DEFAULT 0,
  total_contributors    INTEGER DEFAULT 0,
  active_contributors   INTEGER DEFAULT 0,
  avg_commits_per_week  NUMERIC(8,2) DEFAULT 0,
  total_files           INTEGER DEFAULT 0,
  test_files_count      INTEGER DEFAULT 0,
  test_coverage_estimate NUMERIC(5,2) DEFAULT 0,

  -- Risk Analysis
  high_risk_files       INTEGER DEFAULT 0,
  risk_level            VARCHAR(20) DEFAULT 'low'
                        CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
  risk_flags            JSONB DEFAULT '[]',

  -- DevOps Readiness
  has_dockerfile        BOOLEAN DEFAULT FALSE,
  has_cicd              BOOLEAN DEFAULT FALSE,
  has_env_config        BOOLEAN DEFAULT FALSE,
  has_readme            BOOLEAN DEFAULT FALSE,
  has_license           BOOLEAN DEFAULT FALSE,
  has_gitignore         BOOLEAN DEFAULT FALSE,
  devops_suggestions    JSONB DEFAULT '[]',

  -- AI Insights
  ai_insights           JSONB DEFAULT '[]',
  summary               TEXT,

  -- Commit Frequency Data (JSON arrays for charts)
  daily_commits         JSONB DEFAULT '{}',
  weekly_commits        JSONB DEFAULT '{}',
  contributor_breakdown JSONB DEFAULT '[]',

  analyzed_at           TIMESTAMPTZ DEFAULT NOW(),
  created_at            TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_analysis_repo_id     ON analysis_results(repo_id);
CREATE INDEX idx_analysis_analyzed_at ON analysis_results(analyzed_at DESC);

-- ============================================================
-- REFRESH TRIGGER: updated_at
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_repos_updated_at
  BEFORE UPDATE ON repositories
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ============================================================
-- ENHANCEMENT MIGRATION: Explainability + History
-- ============================================================

-- Add score explanation JSONB columns to analysis_results
ALTER TABLE analysis_results
  ADD COLUMN IF NOT EXISTS risk_score_explanation  JSONB DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS devops_score_explanation JSONB DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS qa_score_explanation     JSONB DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS error_message            TEXT;

-- Add error tracking to repositories
ALTER TABLE repositories
  ADD COLUMN IF NOT EXISTS last_error TEXT;

-- ============================================================
-- HEALTH SCORE HISTORY TABLE (for trend chart - Wow Feature C)
-- Every completed analysis appends a row here
-- ============================================================
CREATE TABLE IF NOT EXISTS health_score_history (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  repo_id        UUID NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
  health_score   NUMERIC(5,2) NOT NULL,
  devops_score   NUMERIC(5,2) DEFAULT 0,
  qa_score       NUMERIC(5,2) DEFAULT 0,
  activity_score NUMERIC(5,2) DEFAULT 0,
  total_commits  INTEGER DEFAULT 0,
  recorded_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hsh_repo_id    ON health_score_history(repo_id);
CREATE INDEX IF NOT EXISTS idx_hsh_recorded_at ON health_score_history(recorded_at DESC);
