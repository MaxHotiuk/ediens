# 12. Модель моніторингу, спостережуваності та алертингу (Monitoring & Alerting)

> **Статус:** Фактична специфікація за кодом (`Program.cs`, `compose.monitoring.yaml`, `infra/monitoring/prometheus/prometheus.yml`, `infra/monitoring/prometheus/alert_rules.yml`, `infra/monitoring/alertmanager/alertmanager.yml`, `infra/monitoring/grafana/dashboards/ediens_overview.json`)  
> **Версія:** 4.0.0  
> **Модуль SRS:** Розділ 12 (Механізм збору метрик, 16 операційних метрик, 10 реальних правил алертингу з мін/макс межами та SRE Mitigation Plan)  
> **Пов'язані розділи:** [07. Data Model](./07-data-model.md) · [08. Resiliency (CID & RMA)](./08-resiliency-model.md) · [09. Security & Threat Model](./09-security-model.md) · [10. Deployment & Infra](./10-deployment-model.md) · [11. Functional Analytics](./11-analytics-model.md)

---

## 1. Реальна архітектура та механізм збору метрик

Стек спостережуваності описаний у [`compose.monitoring.yaml`](../../compose.monitoring.yaml) і працює в спільній мережі `ediens-network`:

```mermaid
flowchart TB
    subgraph Targets ["Джерела метрик (Фактичні targets у prometheus.yml)"]
        Api["<b>ediens-api:8080/metrics</b><br/>Scrape: 5s | Timeout: 5s<br/>• ediens_api_up<br/>• process_cpu_seconds_total<br/>• process_working_set_bytes<br/>• http_requests_total (stub)<br/>• inventory_concurrency_conflicts_total (stub)"]
        PromSelf["<b>prometheus:9090</b><br/>Self-Monitoring (10s)"]
        AMSelf["<b>alertmanager:9093</b><br/>Self-Monitoring (10s)"]
    end

    subgraph Collector ["Збір та Оцінка правил"]
        Prom[("<b>ediens-prometheus (prom/prometheus:v2.54.1)</b><br/>global scrape_interval: 10s<br/>evaluation_interval: 10s<br/>Volume: ediens_promdata")]
    end

    subgraph Routing ["Маршрутизація алертів та Візуалізація"]
        AM["<b>ediens-alertmanager (prom/alertmanager:v0.27.0)</b><br/>group_wait: 10s | group_interval: 30s<br/>critical -> 30m | warning -> 1h<br/>inhibit: critical suppresses warning"]
        Graf["<b>ediens-grafana (grafana/grafana:11.2.0)</b><br/>Home: ediens_overview.json<br/>Volume: ediens_grafdata"]
    end

    Api -->|"HTTP GET /metrics (5s)"| Prom
    PromSelf --> Prom
    AMSelf --> Prom
    Prom -->|"alert_rules.yml (10s)"| AM
    Graf -->|"PromQL"| Prom
```

### Як саме збираються метрики в поточному коді:
1. **Pull-скрейпінг Prometheus (`infra/monitoring/prometheus/prometheus.yml`):**
   - Job `ediens-api` опитує `http://ediens-api:8080/metrics` кожні **5 секунд** (`scrape_timeout: 5s`) із мітками `application="ediens-api"`, `environment="production"`.
   - Захист у `nginx.conf`: публічний доступ до `/metrics` заблоковано (`allow 127.0.0.1`, RFC 1918, `deny all`).
2. **Ендпоінт `/metrics` у `Program.cs` (рядки 339–359):**
   - Генерує Prometheus text exposition format (`text/plain; version=0.0.4; charset=utf-8`) без зовнішніх бібліотек:
     - `ediens_api_up 1` (реальний gauge доступності);
     - `process_cpu_seconds_total` з `Process.GetCurrentProcess().TotalProcessorTime.TotalSeconds` (реальний counter);
     - `process_working_set_bytes` з `Process.GetCurrentProcess().WorkingSet64` (реальний gauge);
     - `http_requests_total{status="200"} 1` та `inventory_concurrency_conflicts_total 0` (поки статичні заглушки в `Program.cs`).
