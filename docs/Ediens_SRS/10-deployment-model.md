# 10. Модель розгортання та інфраструктури (Deployment & Infrastructure Model)

> **Статус:** Фактична специфікація за кодом (`compose.yaml`, `compose.monitoring.yaml`, `Dockerfile`, `infra/nginx/nginx.conf`, `.github/workflows/ci-cd.yml`)  
> **Версія:** 4.0.0  
> **Модуль SRS:** Розділ 10 (Стандартна інфраструктурна діаграма проекту, пояснення всіх типів ресурсів, мережі, томи, сайзинг та CI/CD)  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Архітектура розгортання

Проект **ēdiens** розгортається на self-hosted сервері (Linux хост у `/opt/ediens`) у вигляді двох пов'язаних стеків **Docker Compose** у спільній bridge-мережі `ediens-network`:
1. **Основний стек (`compose.yaml`):** `ediens-web` (Nginx Alpine + React 19 SPA), `ediens-api` (.NET 8 Web API), `ediens-postgres` (PostgreSQL 17 Alpine), `ediens-redis` (Redis 7 Alpine з AOF).
2. **Стек спостережуваності (`compose.monitoring.yaml`):** `ediens-prometheus` (v2.54.1), `ediens-alertmanager` (v0.27.0), `ediens-grafana` (11.2.0).
3. **CI/CD та безпечний адмін-доступ (`.github/workflows/ci-cd.yml`):** GitHub Actions (`verify` $\to$ `deploy`) підключається до сервера через **Tailscale WireGuard VPN** (`tag:ci`), оновлює секрети в `/opt/ediens/.env` (`chmod 600`) і перезбирає контейнери.

---

## 2. Стандартна інфраструктурна діаграма проекту

```mermaid
flowchart TB
    subgraph External ["Зовнішні клієнти, CI/CD та SaaS API"]
        Users["<b>End Users</b><br/>Web Browser / Mobile PWA<br/>(React 19 SPA)"]
        GH["<b>GitHub Actions CI/CD</b><br/>Job: verify (./scripts/verify.sh)<br/>Job: deploy (checkout main)"]
        Gemini["<b>Google Gemini Vision API</b><br/>gemini-3.8-flash + Fallbacks<br/>(Meal Photo & Receipt OCR)"]
        OFF["<b>Open Food Facts API</b><br/>world.openfoodfacts.org<br/>(EAN-8/13 Nutrition Lookup)"]
    end

    subgraph VPN ["Адміністративний та Deploy-периметр"]
        TS["<b>Tailscale WireGuard VPN</b><br/>OAuth tag:ci -> SSH до хоста"]
    end

    subgraph Host ["Homeserver (/opt/ediens) — Docker Network: ediens-network (bridge)"]
        subgraph WebTier ["1. Ingress & Static Web Tier"]
            Web["<b>ediens-web</b> (Nginx Alpine)<br/>Host Port: 8088 -> :80<br/>Limits: 0.5 vCPU / 256 MB<br/>React 19 SPA + /api/* Proxy (10m)<br/>Healthcheck: wget localhost:80"]
        end

        subgraph AppTier ["2. Application Compute Tier"]
            Api["<b>ediens-api</b> (.NET 8 Minimal API)<br/>Host Port: 8089 -> :8080<br/>Limits: 1.5 vCPU / 1024 MB<br/>10 Vertical Slices, /health, /metrics<br/>Healthcheck: curl localhost:8080/health"]
        end

        subgraph DataTier ["3. Stateful Data & Cache Tier"]
            PG[("<b>ediens-postgres</b> (postgres:17-alpine)<br/>Host Port: 5432 -> :5432<br/>Limits: 1.0 vCPU / 1024 MB<br/>18 Tables, xmin OCC, ACID<br/>Healthcheck: pg_isready")]
            Redis[("<b>ediens-redis</b> (redis:7-alpine)<br/>Host Port: 6379 -> :6379<br/>Limits: 0.5 vCPU / 512 MB<br/>--appendonly yes (AOF)<br/>Healthcheck: redis-cli ping")]
        end

        subgraph Volumes ["4. Persistent Docker Volumes"]
            VolPG[("ediens_pgdata<br/>/var/lib/postgresql/data")]
            VolRedis[("ediens_redisdata<br/>/data")]
            VolProm[("ediens_promdata<br/>/prometheus")]
            VolAM[("ediens_alertmanagerdata<br/>/alertmanager")]
            VolGraf[("ediens_grafdata<br/>/var/lib/grafana")]
        end

        subgraph MonTier ["5. Observability Tier (compose.monitoring.yaml)"]
            Prom["<b>ediens-prometheus</b> (v2.54.1)<br/>Port: 9090 -> :9090<br/>Limits: 0.75 vCPU / 512 MB<br/>Scrape: 5s (API) / 10s (Global)"]
            AM["<b>ediens-alertmanager</b> (v0.27.0)<br/>Port: 9093 -> :9093<br/>Limits: 0.25 vCPU / 128 MB<br/>Routing & Inhibit Rules"]
            Graf["<b>ediens-grafana</b> (11.2.0)<br/>Port: 3000 -> :3000<br/>Limits: 0.5 vCPU / 256 MB<br/>Dashboard: ediens_overview.json"]
        end
    end

    %% Потоки трафіку
    Users -->|"HTTP :8088 -> :80"| Web
    Web -->|"HTTP Proxy /api/*, /health, /swagger"| Api
    Api -->|"EF Core 8 / Npgsql (TCP/5432)"| PG
    Api -->|"StackExchange.Redis (TCP/6379)"| Redis
    Api -->|"Outbound HTTPS (Google.GenAI)"| Gemini
    Api -->|"Outbound HTTPS (Timeout 4s)"| OFF

    %% CI/CD
    GH -->|"Tailscale OAuth (tag:ci)"| TS
    TS -->|"SSH: .env (600) + docker compose up -d --build"| Host

    %% Томи
    PG --- VolPG
    Redis --- VolRedis
    Prom --- VolProm
    AM --- VolAM
    Graf --- VolGraf

    %% Моніторинг
    Prom -->|"GET /metrics (5s)"| Api
    Prom -->|"alert_rules.yml"| AM
    Graf -->|"PromQL"| Prom
```

