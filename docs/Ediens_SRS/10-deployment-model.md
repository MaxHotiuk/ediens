# 10. Модель розгортання та інфраструктури (Deployment & Infrastructure Model)

> **Статус:** Актуальна специфікація, синхронізована з `compose.yaml`, `compose.monitoring.yaml`, `infra/nginx/nginx.conf`, `.github/workflows/ci-cd.yml`  
> **Версія:** 3.0.0  
> **Модуль SRS:** Розділ 10 (Поточна контейнеризована топологія + Стандартна хмарна AWS-архітектура + Каталог типів ресурсів та сайзинг)  
> **Зв'язок із вимогами:** NFR-01, NFR-03, NFR-04, NFR-05, NFR-06  
> **Стандарти:** AWS Well-Architected Framework, CIS Docker Benchmark v1.6, 12-Factor App, Docker Compose v2  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [11. Functional Analytics](./11-analytics-model.md) · [12. Monitoring & Alerting](./12-monitoring-alerting-model.md)

---

## 1. Огляд інфраструктурної стратегії

Інфраструктура платформи **ēdiens** спроектована у двох еквівалентних, переносимих профілях:
1. **Поточний Production / Self-Hosted профіль (`compose.yaml` + `compose.monitoring.yaml`):** Повністю контейнеризований стек на Ubuntu Linux сервері (Docker Compose v2), доступний через Cloudflare Edge/Tunnel без відкритих публічних портів, із автоматизованим CI/CD-деплоєм через GitHub Actions та Tailscale WireGuard VPN (`tag:ci`).
2. **Цільова стандартна хмарна архітектура (AWS Multi-AZ Reference Architecture):** Горизонтально масштабоване розгортання в AWS VPC у двох зонах доступності (Availability Zones `eu-central-1a` / `eu-central-1b`) із managed-сервісами (CloudFront, WAF, ALB, ECS Fargate, RDS PostgreSQL 17 Multi-AZ, ElastiCache Redis 7, Secrets Manager, S3, Managed Prometheus/Grafana) для навантаження $> 10\,000$ активних домогосподарств.

---

## 2. Поточна контейнеризована інфраструктурна діаграма (`compose.yaml` + `compose.monitoring.yaml`)

Нижче відображено фактичну продакшн-топологію, реалізовану у репозиторії (`compose.yaml`, `compose.monitoring.yaml`, `.github/workflows/ci-cd.yml`). Демони `cloudflared` і `tailscaled` працюють як системні служби хоста (systemd) поза `compose.yaml`.

```mermaid
flowchart TB
    subgraph External ["Зовнішній периметр"]
        Browser["Користувачі (React 19 PWA)"]
        GH["GitHub Actions CI/CD<br/>(verify.sh -> Tailscale tag:ci)"]
        GeminiExt["Google Gemini Vision API<br/>(gemini-3.8-flash)"]
        OFFExt["Open Food Facts API"]
    end

    subgraph Edge ["Zero-Trust Edge (Host Systemd Daemons)"]
        CF["Cloudflare Edge + cloudflared<br/>(TLS 1.3, WAF, Host Daemon)"]
        TS["Tailscale WireGuard VPN<br/>(Host Daemon: Admin & CI SSH)"]
    end

    subgraph DockerHost ["Production Host (Docker Engine / Network: ediens-network)"]
        Nginx["<b>ediens-web</b> (Nginx Alpine)<br/>Port 8088->80 | 0.5 CPU / 256M<br/>React 19 SPA + /api/* Proxy (10m)"]
        Api["<b>ediens-api</b> (.NET 8 Kestrel)<br/>Port 8089->8080 | 1.5 CPU / 1024M<br/>10 Vertical Slices, /health, /metrics"]
        PG[("<b>ediens-postgres</b> (PostgreSQL 17 Alpine)<br/>Port 5432 | 1.0 CPU / 1024M<br/>Volume: ediens_pgdata")]
        Redis[("<b>ediens-redis</b> (Redis 7 Alpine, AOF)<br/>Port 6379 | 0.5 CPU / 512M<br/>Volume: ediens_redisdata")]

        subgraph Monitoring ["compose.monitoring.yaml"]
            Prom["<b>ediens-prometheus</b> (v2.54.1)<br/>Port 9090 | 0.75 CPU / 512M<br/>Volume: ediens_promdata"]
            AM["<b>ediens-alertmanager</b> (v0.27.0)<br/>Port 9093 | 0.25 CPU / 128M<br/>Volume: ediens_alertmanagerdata"]
            Graf["<b>ediens-grafana</b> (11.2.0)<br/>Port 3000 | 0.5 CPU / 256M<br/>Volume: ediens_grafdata"]
        end
    end

    Browser -->|HTTPS| CF --> Nginx
    GH -->|Tailscale OAuth| TS -->|SSH + .env chmod 600| DockerHost
    Nginx -->|HTTP :8080| Api
    Api -->|Npgsql TCP/5432| PG
    Api -->|StackExchange.Redis TCP/6379| Redis
    Api -->|HTTPS| GeminiExt
    Api -->|HTTPS| OFFExt
    Prom -->|Scrape /metrics 5s| Api
    Prom -->|Alerts| AM
    Graf -->|PromQL| Prom
```