3. **Розрив між `alert_rules.yml` / `ediens_overview.json` і поточними експортерами:**
   - Файли [`alert_rules.yml`](../../infra/monitoring/prometheus/alert_rules.yml) та [`ediens_overview.json`](../../infra/monitoring/grafana/dashboards/ediens_overview.json) вже містять правила та панелі для розширених метрик (`http_server_*`, `npgsql_*`, `pg_stat_*`, `redis_*`, `ediens_outbox_*`, `node_filesystem_*`, `probe_success`), але відповідні sidecar-експортери (`postgres_exporter`, `redis_exporter`, `node_exporter`, `blackbox_exporter`) та OpenTelemetry SDK у `Ediens.Api` ще не підключені в `compose.monitoring.yaml` / `Program.cs`.

---

## 2. Таблиця операційних метрик (`OM-01` .. `OM-16` — за фактом коду та конфігів)

| ID | Назва метрики | Тип | Виміри (Labels) | Інфраструктурний ресурс | Метод збору | Фактичний статус у репо |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| **OM-01** | `ediens_api_up` | Gauge | `application`, `environment` | `ediens-api` (.NET 8) | `GET :8080/metrics` (5s) | **Реалізовано в `Program.cs`** |
| **OM-02** | `process_cpu_seconds_total` | Counter | `application`, `environment` | `ediens-api` (CLR Process) | `GET :8080/metrics` (5s) | **Реалізовано в `Program.cs`** |
| **OM-03** | `process_working_set_bytes` | Gauge | `application`, `environment` | `ediens-api` (CLR Memory) | `GET :8080/metrics` (5s) | **Реалізовано в `Program.cs`** |
| **OM-04** | `up` | Gauge | `job`, `instance` | `ediens-api`, `prometheus`, `alertmanager` | Вбудована метрика Prometheus (5s/10s) | **Активно (Prometheus)** |
| **OM-05** | `http_requests_total` | Counter | `status`, `handler` | `ediens-api` | `/metrics` + `ediens_overview.json` | **Stub у `Program.cs`** |
| **OM-06** | `inventory_concurrency_conflicts_total` | Counter | — | `ediens-api` (`xmin` OCC) | `/metrics` | **Stub у `Program.cs`** |
| **OM-07** | `http_server_requests_total` | Counter | `http_route`, `http_response_status_code`, `http_request_method_name` | `ediens-api` (Kestrel) | `alert_rules.yml` (`AL-01`, `AL-08`) | **Потребує OTel SDK** |
| **OM-08** | `http_server_request_duration_seconds_bucket` | Histogram | `le`, `http_route` | `ediens-api` (Kestrel) | `alert_rules.yml` (`AL-02`) | **Потребує OTel SDK** |
| **OM-09** | `ediens_concurrency_conflicts_total` | Counter | — | `ediens-api` (`xmin` OCC) | `alert_rules.yml` (`AL-08`) | **Потребує OTel SDK** |
| **OM-10** | `ediens_rate_limit_rejections_total` | Counter | — | `ediens-api` (`RateLimiterExtensions`) | `alert_rules.yml` (`AL-09`) | **Потребує OTel SDK** |
| **OM-11** | `ediens_outbox_pending_messages_count` & `..._oldest_unprocessed_age_seconds` | Gauge | — | `ediens-postgres` (`outbox_messages`) | `alert_rules.yml` (`AL-06`) | **Потребує Exporter/Collector** |
| **OM-12** | `npgsql_connection_pool_active_connections` | Gauge | — | `ediens-api` Npgsql Pool | `alert_rules.yml` (`AL-04`) | **Потребує Npgsql OTel** |
| **OM-13** | `pg_stat_database_deadlocks_total` | Counter | — | `ediens-postgres` (PG 17) | `alert_rules.yml` (`AL-05`) | **Потребує `postgres_exporter`** |
| **OM-14** | `redis_memory_used_bytes` & `redis_memory_max_bytes` | Gauge | — | `ediens-redis` (Redis 7) | `alert_rules.yml` (`AL-07`) | **Потребує `redis_exporter`** |
| **OM-15** | `node_filesystem_avail_bytes` & `node_filesystem_size_bytes` | Gauge | `mountpoint="/"` | Docker Host Filesystem | `alert_rules.yml` (`AL-10`) | **Потребує `node_exporter`** |
| **OM-16** | `probe_success` | Gauge | `instance` | HTTP Health Endpoint | `alert_rules.yml` (`AL-03`) | **Потребує `blackbox_exporter`** |

