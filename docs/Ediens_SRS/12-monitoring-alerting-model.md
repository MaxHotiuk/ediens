# 12. Модель моніторингу, спостережуваності та алертингу (Monitoring & Alerting)

> **Статус:** Актуальна специфікація, синхронізована з `compose.monitoring.yaml`, `infra/monitoring/prometheus/*`, `infra/monitoring/alertmanager/alertmanager.yml`, `Program.cs`  
> **Версія:** 3.0.0  
> **Модуль SRS:** Розділ 12 (Повний каталог 18 операційних метрик `OM-01..OM-18`, архітектура збору, 12 правил алертингу `AL-01..AL-12` із мін/макс порогами та SRE Mitigation Runbooks)  
> **Зв'язок із вимогами:** NFR-01 (Latency), NFR-03 (Resiliency), NFR-04 (Security), NFR-05 (Observability)  
> **Стандарти:** Google SRE Four Golden Signals, OpenTelemetry Semantic Conventions, Prometheus / Alertmanager Best Practices  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md)

---

## 1. Архітектура та механізми збору метрик (Collection Architecture)

Спостережуваність платформи **ēdiens** побудована на стеку **Prometheus v2.54.1 + Alertmanager v0.27.0 + Grafana 11.2.0** (`compose.monitoring.yaml`) у спільній мережі `ediens-network`.

```mermaid
flowchart TB
    subgraph Targets ["Джерела метрик (Instrumented Services & Exporters)"]
        Api["<b>ediens-api (.NET 8)</b><br/>GET :8080/metrics (5s scrape)<br/>• process_cpu/memory, ediens_api_up<br/>• OpenTelemetry ASP.NET Core / Runtime / Custom Meters"]
        Nginx["<b>ediens-web (Nginx) [Target Sidecar]</b><br/>stub_status -> Nginx Exporter<br/>+ access_log (traceparent, 4xx/5xx)"]
        PG["<b>ediens-postgres (PG 17) [Target Sidecar]</b><br/>postgres_exporter (TCP/5432)<br/>pg_stat_activity, pg_stat_database, pg_locks"]
        Redis["<b>ediens-redis (Redis 7) [Target Sidecar]</b><br/>redis_exporter (TCP/6379)<br/>INFO memory, stats, clients"]
        Host["<b>Host / Docker Daemon [Target Sidecar]</b><br/>node_exporter + cAdvisor<br/>CPU, RAM, Disk, Network"]
        Blackbox["<b>Blackbox Exporter [Target Sidecar]</b><br/>Synthetic HTTP Probe /health (15s)"]
    end

    subgraph Collector ["Збір та зберігання"]
        Prom[("<b>ediens-prometheus (v2.54.1)</b><br/>global scrape: 10s | api scrape: 5s<br/>scrape_timeout: 5s | eval: 10s<br/>TSDB retention: 30d (ediens_promdata)")]
    end

    subgraph Routing ["Алертинг та Візуалізація"]
        AM["<b>ediens-alertmanager (v0.27.0)</b><br/>group_wait: 10s, group_interval: 30s<br/>critical -> 30m repeat | warning -> 1h repeat<br/>inhibit_rules: critical suppresses warning"]
        Graf["<b>ediens-grafana (11.2.0)</b><br/>Home: ediens_overview.json<br/>Four Golden Signals + FEFO + AI Vision"]
    end

    Api --> Prom
    Nginx --> Prom
    PG --> Prom
    Redis --> Prom
    Host --> Prom
    Blackbox --> Prom
    Prom -->|"alert_rules.yml"| AM
    Graf -->|"PromQL"| Prom
```

### Як саме збираються метрики:
1. **Pull-модель Prometheus (`infra/monitoring/prometheus/prometheus.yml`):**
   - `ediens-api` опитується по HTTP `GET http://ediens-api:8080/metrics` кожні **5 секунд** (`scrape_timeout: 5s`). Доступ ззовні через Nginx (`/metrics`) закритий ACL-правилом (`allow` лише RFC 1918 + `deny all`).
   - Глобальний інтервал опитування та оцінки правил (`evaluation_interval`) — **10 секунд**.
