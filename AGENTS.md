# AGENTS.md — Agent Guidelines for ēdiens

Project: **"ēdiens — єдиний хаб для управління запасами продуктів, підрахунку макросів та рекомендацій рецептів"**.

---

## 1. Branching & Git Policy

- **`main` is the primary integration branch.** The `develop` branch is retired and must not be used.
- **Do not push unreviewed changes directly to `main`.** Create a dedicated branch from `main` (`feat/...`, `fix/...`, `chore/...`, `docs/...`) for all work and merge via pull request.
- Use **Conventional Commits** (e.g., `feat: ...`, `fix: ...`, `chore: ...`, `docs: ...`).
- Run `./scripts/verify.sh` before finishing code changes.

---

## 2. Development Workflow (BMAD Method)

This repository uses **BMAD Method (v7)** skills installed in `.agents/skills/` (configured for Antigravity).

- Use BMAD skills (`bmad`, `bmad-agent-analyst`, `bmad-agent-pm`, `bmad-agent-architect`, `bmad-agent-po`, `bmad-agent-dev`, `bmad-build`, `bmad-review`, etc.) for planning, specification, implementation, and review.
- Run `bmad setup` (or `bmad-project-context`) to configure or refresh BMAD workspace settings and project context.

---

## 3. Reference & Legacy Files

- `.agents/KNOWLEDGE.md`: Existing domain rules, tech stack, APIs, and data models (reference material).
- `.agents/WORKFLOW.md`, `.agents/tasks/*.json`, and `./scripts/claim-task.sh`: **Retired** legacy multi-PC `develop` task-locking artifacts kept for historical reference. Do not use the old task-locking protocol.