---

## 3. Alerting — усі 10 правил із `infra/monitoring/prometheus/alert_rules.yml`

У таблиці наведено точні правила з [`alert_rules.yml`](../../infra/monitoring/prometheus/alert_rules.yml), їх тип, допустимі межі (мін/макс) та критичність:

| ID | Назва правила (`alert_rules.yml`) | Тип | Точний PromQL вираз у файлі | Допустимі межі (Min .. Max) | Поріг спрацювання | Вікно (`for`) | Критичність (`severity`) |
| :-: | :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| **AL-01** | `HighHttp5xxErrorRate` | Error Rate | `(sum(rate(http_server_requests_total{http_response_status_code=~"5.."}[5m])) / sum(rate(http_server_requests_total[5m]))) * 100 > 1.0` | $0.0\% \dots 1.0\%$ | $> 1.0\%$ *(примітка: без `+0.001` дає `NaN` при 0 RPS)* | `2m` | **critical** |
| **AL-02** | `HighApiLatencyP95` | Latency | `histogram_quantile(0.95, sum(rate(http_server_request_duration_seconds_bucket[5m])) by (le, http_route)) > 0.250` | $0 \dots 0.250\text{ s}$ | $> 0.250\text{ s}$ | `2m` | **warning** |
| **AL-03** | `EdiensApiDown` | Heartbeat | `up{job="ediens-api"} == 0 or probe_success{instance="https://ediens.app/healthz/ready"} == 0` | $\min = 1, \max = 1$ | $== 0$ *(примітка: API має `/health`, не `/healthz/ready`)* | `1m` | **critical** |
| **AL-04** | `PostgresConnectionPoolExhaustion` | Saturation | `(npgsql_connection_pool_active_connections / 100) * 100 > 80` | $0\% \dots 80\%$ | $> 80\%$ | `2m` | **critical** |
| **AL-05** | `PostgresDeadlocksDetected` | Event Count | `increase(pg_stat_database_deadlocks_total[5m]) > 0` | $0 \dots 0$ | $> 0$ | `1m` | **warning** |
| **AL-06** | `OutboxProcessingLagHigh` | Backlog / Age | `ediens_outbox_pending_messages_count > 100 or ediens_outbox_oldest_unprocessed_age_seconds > 120` | $0 \dots 100$ msg; $0 \dots 120\text{ s}$ | $> 100$ msg або $> 120\text{ s}$ | `5m` | **warning** |
| **AL-07** | `RedisMemorySaturation` | Saturation | `(redis_memory_used_bytes / redis_memory_max_bytes) * 100 > 80` | $0\% \dots 80\%$ | $> 80\%$ | `3m` | **critical** |
| **AL-08** | `HighInventoryConcurrencyConflicts` | Ratio | `(rate(ediens_concurrency_conflicts_total[5m]) / (rate(http_server_requests_total{http_request_method_name=~"POST\|PATCH\|PUT"}[5m]) + 0.001)) * 100 > 8.0` | $0.0\% \dots 8.0\%$ | $> 8.0\%$ | `2m` | **warning** |
| **AL-09** | `RateLimiterAbuseSpike` | Security Rate | `sum(rate(ediens_rate_limit_rejections_total[1m])) > 20` | $0 \dots 20\text{ req/s}$ | $> 20\text{ req/s}$ | `1m` | **warning** |
| **AL-10** | `HostDiskSpaceExhaustion` | Capacity | `(node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}) * 100 < 15` | $15\% \dots 100\%$ free | $< 15\%$ free | `5m` | **critical** |