2. **Інструментування .NET 8 API (`Program.cs`):**
   - `[Implemented]` Базовий текстовий Prometheus-експортер (`/metrics`) вже віддає `ediens_api_up`, `process_cpu_seconds_total`, `process_working_set_bytes` (та stub-лічильники `http_requests_total`, `inventory_concurrency_conflicts_total`).
   - `[Target OTel]` Повний виробничий контур підключається через **OpenTelemetry .NET SDK** (`AddAspNetCoreInstrumentation`, `AddHttpClientInstrumentation`, `AddRuntimeInstrumentation`, `AddNpgsql`, custom `Meter("Ediens.Core.*")`, `AddPrometheusExporter`).
3. **Інфраструктурні sidecar-експортери (`[Target Sidecars]`):** `postgres_exporter`, `redis_exporter`, `nginx-prometheus-exporter`, `node_exporter`/`cAdvisor`, `blackbox_exporter` додаються як сервіси до `compose.monitoring.yaml` і target-и в `prometheus.yml`. У `alertmanager.yml` канали `critical-notifications` та `warning-notifications` наразі є stub-шаблонами (`webhook_configs: []`) для підключення Telegram/PagerDuty webhook URL у продакшні.
4. **Трасування та логи:** Nginx передає W3C заголовок `traceparent` у `ediens-api` та логує його в `access.log`; `EdiensExceptionHandlerMiddleware` включає `traceId` у кожну RFC 9457 відповідь.

---

## 2. Повний каталог операційних метрик (усі 18 метрик `OM-01` .. `OM-18`)