> **Графічний PNG-артефакт:** Генерується скриптом [`scripts/generate_infra_diagram.py`](../../scripts/generate_infra_diagram.py) у `docs/Ediens_SRS/infrastructure_diagram.png` (потребує `graphviz` та Python-пакета `diagrams`).

---

## 3. Пояснення типів інфраструктурних ресурсів (Resource Types)

| Тип ресурсу | Конкретний ресурс у проекті | Образ / Версія | Порти (Host : Container) | Ліміти ресурсів (CPU / RAM) | Роль та технічні деталі |
| :--- | :--- | :--- | :---: | :---: | :--- |
| **Web Server & Reverse Proxy** | `ediens-web` (`infra/nginx/nginx.conf`, `Dockerfile` target `web`) | `nginx:alpine` (Node 22 build $\to$ Nginx) | `8088:80` | `0.5` / `256M` | Роздає статику React 19 SPA (Gzip level 6, 1y cache для хеш-асетів, `no-cache` для `/sw.js` і `/manifest.webmanifest`), проксує `/api/*` (`client_max_body_size 10m`, затирання `X-User-Id`), обмежує `/metrics` мережами RFC 1918. |
| **Application Compute (Stateless API)** | `ediens-api` (`src/Ediens.Api`, `Dockerfile` target `api`) | `.NET 8` (`mcr.microsoft.com/dotnet/aspnet:8.0`) | `8089:8080` | `1.5` / `1024M` | Обслуговує 10 вертикальних слайсів REST API, JWT/Argon2id автентифікацію, `SlidingWindowRateLimiter`, `IdempotencyMiddleware`, міграції EF Core та сидінг при старті, `/health` і `/metrics`. |
| **Relational Database (OLTP)** | `ediens-postgres` | `postgres:17-alpine` | `5432:5432` | `1.0` / `1024M` | Основне сховище для всіх 18 таблиць, ACID-транзакцій, `xmin` OCC, `CHECK` обмежень і часткових FEFO-індексів. Healthcheck: `pg_isready` (5s). |
| **In-Memory Cache & State Store** | `ediens-redis` | `redis:7-alpine` (`--appendonly yes`) | `6379:6379` | `0.5` / `512M` | `IDistributedCache` з префіксом `Ediens:`: кеш відкликання JWT (`15m`), L2 ідемпотентності (`24h`), штрих-кодів (`24h`) та AI Vision відповідей (`10m`). Healthcheck: `redis-cli ping` (5s). |
| **Persistent Block Storage (Volumes)** | `ediens_pgdata`, `ediens_redisdata`, `ediens_promdata`, `ediens_alertmanagerdata`, `ediens_grafdata` | Docker Named Volumes | — | Диск хоста | Забезпечують збереження стану БД, AOF-журналу Redis, часових рядів Prometheus, стану Alertmanager і дашбордів Grafana між перезапусками контейнерів. |
| **Virtual Private Network (Bridge)** | `ediens-network` | Docker `bridge` driver | — | — | Ізольована мережа контейнерів для звернення за іменами сервісів (`postgres`, `redis`, `ediens-api`, `alertmanager`). |
| **Monitoring & TSDB** | `ediens-prometheus` (`infra/monitoring/prometheus/`) | `prom/prometheus:v2.54.1` | `9090:9090` | `0.75` / `512M` | Опитує `ediens-api:8080/metrics` кожні `5s`, оцінює `alert_rules.yml` кожні `10s`. |
| **Alert Routing** | `ediens-alertmanager` (`infra/monitoring/alertmanager/`) | `prom/alertmanager:v0.27.0` | `9093:9093` | `0.25` / `128M` | Групує алерти (`group_wait: 10s`, `group_interval: 30s`), пригнічує `warning` при активному `critical` (`inhibit_rules`). |
| **Observability Visualization** | `ediens-grafana` (`infra/monitoring/grafana/`) | `grafana/grafana:11.2.0` | `3000:3000` | `0.5` / `256M` | Авто-провізіонований дашборд `ediens_overview.json` для візуалізації метрик Prometheus. |
| **CI/CD & VPN Tunnel** | GitHub Actions + Tailscale (`tag:ci`) | `ubuntu-latest` + `tailscale/github-action@v3` | — | — | Виконує `./scripts/verify.sh` перед деплоєм, безпечно доставляє `GEMINI_API_KEY` у `/opt/ediens/.env` (`chmod 600`) і запускає `docker compose up -d --build`. |
| **External SaaS APIs** | Google Gemini Vision API & Open Food Facts API | Outbound HTTPS | `:443` | — | Зовнішній мультимодальний аналіз фото страв/чеків (`gemini-3.8-flash`) та пошук штрих-кодів EAN-8/13 (`world.openfoodfacts.org`). |

