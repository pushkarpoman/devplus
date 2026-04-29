# ============================================================
# DevPulse – Makefile
# Shortcuts for common development tasks
# ============================================================

.PHONY: help setup dev prod test clean logs shell-backend shell-db

# Default target
help:
	@echo ""
	@echo "  DevPulse – Available Commands"
	@echo "  ─────────────────────────────────────────"
	@echo "  make setup        Copy .env files and install deps"
	@echo "  make dev          Start full stack in development mode"
	@echo "  make prod         Start full stack in production mode"
	@echo "  make test         Run all backend tests"
	@echo "  make test-unit    Run unit tests only"
	@echo "  make test-int     Run integration tests only"
	@echo "  make logs         Tail all service logs"
	@echo "  make clean        Stop and remove all containers + volumes"
	@echo "  make shell-back   Open shell in backend container"
	@echo "  make shell-db     Open psql in postgres container"
	@echo "  make db-migrate   Run SQL schema against local DB"
	@echo ""

setup:
	@echo "→ Setting up environment files..."
	@cp -n backend/.env.example backend/.env || true
	@cp -n frontend/.env.example frontend/.env || true
	@echo "→ Installing backend dependencies..."
	@cd backend && npm install
	@echo "→ Installing frontend dependencies..."
	@cd frontend && npm install
	@echo "✅ Setup complete! Edit backend/.env with your secrets."

dev:
	docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build

prod:
	docker compose up --build -d
	@echo "✅ DevPulse running at http://localhost"

stop:
	docker compose down

clean:
	docker compose down -v --remove-orphans
	@echo "✅ All containers and volumes removed"

test:
	cd backend && npm test

test-unit:
	cd backend && npm run test:unit

test-int:
	cd backend && npm run test:integration

test-coverage:
	cd backend && npm run test:coverage

logs:
	docker compose logs -f --tail=100

shell-back:
	docker compose exec backend sh

shell-db:
	docker compose exec postgres psql -U devpulse_user -d devpulse

db-migrate:
	@echo "→ Running schema migration..."
	psql "$(DATABASE_URL)" -f backend/src/config/schema.sql
	@echo "✅ Schema applied"

lint:
	cd backend  && npm run lint || true
	cd frontend && npm run lint || true

build-images:
	docker compose build

pull-images:
	docker compose pull

ps:
	docker compose ps