| ID | Назва метрики (Prometheus) | Тип | Виміри (Dimensions / Labels) | Інфраструктурний ресурс | Метод і інтервал збору | Статус | Призначення (Golden Signal) |
| :-: | :--- | :--- | :--- | :--- | :--- | :---: | :--- |
| **OM-01** | `http_server_request_duration_seconds` | Histogram | `http_route`, `http_request_method_name`, `http_response_status_code` | `ediens-api` (.NET 8 Kestrel) | OTel ASP.NET Core (Scrape 5s) | Target OTel | **Latency:** $p50 / p95 / p99$ відповіді API (CRUD $\le 150\text{ ms}$, Smart $\le 800\text{ ms}$). |
| **OM-02** | `http_server_requests_total` | Counter | `http_route`, `http_response_status_code`, `error_code` | `ediens-api` (.NET 8 Kestrel) | OTel ASP.NET Core (Scrape 5s) | Stub $\to$ OTel | **Traffic & Errors:** RPS, частка 4xx та 5xx помилок. |
| **OM-03** | `ediens_api_up` & `up{job="ediens-api"}` | Gauge | `instance`, `environment` | `ediens-api` / Prometheus | `/metrics` (Scrape 5s) | **Implemented** | **Availability:** індикатор живості процесу API (`1` = Up, `0` = Down). |
| **OM-04** | `ediens_concurrency_conflicts_total` | Counter | `entity_type` (`inventory_items`, `prepared_dishes`) | `ediens-api` OCC Middleware | Custom `Counter` (Scrape 5s) | Stub $\to$ OTel | **Errors / Contention:** частота колізій `xmin` (`409 Conflict`). |
| **OM-05** | `ediens_rate_limit_rejections_total` | Counter | `policy_name` (`auth-login`, `auth-sensitive`, `ai-vision`, `barcode`, `sliding`) | `ediens-api` `RateLimiterExtensions` | Custom `Counter` (Scrape 5s) | Target OTel | **Security / Traffic:** відхилення `429 Too Many Requests` за політиками. |
| **OM-06** | `ediens_auth_failed_logins_total` & `ediens_auth_lockouts_total` | Counter | `reason` (`invalid_password`, `locked_out`, `rtr_reuse`) | `ediens-api` `AuthEndpoints` | Custom `Counter` (Scrape 5s) | Target OTel | **Security:** детекція brute-force та атак повторного використання refresh-токенів. |
| **OM-07** | `process_cpu_seconds_total` & `process_working_set_bytes` | Counter / Gauge | `container_name` (`ediens-api`, `ediens-web`) | `.NET 8 CLR` / Docker Cgroups | `/metrics` + cAdvisor (5s/10s) | **Implemented** | **Saturation:** утилізація CPU (ліміт `1.5 vCPU`) та RAM (ліміт `1024M`). |
| **OM-08** | `dotnet_gc_pause_duration_seconds` & `dotnet_threadpool_queue_length` | Histogram / Gauge | `generation` (`gen0`, `gen1`, `gen2`) | `.NET 8` Runtime (GC / ThreadPool) | OTel Runtime (Scrape 5s) | Target OTel | **Saturation:** виявлення Stop-the-World GC-пауз і ThreadPool starvation. |
| **OM-09** | `npgsql_connection_pool_active_connections` & `..._wait_count` | Gauge / Counter | `database`, `pool_name` | EF Core 8 / Npgsql Pool | Npgsql Instrumentation (5s) | Target OTel | **Saturation:** зайнятість пулу підключень (ліміт 100) та черги очікування. |
| **OM-10** | `pg_stat_activity_count` & `pg_locks_count` | Gauge | `datname`, `state` (`active`, `idle in transaction`), `mode` | `ediens-postgres` (PostgreSQL 17) | `postgres_exporter` (10s) | Target Sidecar | **Saturation:** завислі транзакції та блокування рядків/таблиць. |
| **OM-11** | `pg_stat_statements_mean_exec_time_ms` & `pg_stat_database_deadlocks_total` | Gauge / Counter | `datname`, `queryid` | `ediens-postgres` (PostgreSQL 17) | `postgres_exporter` (10s) | Target Sidecar | **Latency & Errors:** повільні SQL-запити та дедлоки `40P01`. |
| **OM-12** | `pg_database_size_bytes` & `node_filesystem_avail_bytes` | Gauge | `datname`, `mountpoint` (`/`, `/var/lib/postgresql/data`) | Host NVMe / `ediens_pgdata` | `node_exporter` + `postgres_exporter` (10s) | Target Sidecar | **Saturation:** зростання БД і залишок вільного дискового простору. |
| **OM-13** | `redis_memory_used_bytes` / `redis_memory_max_bytes` & `redis_connected_clients` | Gauge | `instance`, `role` | `ediens-redis` (Redis 7 AOF) | `redis_exporter` (10s) | Target Sidecar | **Saturation:** заповнення ліміту `512M` та кількість клієнтських сокетів. |
| **OM-14** | `redis_keyspace_hits_total` vs `redis_keyspace_misses_total` | Counter | `instance`, `db` | `ediens-redis` (`IDistributedCache`) | `redis_exporter` (10s) | Target Sidecar | **Efficiency:** Cache Hit Ratio для штрих-кодів, AI-кешу та ідемпотентності. |
| **OM-15** | `ediens_outbox_pending_messages_count` & `..._oldest_unprocessed_age_seconds` | Gauge | `event_type`, `status` | PostgreSQL `outbox_messages` | Outbox Collector (10s) | Target OTel | **Saturation / Lag:** глибина та вік нерозібраної черги Transactional Outbox. |
| **OM-16** | `ediens_gemini_request_duration_seconds`, `..._errors_total` & `..._model_cooldown_active` | Histogram / Counter / Gauge | `operation` (`meal_photo`, `receipt`), `model`, `error_code` | `GeminiVisionService` $\leftrightarrow$ Google Gemini API | Custom OTel Meter (5s) | Target OTel | **External AI Latency & Errors:** час відповіді Gemini, 503-перемикання на `FallbackModels`, таймаути. |
| **OM-17** | `ediens_openfoodfacts_request_duration_seconds` & `..._errors_total` | Histogram / Counter | `status` (`found`, `not_found`, `timeout`, `error`) | `ProductEndpoints` $\leftrightarrow$ Open Food Facts | HttpClient Instrumentation (5s) | Target OTel | **External Data Latency:** затримка та доступність зовнішнього каталогу EAN-13. |
| **OM-18** | `nginx_http_requests_total`, `probe_success` & `probe_http_duration_seconds` | Counter / Gauge / Histogram | `status`, `target` (`/health`) | `ediens-web` (Nginx) / Blackbox | `nginx_exporter` + `blackbox_exporter` (10s) | Target Sidecar | **Availability & Edge Traffic:** наскрізна доступність (1/0) і трафік на вході. |