> **Графічна діаграма високої роздільної здатності (поточний стек):** Генерується скриптом [`scripts/generate_infra_diagram.py`](../../scripts/generate_infra_diagram.py) у файл `docs/Ediens_SRS/infrastructure_diagram.png` (потребує `graphviz` + `diagrams`).

---

## 3. Стандартна хмарна інфраструктурна діаграма (AWS Multi-AZ Reference)

Нижче наведено стандартну багатошарову хмарну інфраструктурну діаграму проекту **ēdiens** (за референсною моделлю AWS Cloud Architecture з поділом на Edge/CDN, Public Subnets, Private Application Subnets, Private Data Subnets, Security/Secrets та Observability):

```mermaid
flowchart TB
    subgraph Internet ["Public Internet"]
        Users["End Users<br/>(Web Browser / Mobile PWA)"]
        DevOps["DevOps / GitHub Actions CI/CD"]
    end

    subgraph EdgeAWS ["AWS Edge & DNS Layer"]
        R53["Amazon Route 53<br/>(DNS + Health Checks)"]
        WAF["AWS WAF & Shield<br/>(L7 DDoS, OWASP CRS)"]
        CF["Amazon CloudFront CDN<br/>(TLS 1.3, HTTP/3, Edge Cache)"]
        S3Web[("Amazon S3<br/>(React 19 SPA Static Bundle)")]
    end

    subgraph VPC ["AWS VPC (10.0.0.0/16 — Region: eu-central-1)"]
        subgraph AZ1 ["Availability Zone A (eu-central-1a)"]
            subgraph PubA ["Public Subnet A (10.0.1.0/24)"]
                ALBA["Application Load Balancer<br/>(HTTPS :443 -> HTTP :8080)"]
                NATA["NAT Gateway A<br/>(Outbound to Gemini / OFF)"]
            end
            subgraph AppA ["Private App Subnet A (10.0.10.0/24)"]
                ECSA["Amazon ECS Fargate<br/>ediens-api (.NET 8)<br/>Auto Scaling Task 1..N"]
            end
            subgraph DataA ["Private Data Subnet A (10.0.20.0/24)"]
                RDSPrimary[("Amazon RDS PostgreSQL 17<br/>Primary Instance<br/>(18 Tables, xmin OCC)")]
                RedisPrimary[("Amazon ElastiCache Redis 7<br/>Primary Node (AOF)<br/>(Revocation, Idempotency, AI Cache)")]
            end
        end

        subgraph AZ2 ["Availability Zone B (eu-central-1b)"]
            subgraph PubB ["Public Subnet B (10.0.2.0/24)"]
                ALBB["ALB Cross-AZ Target"]
                NATB["NAT Gateway B<br/>(HA Outbound)"]
            end
            subgraph AppB ["Private App Subnet B (10.0.11.0/24)"]
                ECSB["Amazon ECS Fargate<br/>ediens-api (.NET 8) + Worker<br/>Auto Scaling Task 1..N"]
            end
            subgraph DataB ["Private Data Subnet B (10.0.21.0/24)"]
                RDSStandby[("Amazon RDS PostgreSQL 17<br/>Synchronous Multi-AZ Standby")]
                RedisReplica[("Amazon ElastiCache Redis 7<br/>Read / Failover Replica")]
            end
        end

        subgraph SharedAWS ["Security, Storage & Observability Services"]
            ECR["Amazon ECR<br/>(Docker Images)"]
            Secrets["AWS Secrets Manager<br/>(JWT_SECRET, GEMINI_API_KEY, DB)"]
            S3Backup[("Amazon S3 Glacier<br/>(Automated DB Backups, 30d)")]
            Obs["Amazon Managed Prometheus,<br/>Alertmanager & Grafana + CloudWatch"]
        end
    end

    subgraph ExternalSaaS ["External Third-Party APIs (HTTPS)"]
        Gemini["Google Gemini Vision API<br/>(gemini-3.8-flash + Fallbacks)"]
        OFF["Open Food Facts API<br/>(EAN-13 Nutrition Catalog)"]
    end

    %% Flows
    Users --> R53 --> WAF --> CF
    CF -->|Static SPA| S3Web
    CF -->|/api/v1/*| ALBA
    CF -->|/api/v1/*| ALBB
    ALBA --> ECSA
    ALBA --> ECSB
    ALBB --> ECSA
    ALBB --> ECSB

    ECSA --> RDSPrimary
    ECSB --> RDSPrimary
    RDSPrimary -.->|Sync Replication| RDSStandby
    RDSPrimary -.->|Daily Snapshot + WAL| S3Backup

    ECSA --> RedisPrimary
    ECSB --> RedisPrimary
    RedisPrimary -.->|Replication| RedisReplica

    ECSA --> NATA --> Gemini
    ECSA --> NATA --> OFF
    ECSB --> NATB --> Gemini
    ECSB --> NATB --> OFF

    Secrets -.->|Env Injection| ECSA
    Secrets -.->|Env Injection| ECSB
    DevOps -->|OIDC Push Image| ECR
    ECR -.->|Pull| ECSA
    ECR -.->|Pull| ECSB
    ECSA -.->|/metrics + Logs| Obs
    ECSB -.->|/metrics + Logs| Obs
```

