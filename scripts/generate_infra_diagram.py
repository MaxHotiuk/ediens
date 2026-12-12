#!/usr/bin/env python3
"""
scripts/generate_infra_diagram.py
Generates the comprehensive infrastructure architecture diagram for ēdiens
(aligned with compose.yaml, compose.monitoring.yaml, ci-cd.yml, and external AI/Data APIs)
using the Python 'diagrams' library.
"""

def generate_diagram():
    output_filename = "docs/Ediens_SRS/infrastructure_diagram"

    try:
        from diagrams import Diagram, Cluster, Edge
        from diagrams.onprem.client import Users, Client
        from diagrams.onprem.network import Nginx, Internet
        from diagrams.programming.language import Csharp
        from diagrams.onprem.database import PostgreSQL
        from diagrams.onprem.inmemory import Redis
        from diagrams.onprem.monitoring import Prometheus, Grafana
        from diagrams.saas.cdn import Cloudflare
        from diagrams.onprem.vcs import Github
        from diagrams.gcp.ml import AIPlatform
    except ImportError as e:
        print(f"[WARN] Python 'diagrams' library not installed: {e}")
        print("To generate diagram image, install graphviz and diagrams:")
        print("  brew install graphviz (on macOS) or apt-get install -y graphviz (on Linux)")
        print("  pip install diagrams")
        return

    graph_attr = {
        "fontsize": "26",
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
        "ēdiens — Production & Cloud-Ready Infrastructure Architecture",
        filename=output_filename,
        show=False,
        direction="TB",
        graph_attr=graph_attr,
        node_attr=node_attr,
        edge_attr=edge_attr,
        outformat="png"
    ):
        users = Users("End Users\n(React 19 SPA / Mobile PWA)\nPublic Internet")
        devops = Client("DevOps / SRE Engineers\n(Tailscale Admin ACL)")
        github_ci = Github("GitHub Actions CI/CD\n(verify.sh -> tag:ci Deploy)")

        with Cluster("Edge & Zero-Trust Perimeter", graph_attr={"bgcolor": "#18181b", "fontcolor": "#38bdf8"}):
            cf_edge = Cloudflare("Cloudflare Edge & Tunnel\n(DNS / WAF / TLS 1.3\nZero Open Inbound Ports)")
            tailscale = Internet("Tailscale WireGuard Mesh\n(tag:ci & tag:admin ACLs)")

        with Cluster("Docker Host / VPC Compute (ediens-network)", graph_attr={"bgcolor": "#121214", "fontcolor": "#e4e4e7"}):
            with Cluster("Ingress & Static Web Tier", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#a1a1aa"}):
                nginx_proxy = Nginx("ediens-web (Nginx Alpine)\nReact 19 SPA + /api/* Proxy\nclient_max_body_size 10m\n0.5 vCPU / 256MB")

            with Cluster("Application Compute Tier", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#4ade80"}):
                api_core = Csharp("ediens-api (.NET 8 Kestrel)\n10 Vertical Slices, Argon2id/JWT\nRateLimiter & Idempotency\n1.5 vCPU / 1024MB")

            with Cluster("Stateful Data & Cache Tier", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#f87171"}):
                postgres_db = PostgreSQL("ediens-postgres (PG 17 Alpine)\n18 Tables, xmin OCC, ACID\nVolume: ediens_pgdata\n1.0 vCPU / 1024MB")
                redis_cache = Redis("ediens-redis (Redis 7 AOF)\nRevocation, Idempotency L2\nBarcode & AI Vision Cache\n0.5 vCPU / 512MB")

            with Cluster("Observability Stack (compose.monitoring.yaml)", graph_attr={"bgcolor": "#1f1f23", "fontcolor": "#c084fc"}):
                prometheus = Prometheus("Prometheus v2.54.1\nScrape 5s/10s, 10+ Alert Rules\nVolume: ediens_promdata")
                alertmanager = Prometheus("Alertmanager v0.27.0\nRouting, Dedup, Inhibit Rules\n0.25 vCPU / 128MB")
                grafana = Grafana("Grafana 11.2.0\nediens_overview.json\n0.5 vCPU / 256MB")

        with Cluster("External Third-Party APIs (Outbound HTTPS)", graph_attr={"bgcolor": "#18181b", "fontcolor": "#fbbf24"}):
            gemini_api = AIPlatform("Google Gemini Vision API\ngemini-3.8-flash + Fallbacks\nMeal Photo & Receipt OCR")
            off_api = Internet("Open Food Facts API\nworld.openfoodfacts.org\nEAN-13 Nutrition Catalog")

        # Ingress
        users >> Edge(label="HTTPS / TLS 1.3", color="#38bdf8") >> cf_edge
        cf_edge >> Edge(label="Encrypted Tunnel :80", color="#38bdf8") >> nginx_proxy
        nginx_proxy >> Edge(label="Proxy /api/v1/* :8080\n(strip X-User-Id)", color="#38bdf8") >> api_core

        # Admin & CI/CD
        devops >> Edge(label="WireGuard VPN", color="#fbbf24") >> tailscale
        github_ci >> Edge(label="OAuth tag:ci", color="#fbbf24") >> tailscale
        tailscale >> Edge(label="SSH + .env (600)\ndocker compose up", color="#fbbf24") >> api_core

        # Data & Cache
        api_core >> Edge(label="Npgsql Pool (TCP/5432)", color="#4ade80") >> postgres_db
        api_core >> Edge(label="IDistributedCache (TCP/6379)", color="#f87171") >> redis_cache

        # External APIs
        api_core >> Edge(label="Google.GenAI HTTPS\n(Structured JSON)", color="#fbbf24") >> gemini_api
        api_core >> Edge(label="HTTPS Timeout 4s", color="#fbbf24") >> off_api

        # Observability
        prometheus >> Edge(label="Scrape /metrics (5s)", color="#c084fc") >> api_core
        prometheus >> Edge(label="Fire Alerts", color="#c084fc") >> alertmanager
        grafana >> Edge(label="PromQL", color="#c084fc") >> prometheus

    print(f"[OK] Infrastructure diagram generated successfully: {output_filename}.png")


if __name__ == "__main__":
    generate_diagram()