---

## 3. Матриця правил алертингу (12 правил `AL-01` .. `AL-12`: мін/макс межі, тип і критичність)

Перші 10 правил (`AL-01`..`AL-10`) базуються на [`infra/monitoring/prometheus/alert_rules.yml`](../../infra/monitoring/prometheus/alert_rules.yml) (при синхронізації конфігурації необхідно оновити ціль проби `AL-03` з `/healthz/ready` на `/health` та узгодити пороги `Warning`/`Critical` у `AL-01`, `AL-04`, `AL-07`); правила `AL-11` та `AL-12` додані для покриття Gemini Vision AI та Auth/RTR-безпеки.

| ID | Назва правила | Тип алерту | PromQL умова | Допустимий діапазон (Min .. Max) | Поріг Warning | Поріг Critical | Вікно (`for`) | Критичність | Канал / Повтор (`alertmanager.yml`) |
| :-: | :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **AL-01** | `HighHttp5xxErrorRate` | Error Rate | `(sum(rate(http_server_requests_total{http_response_status_code=~"5.."}[5m])) / (sum(rate(http_server_requests_total[5m])) + 0.001)) * 100` | $0.0\% \dots 0.5\%$ | $> 1.0\%$ | $> 5.0\%$ | `2m` | **P1 (Critical)** | `critical-notifications` (repeat `30m`) |
| **AL-02** | `HighApiLatencyP95` | Latency Threshold | `histogram_quantile(0.95, sum(rate(http_server_request_duration_seconds_bucket[5m])) by (le, http_route))` | $5\text{ ms} \dots 150\text{ ms}$ (CRUD)<br/>$\le 800\text{ ms}$ (Smart) | $> 250\text{ ms}$ | $> 1500\text{ ms}$ | `2m` | **P2 (Warning/Major)** | `warning-notifications` (repeat `1h`) |
| **AL-03** | `EdiensApiDown` | Absence / Heartbeat | `up{job="ediens-api"} == 0 or probe_success{target=~".*/health"} == 0` | $\min = 1, \max = 1$ | — | $== 0$ | `1m` | **P1 (Critical)** | `critical-notifications` (repeat `30m`) |
| **AL-04** | `PostgresConnectionPoolExhaustion` | Saturation Threshold | `(npgsql_connection_pool_active_connections / 100) * 100` | $1\% \dots 60\%$ | $> 80\%$ | $> 92\%$ | `2m` | **P1 (Critical)** | `critical-notifications` (repeat `30m`) |
| **AL-05** | `PostgresDeadlocksDetected` | Event Count | `increase(pg_stat_database_deadlocks_total[5m])` | $0 \dots 0$ | $> 0$ | $> 3$ | `1m` | **P2 (Warning/Major)** | `warning-notifications` (repeat `1h`) |
| **AL-06** | `OutboxProcessingLagHigh` | Queue Backlog / Age | `ediens_outbox_pending_messages_count > 100 or ediens_outbox_oldest_unprocessed_age_seconds > 120` | $0 \dots 20$ msg;<br/>$0 \dots 15\text{ s}$ | $> 50$ msg або $> 60\text{ s}$ | $> 100$ msg або $> 120\text{ s}$ | `5m` | **P2 (Warning/Major)** | `warning-notifications` (repeat `1h`) |
| **AL-07** | `RedisMemorySaturation` | Saturation Threshold | `(redis_memory_used_bytes / redis_memory_max_bytes) * 100` | $5\% \dots 65\%$ | $> 80\%$ | $> 95\%$ | `3m` | **P1 (Critical)** | `critical-notifications` (repeat `30m`) |
| **AL-08** | `HighInventoryConcurrencyConflicts` | Ratio Anomaly | `(rate(ediens_concurrency_conflicts_total[5m]) / (rate(http_server_requests_total{http_request_method_name=~"POST\|PATCH\|PUT"}[5m]) + 0.001)) * 100` | $0.0\% \dots 3.0\%$ | $> 8.0\%$ | $> 15.0\%$ | `2m` | **P2 (Warning/Major)** | `warning-notifications` (repeat `1h`) |
| **AL-09** | `RateLimiterAbuseSpike` | Security Rate | `sum(increase(ediens_rate_limit_rejections_total[1m]))` | $0 \dots 5\text{ req/min}$ | $> 20\text{ req/min}$ | $> 50\text{ req/min}$ | `1m` | **P2 (Warning/Major)** | `warning-notifications` (repeat `1h`) |
| **AL-10** | `HostDiskSpaceExhaustion` | Capacity Threshold | `(node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}) * 100` | $30\% \dots 100\%$ free | $< 15\%$ free | $< 8\%$ free | `5m` | **P1 (Critical)** | `critical-notifications` (repeat `30m`) |
| **AL-11** | `GeminiVisionDegraded` | External Dependency | `(sum(rate(ediens_gemini_errors_total[5m])) / (sum(rate(ediens_gemini_requests_total[5m])) + 0.001)) * 100 > 15 or histogram_quantile(0.95, sum(rate(ediens_gemini_request_duration_seconds_bucket[5m])) by (le)) > 12` | Error $0 \dots 5\%$;<br/>$p95 \le 8\text{ s}$ | Error $> 15\%$ або $p95 > 12\text{ s}$ | Error $> 35\%$ або всі моделі в cooldown | `3m` | **P2 (Major)** | `warning-notifications` (repeat `1h`) |
| **AL-12** | `AuthSecurityAnomalySpike` | Security Event | `increase(ediens_auth_lockouts_total[5m]) > 5 or increase(ediens_auth_failed_logins_total{reason="rtr_reuse"}[5m]) > 0` | Lockouts $0 \dots 2$;<br/>RTR reuse $= 0$ | Lockouts $> 5$ | RTR reuse $> 0$ або Lockouts $> 20$ | `1m` | **P1 (Critical)** | `critical-notifications` (repeat `30m`) |