---

## 4. Детальне пояснення типів інфраструктурних ресурсів (Resource Types & Mapping)

| Тип ресурсу | Поточний Docker-стек (`compose*.yaml`) | Цільовий AWS Cloud ресурс | Призначення та характеристики | Ліміти / Сайзинг (Current) |
| :--- | :--- | :--- | :--- | :--- |
| **DNS & Edge Security** | Cloudflare DNS + WAF + Tunnel | Amazon Route 53 + AWS WAF & Shield | Захист від L7 DDoS, фільтрація OWASP CRS, термінація TLS 1.3, приховування IP хоста. | Managed Edge (SLA 99.99%) |
| **CDN & Static Web Tier** | `ediens-web` (Nginx Alpine, multi-stage `Dockerfile` target `web`) | Amazon CloudFront + Amazon S3 | Роздача скомпільованого React 19 + Vite бандлу, Gzip level 6, immutable cache 1y для хеш-асетів, `no-cache` для `/sw.js` та `/manifest.webmanifest`. | `0.5 vCPU`, `256 MB RAM`, port `8088:80` |
| **Reverse Proxy / Load Balancer** | `ediens-web` (`infra/nginx/nginx.conf`) | Application Load Balancer (ALB, Multi-AZ) | Проксування `/api/*` до `ediens-api:8080`, `client_max_body_size 10m` для фото, затирання `X-User-Id`, обмеження `/metrics` до RFC 1918, таймаути 15s/60s. | У складі `ediens-web` (ALB: auto-scaling) |
| **Application Compute** | `ediens-api` (ASP.NET Core 8 Minimal API, `Dockerfile` target `api`) | Amazon ECS Fargate (Auto Scaling 2..10 tasks across 2 AZ) | Stateless-ядро бізнес-логіки (10 вертикальних слайсів), JWT/Argon2id, Rate Limiter, Idempotency Middleware, авто-міграції EF Core при старті. | `1.5 vCPU`, `1024 MB RAM`, port `8089:8080`, healthcheck `/health` |
| **Relational Database (OLTP)** | `ediens-postgres` (`postgres:17-alpine`) | Amazon RDS for PostgreSQL 17 (Multi-AZ, gp3 NVMe) | Джерело істини для всіх 18 таблиць, ACID-транзакції, `xmin` OCC, часткові індекси FEFO, `CHECK` інваріанти. | `1.0 vCPU`, `1024 MB RAM`, volume `ediens_pgdata`, `pg_isready` 5s |
| **In-Memory Cache & State** | `ediens-redis` (`redis:7-alpine`, `--appendonly yes`) | Amazon ElastiCache for Redis 7 (Replication Group, Multi-AZ) | `IDistributedCache` (`Ediens:`): JWT revocation blacklists, Idempotency L2, кеш штрих-кодів (24h) та AI Vision відповідей (10m). | `0.5 vCPU`, `512 MB RAM`, volume `ediens_redisdata`, `redis-cli ping` 5s |
| **Persistent Block & Backup Storage** | Named Docker Volumes (`ediens_pgdata`, `ediens_redisdata`, `ediens_promdata`, `ediens_alertmanagerdata`, `ediens_grafdata`) | Amazon EBS (gp3) + Amazon S3 (Standard / Glacier 30d) | Персистентне зберігання БД, AOF журналу, TSDB метрик та щоденних стиснутих бекапів `pg_dump`. | NVMe SSD (ротація бекапів 30 діб) |
| **Secrets & Network Access** | GitHub Secrets + `/opt/ediens/.env` (`chmod 600`) + Tailscale WireGuard Mesh VPN | AWS Secrets Manager + IAM Roles + VPC Private Subnets | Ізольована доставка `JWT_SECRET`, `GEMINI_API_KEY`, `POSTGRES_PASSWORD`; адміністративний та CI доступ без відкритого SSH в інтернет. | Zero inbound SSH; ACL `tag:ci`, `tag:admin` |
| **Observability Stack** | `ediens-prometheus` (v2.54.1), `ediens-alertmanager` (v0.27.0), `ediens-grafana` (11.2.0) | Amazon Managed Prometheus (AMP) + Amazon Managed Grafana (AMG) + CloudWatch | Збір `/metrics` (5s/10s), оцінка 10+ правил `alert_rules.yml`, маршрутизація та інгібування алертів, дашборд `ediens_overview.json`. | Prom: `0.75 CPU / 512M`; AM: `0.25 CPU / 128M`; Graf: `0.5 CPU / 256M` |
| **External AI & Data SaaS** | Google Gemini Vision API (`gemini-3.8-flash`) + Open Food Facts API | Outbound HTTPS через NAT Gateway (Multi-AZ) | Мультимодальний OCR чеків, оцінка КБЖВ по фото страви, зовнішній каталог EAN-13. | Pay-per-use / Rate-limited (`ai-vision` 15/m, `barcode` 30/m) |

