#!/usr/bin/env python3
"""
scripts/generate_infra_diagram.py
Generates the infrastructure architecture diagram for ēdiens
strictly aligned with compose.yaml, compose.monitoring.yaml, nginx.conf, and ci-cd.yml.
"""

def generate_diagram():
    output_filename = "docs/Ediens_SRS/infrastructure_diagram"

    try:
        from diagrams import Diagram, Cluster, Edge
        from diagrams.onprem.client import Users
        from diagrams.onprem.network import Nginx, Internet
        from diagrams.programming.language import Csharp
        from diagrams.onprem.database import PostgreSQL
        from diagrams.onprem.inmemory import Redis
        from diagrams.onprem.monitoring import Prometheus, Grafana
        from diagrams.onprem.vcs import Github
        from diagrams.gcp.ml import AIPlatform
    except ImportError as e:
        print(f"[WARN] Python 'diagrams' library not installed: {e}")
        print("To generate diagram image, install graphviz and diagrams:")
        print("  brew install graphviz (on macOS) or apt-get install -y graphviz (on Linux)")
        print("  pip install diagrams")
        return

    graph_attr = {
        "fontsize": "24",
        "bgcolor": "#09090b",
        "fontcolor": "#f4f4f5",
        "pad": "0.6",
        "splines": "spline",
        "nodesep": "0.8",
        "ranksep": "1.05"
    }

    node_attr = {
        "fontsize": "11",
        "fontcolor": "#f4f4f5",
        "fontname": "Helvetica-Bold"
    }

    edge_attr = {
        "color": "#71717a",
        "fontcolor": "#a1a1aa",
        "fontsize": "10"
    }

    with Diagram(
        "ēdiens — Infrastructure Architecture (Docker Compose + Monitoring + CI/CD)",
        filename=output_filename,
        show=False,
        direction="TB",
        graph_attr=graph_attr,
        node_attr=node_attr,
        edge_attr=edge_attr,
        outformat="png"
    ):
        users = Users("End Users\n(React 19 SPA / Mobile PWA)")
        github_ci = Github("GitHub Actions CI/CD\n(verify.sh -> deploy)")
        tailscale = Internet("Tailscale WireGuard VPN\n(OAuth tag:ci -> SSH)")

        with Cluster("Homeserver (/opt/ediens) — ediens-network (Docker bridge)", graph_attr={"bgcolor": "#121214", "fontcolor": "#e4e4e7"}):
            with Cluster("Ingress & Static Web (compose.yaml)", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#38bdf8"}):
                nginx_proxy = Nginx("ediens-web (Nginx Alpine)\nPort 8088->80 | 0.5 CPU / 256M\nReact 19 SPA + /api/* Proxy")

            with Cluster("Application Compute (compose.yaml)", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#4ade80"}):
                api_core = Csharp("ediens-api (.NET 8)\nPort 8089->8080 | 1.5 CPU / 1024M\n10 Vertical Slices, /health, /metrics")

            with Cluster("Stateful Data & Cache (compose.yaml)", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#f87171"}):
                postgres_db = PostgreSQL("ediens-postgres (PG 17 Alpine)\nPort 5432 | 1.0 CPU / 1024M\nVolume: ediens_pgdata")
                redis_cache = Redis("ediens-redis (Redis 7 AOF)\nPort 6379 | 0.5 CPU / 512M\nVolume: ediens_redisdata")

            with Cluster("Observability Stack (compose.monitoring.yaml)", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#c084fc"}):
                prometheus = Prometheus("ediens-prometheus (v2.54.1)\nPort 9090 | 0.75 CPU / 512M\nVolume: ediens_promdata")
                alertmanager = Prometheus("ediens-alertmanager (v0.27.0)\nPort 9093 | 0.25 CPU / 128M\nVolume: ediens_alertmanagerdata")
                grafana = Grafana("ediens-grafana (11.2.0)\nPort 3000 | 0.5 CPU / 256M\nVolume: ediens_grafdata")

        with Cluster("External HTTPS APIs", graph_attr={"bgcolor": "#18181b", "fontcolor": "#fbbf24"}):
            gemini_api = AIPlatform("Google Gemini Vision API\ngemini-3.8-flash + Fallbacks")
            off_api = Internet("Open Food Facts API\nworld.openfoodfacts.org")

        users >> Edge(label="HTTP :8088 -> :80", color="#38bdf8") >> nginx_proxy
        nginx_proxy >> Edge(label="Proxy /api/* :8080", color="#38bdf8") >> api_core

        github_ci >> Edge(label="OAuth tag:ci", color="#fbbf24") >> tailscale
        tailscale >> Edge(label="SSH + .env (600)\ndocker compose up -d --build", color="#fbbf24") >> api_core

        api_core >> Edge(label="Npgsql (TCP/5432)", color="#4ade80") >> postgres_db
        api_core >> Edge(label="IDistributedCache (TCP/6379)", color="#f87171") >> redis_cache
        api_core >> Edge(label="HTTPS", color="#fbbf24") >> gemini_api
        api_core >> Edge(label="HTTPS (4s timeout)", color="#fbbf24") >> off_api

        prometheus >> Edge(label="Scrape /metrics (5s)", color="#c084fc") >> api_core
        prometheus >> Edge(label="alert_rules.yml", color="#c084fc") >> alertmanager
        grafana >> Edge(label="PromQL", color="#c084fc") >> prometheus

    print(f"[OK] Infrastructure diagram generated successfully: {output_filename}.png")


if __name__ == "__main__":
    generate_diagram()