> **Маршрутизація (`infra/monitoring/alertmanager/alertmanager.yml`):** `group_by: ["alertname", "cluster", "service", "severity"]`, `group_wait: 10s`, `group_interval: 30s`, `repeat_interval`: `30m` (`critical`) / `1h` (`warning`), `inhibit_rules`: `critical` пригнічує `warning`. У поточному файлі `webhook_configs: []` порожні — перед продакшн-алертингом потрібно вказати реальні webhook URL.

---

## 4. Mitigation Plan для критичних алертів (`AL-01` .. `AL-10`)

### 4.1 Critical (`AL-01`, `AL-03`, `AL-04`, `AL-07`, `AL-10`)
- **`AL-01` (`HighHttp5xxErrorRate`):** Перевірити логи `docker compose logs --tail=200 ediens-api | grep -iE "fail|crit|exception"`, перевірити `/health` (`curl -s http://localhost:8089/health`); якщо збій після релізу — відкотити коміт (`git checkout HEAD~1 && docker compose -f compose.yaml up -d --build`).
- **`AL-03` (`EdiensApiDown`):** Перевірити `docker compose ps` та `docker inspect ediens-api --format '{{.State.OOMKilled}} {{.State.ExitCode}}'`; перевірити готовність БД (`docker compose exec ediens-postgres pg_isready`); перезапустити `docker compose restart ediens-api ediens-web`.
- **`AL-04` (`PostgresConnectionPoolExhaustion`):** Перевірити сесії `SELECT count(*), state FROM pg_stat_activity GROUP BY state;`, завершити завислі `idle in transaction` (`pg_terminate_backend(pid)`), перевірити повільні запити.
- **`AL-07` (`RedisMemorySaturation`):** Перевірити пам'ять `docker compose exec ediens-redis redis-cli info memory` та `--bigkeys`, очистити тимчасові AI/barcode кеші (`Ediens:ai:*`, `Ediens:product:barcode:*`), не видаляючи `Ediens:jwt:revoked_*`.
- **`AL-10` (`HostDiskSpaceExhaustion`):** Перевірити `df -h /`, `docker system df`, очистити невикористані образи (`docker image prune -af && docker builder prune -af`, без `--volumes`).

### 4.2 Warning (`AL-02`, `AL-05`, `AL-06`, `AL-08`, `AL-09`)
- **`AL-02` (`HighApiLatencyP95`):** Знайти повільний маршрут у Prometheus, перевірити довгі SQL у `pg_stat_activity` та затримки зовнішніх викликів (Gemini / Open Food Facts).
- **`AL-05` (`PostgresDeadlocksDetected`):** Перевірити `docker compose logs ediens-postgres | grep -A 10 "deadlock detected"` та впорядкувати блокування рядків в одній послідовності.
- **`AL-06` (`OutboxProcessingLagHigh`):** Перевірити `SELECT "Id", "EventType", "RetryCount", "ErrorMessage" FROM outbox_messages WHERE "Status" = 'PENDING';` і перевести биті повідомлення в `FAILED`.
- **`AL-08` (`HighInventoryConcurrencyConflicts`):** Перевірити, чи клієнт оновлює `ETag` після `409 Conflict` на `inventory_items` / `prepared_dishes`.
- **`AL-09` (`RateLimiterAbuseSpike`):** Проаналізувати IP-адреси з `429` у `/var/log/nginx/access.log` контейнера `ediens-web` та заблокувати джерело флуду на периметрі.