---

## 5. CI/CD та Disaster Recovery (RTO / RPO)

### 5.1 Конвеєр доставки (`.github/workflows/ci-cd.yml`)
1. **Quality Gate (`verify` job):** Запуск `./scripts/verify.sh` на `ubuntu-latest` (.NET 9/10 з `DOTNET_ROLL_FORWARD=Major`, Node 22): анти-мок та анти-`localStorage` статичні перевірки, `dotnet build`, `dotnet test`, `npm run build` (`tsc -b && vite build`), валідація `compose*.yaml` та моніторинг JSON/YAML.
2. **Secure Delivery (`deploy` job, `needs: verify`):** Підключення до Tailscale VPN (`tag:ci`), атомарна синхронізація `GEMINI_API_KEY` у `/opt/ediens/.env` (`chmod 600`), оновлення коду з `origin/main`, перезбірка `docker compose -f compose.yaml up -d --build --remove-orphans`, очищення старих образів `docker image prune -f`.

### 5.2 Цільові показники аварійного відновлення
- **RTO (Recovery Time Objective):** $\le 15$ хв для повного відновлення на новому хості з `pg_dump` (у AWS Multi-AZ — автоматичний failover RDS/ElastiCache за $\le 60\text{ с}$).
- **RPO (Recovery Point Objective):** $\le 24$ год при щоденному `pg_dump` або $\le 60\text{ с}$ при безперервному архівуванні WAL (у AWS RDS Multi-AZ — $RPO = 0$ при синхронній реплікації).
- **Production Hardening Note (`[Open Action — T-02]`):** У поточному `compose.yaml` порти `5432` (PostgreSQL) та `6379` (Redis) експонуються для зручності локальної розробки; у продакшн-середовищі необхідно додати оверлей `compose.prod.yaml` (прив'язка `127.0.0.1` або закриття зовнішніх портів на користь `ediens-network` + Tailscale).
