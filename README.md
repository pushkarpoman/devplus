# 🚀 DevPulse – AI-Powered Codebase Intelligence & DevOps Analyzer

> A production-ready full-stack platform that analyzes GitHub repositories and provides deep insights into code quality, engineering activity, risk areas, DevOps readiness, and test coverage.

[![CI/CD](https://github.com/your-org/devpulse/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/your-org/devpulse/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## 📸 Features

| Module | What it does |
|--------|-------------|
| **🔐 Auth** | JWT-based signup/login with bcrypt hashing |
| **🔗 GitHub Integration** | Fetches commits, contributors, file tree via GitHub REST API |
| **📊 Code Metrics Engine** | Commit frequency, contributor activity, LOC estimation |
| **⚠️ Risk Analysis Engine** | Rule-based health scoring (0–100), bus factor, churn detection |
| **🚀 DevOps Readiness** | Detects Dockerfile, CI/CD, .env configs with improvement suggestions |
| **🧪 QA Insights** | Test file detection, coverage estimation, framework identification |
| **🤖 AI Insights** | Rule-based human-readable analysis (LLM-upgradeable) |
| **📈 Dashboard** | React SPA with Recharts — commit graphs, pie charts, file metrics |
| **🔄 Background Jobs** | BullMQ + Redis async processing — non-blocking analysis |
| **☁️ DevOps Ready** | Dockerized, GitHub Actions CI/CD, Nginx, multi-stage builds |

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        CLIENT (Browser)                      │
│           React + Vite + Tailwind + Recharts                 │
└─────────────────────┬───────────────────────────────────────┘
                      │ HTTP / REST
┌─────────────────────▼───────────────────────────────────────┐
│                   Nginx Reverse Proxy (:80)                  │
│         Static files + /api → backend:5000                   │
└──────────────┬──────────────────────────────────────────────┘
               │
┌──────────────▼──────────────────────────────────────────────┐
│                  Express API Server (:5000)                   │
│  Auth │ Repos │ Rate Limiting │ JWT │ Error Handling         │
└──────────┬────────────────────────────────────────────────── ┘
           │                    │
    ┌──────▼──────┐    ┌────────▼────────┐
    │  PostgreSQL  │    │     Redis        │
    │  (Neon/PG)   │    │  Cache + Queue   │
    └─────────────┘    └────────┬─────────┘
                                │ BullMQ
                       ┌────────▼─────────┐
                       │  Analysis Worker   │
                       │  (Background Job)  │
                       │                    │
                       │  ① GitHub API     │
                       │  ② MetricsEngine  │
                       │  ③ RiskEngine     │
                       │  ④ DevOpsAnalyzer │
                       │  ⑤ QAAnalyzer    │
                       │  ⑥ AIInsights    │
                       └────────────────────┘
```

---

## 🗄️ Database Schema

```
users          → id, email, username, password_hash, role
repositories   → id, user_id, github_url, owner, name, status
commits        → id, repo_id, sha, message, author, committed_at
contributors   → id, repo_id, login, commit_count
file_metrics   → id, repo_id, file_path, change_count, risk_level
analysis_results → id, repo_id, health_score, devops_score, qa_score,
                   risk_flags (JSONB), ai_insights (JSONB), ...
```

---

## 🚀 Quick Start

### Option A: Docker (Recommended)

```bash
# 1. Clone
git clone https://github.com/your-org/devpulse.git
cd devpulse

# 2. Setup environment
make setup

# 3. Edit backend/.env with your secrets:
#    GITHUB_TOKEN=ghp_...
#    JWT_SECRET=your_secret

# 4. Start everything
make prod
# → Frontend: http://localhost
# → API:      http://localhost/api
```

### Option B: Local Development

```bash
# Prerequisites: Node 20+, PostgreSQL 16, Redis 7

# Backend
cd backend
cp .env.example .env        # Edit with your values
npm install
npm run dev                 # :5000

# Worker (separate terminal)
npm run worker

# Frontend
cd ../frontend
cp .env.example .env
npm install
npm run dev                 # :3000
```

---

## ⚙️ Environment Variables

### Backend (`backend/.env`)

```env
# Server
NODE_ENV=development
PORT=5000

# Database
DATABASE_URL=postgresql://user:pass@localhost:5432/devpulse

# Auth
JWT_SECRET=your_strong_secret_key
JWT_EXPIRES_IN=7d

# Redis
REDIS_URL=redis://localhost:6379

# GitHub API (get from https://github.com/settings/tokens)
# Required scopes: public_repo (for public repos)
GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxx

# CORS
CLIENT_URL=http://localhost:3000

# Logging
LOG_LEVEL=info
LOG_DIR=logs
```

### Frontend (`frontend/.env`)

```env
VITE_API_URL=http://localhost:5000/api
```

---

## 📡 API Reference

### Authentication

```
POST   /api/auth/signup    → Create account
POST   /api/auth/login     → Login, returns JWT
GET    /api/auth/me        → Get current user (auth required)
```

### Repositories

```
GET    /api/repos          → List user's repos
POST   /api/repos          → Add + trigger analysis
GET    /api/repos/:id      → Full analysis data
GET    /api/repos/:id/status → Poll analysis status
POST   /api/repos/:id/analyze → Re-analyze
DELETE /api/repos/:id      → Delete
```

### Example: Add a Repo

```bash
curl -X POST http://localhost:5000/api/repos \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"github_url": "https://github.com/facebook/react"}'
```

### Example: Get Analysis

```bash
curl http://localhost:5000/api/repos/<repo-id> \
  -H "Authorization: Bearer <token>"
```

Response includes:
- `health_score` (0–100)
- `devops_score` (0–100)
- `qa_score` (0–100)
- `risk_flags` (array of rule triggers)
- `ai_insights` (human-readable)
- `daily_commits` / `weekly_commits` (chart data)
- `contributor_breakdown`

---

## 🧪 Testing

```bash
cd backend

# All tests
npm test

# Unit tests only (analysis engines)
npm run test:unit

# Integration tests (API endpoints)
npm run test:integration

# Coverage report
npm run test:coverage
```

**Test Results:**
```
Test Suites: 2 passed
Tests:       39 passed (28 unit + 11 integration)
```

---

## 🐳 Docker Commands

```bash
make dev        # Hot-reload dev mode
make prod       # Production stack
make stop       # Stop services
make clean      # Remove containers + volumes
make logs       # Tail logs
make shell-back # Shell into backend container
make shell-db   # psql into postgres
make test       # Run tests
```

---

## 🔄 CI/CD Pipeline

GitHub Actions workflows:

| Workflow | Trigger | Steps |
|----------|---------|-------|
| `ci-cd.yml` | Push to `main` | Test → Build → Push GHCR → Deploy SSH |
| `pr-check.yml` | Pull Request | Lint → Unit Tests → Docker Validate |

Required GitHub Secrets:
```
DEPLOY_HOST      → Your server IP
DEPLOY_USER      → SSH user
DEPLOY_SSH_KEY   → Private SSH key
GITHUB_TOKEN     → Auto-provided by GH Actions
```

---

## 📊 Scoring Rubric

### Health Score (0–100)
| Factor | Deduction |
|--------|-----------|
| Inactive >1 year | -25 |
| Single contributor | -15 |
| No recent commits | -10 |
| High-churn files | up to -15 |
| 100+ open issues | -10 |

### DevOps Score (0–100)
| Check | Weight |
|-------|--------|
| Dockerfile | 20 |
| CI/CD pipeline | 20 |
| README | 10 |
| .gitignore | 10 |
| .env.example | 10 |
| docker-compose | 8 |

### QA Score (0–100)
| Check | Points |
|-------|--------|
| Any test files | +30 |
| Coverage ≥50% | +20 |
| Coverage ≥80% | +15 |
| Test framework | +20 |
| E2E tests | +15 |

---

## 📁 Project Structure

```
devpulse/
├── backend/
│   ├── src/
│   │   ├── config/         # DB, Redis, schema.sql
│   │   ├── controllers/    # authController, repoController
│   │   ├── middleware/     # auth.js, errorHandler.js, rateLimiter.js
│   │   ├── routes/         # auth.js, repos.js
│   │   ├── services/       # githubService, metricsEngine, riskEngine,
│   │   │                   # devopsAnalyzer, qaAnalyzer, aiInsights
│   │   ├── workers/        # analysisWorker.js (BullMQ)
│   │   ├── utils/          # logger.js
│   │   └── server.js       # Express entry point
│   ├── tests/
│   │   ├── unit/           # engines.test.js (28 tests)
│   │   └── integration/    # api.test.js (11 tests)
│   ├── Dockerfile
│   ├── Dockerfile.worker
│   └── package.json
│
├── frontend/
│   ├── src/
│   │   ├── pages/          # Landing, Login, Signup, Dashboard, RepoDetail
│   │   ├── services/       # api.js (axios + interceptors)
│   │   ├── store/          # authStore.js (Zustand)
│   │   ├── App.jsx         # Router + QueryClient
│   │   ├── main.jsx
│   │   └── index.css       # Tailwind + custom components
│   ├── Dockerfile
│   ├── nginx.conf
│   └── package.json
│
├── .github/
│   └── workflows/
│       ├── ci-cd.yml       # Full CI/CD pipeline
│       └── pr-check.yml    # PR quality gate
│
├── docker-compose.yml      # Production stack
├── docker-compose.dev.yml  # Dev override (hot reload)
├── Makefile                # Developer shortcuts
└── README.md
```

---

## 🎯 Interview Talking Points

**SDE:**
- Modular service architecture with separation of concerns
- JWT auth with middleware chain, bcrypt hashing
- Connection pooling, transaction helper, graceful shutdown

**Data Analyst / Data Engineer:**
- Multi-source data ingestion (GitHub REST API)
- Normalized PostgreSQL schema with JSONB for flexible analytics data
- Time-series commit aggregation (daily/weekly) for trend analysis
- Heuristic LOC estimation from diff stats

**DevOps:**
- Multi-stage Docker builds (smallest production image)
- Full docker-compose orchestration with health checks
- GitHub Actions: test → build → push GHCR → SSH deploy
- Nginx reverse proxy with security headers + gzip
- Redis-backed caching + BullMQ queue with retry/backoff

**QA Engineer:**
- 39 tests (28 unit + 11 integration) with Jest + Supertest
- Dependency mocking for DB/Redis/GitHub in integration tests
- Coverage reporting with `--coverage` flag
- QA analysis engine detects test frameworks & estimates coverage

---

## 📄 License

MIT © 2024 DevPulse