---

## 4. SRE Mitigation Plan (Покрокові регламенти усунення алертів)

### 4.1 P1 Critical Runbooks (`AL-01`, `AL-03`, `AL-04`, `AL-07`, `AL-10`, `AL-12`)

#### `AL-01` (`HighHttp5xxErrorRate`)
1. Перевірити останні винятки у логах: `docker compose logs --tail=200 ediens-api | grep -iE "fail|crit|exception"`.
2. Перевірити зв'язок із PostgreSQL та Redis: `curl -s http://localhost:8089/health` та `docker compose exec ediens-postgres pg_isready`.
3. Якщо збій почався одразу після деплою — виконати негайний відкат (`git checkout HEAD~1 && docker compose -f compose.yaml up -d --build`) і зафіксувати постмортем.

#### `AL-03` (`EdiensApiDown`)
1. Перевірити стан контейнерів: `docker compose ps` та причину зупинки (`docker inspect ediens-api --format '{{.State.OOMKilled}} {{.State.ExitCode}}'`).
2. Якщо `OOMKilled == true` — перевірити пікове споживання RAM (розмір фото у `AiEndpoints`), тимчасово підняти ліміт `memory: 1536M` у `compose.yaml`.
3. Якщо контейнер живий, але не відповідає ззовні — перевірити `ediens-web` (`docker compose logs ediens-web`) і службу `cloudflared`, потім виконати `docker compose restart ediens-api ediens-web && ./scripts/verify.sh --smoke`.

#### `AL-04` (`PostgresConnectionPoolExhaustion`)
1. Перевірити стан сесій: `SELECT count(*), state FROM pg_stat_activity GROUP BY state;`.
2. Завершити завислі `idle in transaction` (> 60с): `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE state = 'idle in transaction' AND now() - state_change > interval '60 seconds';`.
3. При легітимному піку навантаження — збільшити `Maximum Pool Size` у connection string та перевірити тривалі запити у `pg_stat_statements`.

#### `AL-07` (`RedisMemorySaturation`)
1. Діагностувати пам'ять і найбільші ключі: `docker compose exec ediens-redis redis-cli info memory` та `redis-cli --bigkeys`.
2. Очистити лише некритичні кеші штрих-кодів / AI-відповідей (не зачіпаючи `jwt:revoked_*`): `docker compose exec ediens-redis redis-cli --scan --pattern "Ediens:ai:*" | xargs -r -L 100 docker compose exec -T ediens-redis redis-cli del`.
3. Перевірити `maxmemory-policy allkeys-lru` і за потреби збільшити ліміт RAM Redis до `768M`.