---

## 4. Порядок запуску, перевірка здоров'я та обмеження поточної конфігурації

1. **Залежності запуску (`depends_on`):** `ediens-postgres` та `ediens-redis` проходять healthcheck першими $\to$ стартує `ediens-api` (виконує `MigrateAsync()` та `DbInitializer.SeedAsync()`) $\to$ після `/health == 200` стартує `ediens-web`.
2. **Відомі аспекти та резервне копіювання:**
   - У `compose.yaml` та `compose.monitoring.yaml` порти `5432`, `6379`, `8089`, `9090`, `9093`, `3000` опубліковані на хості (деталі ризиків та харденінгу див. у [09-security-model.md — `T-02`](./09-security-model.md#3-план-помякшення-15-найкритичніших-загроз-mitigation-plan)), а `CorsSettings__AllowedOrigins` і TLS-термінація потребують зовнішнього TLS-проксі при виході в публічну мережу.
   - У `.github/workflows/ci-cd.yml` (рядок 56) умова `deploy` без дужок навколо `github.ref == 'refs/heads/main'` потребує виправлення, щоб `push`/`workflow_dispatch` у `develop` не запускали деплой `main`.
   - Загальний бюджет лімітів усіх 7 контейнерів (`compose.yaml` + `compose.monitoring.yaml`): **$5.0\text{ vCPU}$** та **$3712\text{ MB}$ (~$3.6\text{ GB}$) RAM**.
   - **Резервне копіювання та відновлення PostgreSQL (`ediens_pgdata`):**
     ```bash
     # Резервна копія:
     docker compose exec -T postgres pg_dump -U postgres -d ediens -F c | gzip -9 > ediens_backup_$(date -u +%Y%m%d_%H%M%SZ).sql.gz
     # Відновлення:
     gunzip -c ediens_backup.sql.gz | docker compose exec -T postgres pg_restore -U postgres -d ediens --clean --if-exists
     ```
