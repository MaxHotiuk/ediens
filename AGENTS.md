<!-- bmad:context -->
<!-- Verified 2026-12-12 against 481c5e3. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## ediens

Food inventory, macro tracking, and recipe recommendation hub ("ēdiens — єдиний хаб для управління запасами продуктів, підрахунку макросів та рекомендацій рецептів"). Monorepo with a .NET 8 Web API (`src/Ediens.Api/`), React 19 + Vite + Tailwind frontend (`src/ediens-web/`), PostgreSQL + Redis, and xUnit tests (`src/Ediens.Tests/`). Planning artifacts live in `_bmad-output/`; domain specs and API contracts live in `docs/` and `.agents/KNOWLEDGE.md`.

## Policy

- Never push directly to `main` (pushes to `main` trigger automatic production deploy in `.github/workflows/ci-cd.yml`); branch from `main` (`feat/...`, `fix/...`, `chore/...`, `docs/...`) and merge via PR.
- Use Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`).
- Never use `develop` or the retired `.agents/tasks/*.json` / `./scripts/claim-task.sh` locking protocol.
- Do not delete `.agents/WORKFLOW.md`, `.agents/KNOWLEDGE.md`, `.agents/tasks/*.json`, or `scripts/claim-task.sh` without updating `scripts/verify.sh`, which checks that they exist and parse as valid JSON.

## Where things are

- Backend API (.NET 8): `src/Ediens.Api/`
- Frontend PWA (React 19 + Vite): `src/ediens-web/` (UI tokens & component inventory in `docs/DESIGN.md`)
- Tests: `src/Ediens.Tests/`
- OpenAPI & SRS specs: `docs/Ediens_OpenAPI.yaml`, `docs/Ediens_SRS.md`, `.agents/KNOWLEDGE.md`
- BMAD skills & config: `.agents/skills/` and `_bmad/config.toml`

## Running and verifying

- Run `./scripts/verify.sh` before finishing code changes; it runs static anti-mock checks, `dotnet build` / `dotnet test`, `npm run build` (`tsc -b && vite build`), Compose/YAML validation, and monitoring JSON checks.
- Iterate faster with `dotnet test src/Ediens.Tests/Ediens.Tests.csproj` (backend) or `cd src/ediens-web && npm run build` (frontend typecheck + bundle).
- Backend targets `net8.0` (CI runs .NET 9/10 with `DOTNET_ROLL_FORWARD=Major`); frontend uses Node 22.
- Live smoke tests require a running stack: `./scripts/verify.sh --smoke`.

## Conventions that differ from defaults

- In `src/ediens-web/src/`: never add `MOCK_`, `fallbackData`, `fakeApi`, or `catch` blocks returning static `[...]` arrays; `scripts/verify.sh` fails on them.
- In `src/ediens-web/src/{features,pages,api,store}/`: never use `localStorage`, `sessionStorage`, or `useLocalStorage`; persist all domain data through the API and PostgreSQL (`scripts/verify.sh` exits immediately on browser storage).
- Follow Dark Botanical Obsidian tokens and Ukrainian UI copy conventions documented in `docs/DESIGN.md`.

<!-- /bmad:context -->