#### `AL-10` (`HostDiskSpaceExhaustion`)
1. Перевірити диски: `df -h / /var/lib/docker` та розміри томів `docker system df`.
2. Видалити невикористані образи й кеш збірки (без видалення томів!): `docker image prune -af && docker builder prune -af`.
3. Очистити старі бекапи `/backups/postgres` старше 14 діб і великі контейнерні логи.

#### `AL-12` (`AuthSecurityAnomalySpike`)
1. При `rtr_reuse > 0`: перевірити `refresh_tokens` (`RevokedReason`, `CreatedByIp`, `UserAgent`) і впевнитися, що вся `FamilyId` відкликана та записана в Redis `jwt:revoked_family:*`.
2. При масових `lockouts`: виділити атакуючі IP у `/var/log/nginx/access.log` та заблокувати їх у Cloudflare WAF / firewall хоста.
3. Сповістити постраждалих користувачів про необхідність зміни пароля (автоматична ротація `SecurityStamp`).

### 4.2 P2 Major Runbooks (`AL-02`, `AL-05`, `AL-06`, `AL-08`, `AL-09`, `AL-11`)

#### `AL-02` (`HighApiLatencyP95`)
1. Виявити повільний `http_route` через `topk(5, ...)` у Prometheus.
2. Перевірити повільні SQL-запити у `pg_stat_activity` (> 1с) та використання індексу `idx_inventory_fefo`.
3. Якщо латентність зросла на AI-ендпоінтах — перевірити `AL-11` та Redis cache hit ratio (`OM-14`).

#### `AL-05` (`PostgresDeadlocksDetected`)
1. Отримати граф блокування: `docker compose logs ediens-postgres | grep -A 10 "deadlock detected"`.
2. Перевірити детермінований порядок блокування рядків у списанні партій (`ORDER BY "ExpiresAt" ASC, "Id" ASC`).
3. За потреби тимчасово обмежити конкурентність запису та випустити фікс порядку сортування.

#### `AL-06` (`OutboxProcessingLagHigh`)
1. Перевірити статус обробника та знайти poison-pill: `SELECT "Id", "EventType", "RetryCount", "ErrorMessage" FROM outbox_messages WHERE "Status" = 'PENDING' AND "RetryCount" >= 5 LIMIT 5;`.
2. Перевести проблемний запис у статус `FAILED` (карантин) для розблокування черги.
3. Перезапустити обробник і перевірити зниження `ediens_outbox_pending_messages_count`.

#### `AL-08` (`HighInventoryConcurrencyConflicts`)
1. Визначити, чи це реальна одночасна робота великої родини, чи клієнтський retry-шторм без оновлення `ETag`.
2. Перевірити клієнтську інвалідацію кешу TanStack Query після `409 Conflict` на `inventory_items` та `prepared_dishes`.
3. Переконатися у наявності exponential backoff + jitter у клієнтських повторах.

#### `AL-09` (`RateLimiterAbuseSpike`)
1. Виділити джерела 429-помилок у `/var/log/nginx/access.log` (`awk '($9 ~ /429/)'`) та визначити `policy_name` (`auth-login`, `ai-vision`, `barcode`, `sliding`).
2. Заблокувати зловмисні IP на рівні Cloudflare WAF.
3. Якщо джерело легітимне (наприклад, масове сканування) — перевірити клієнтський debounce.

#### `AL-11` (`GeminiVisionDegraded`)
1. Перевірити логи `GeminiVisionService` на `GEMINI_NOT_CONFIGURED`, `GEMINI_TIMEOUT`, `ServerError` (503) або вичерпання квоти.
2. Перевірити `Gemini:Model` та `Gemini:FallbackModels` (чи не всі моделі в 2-хвилинному cooldown).
3. Оновити/перемкнути `GEMINI_API_KEY` або модель у `/opt/ediens/.env` (`chmod 600`) та перезапустити `ediens-api`; ручне логування й штрих-коди працюють без обмежень.
