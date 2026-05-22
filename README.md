# Real-Time API Observability Platform

A production-style monitoring dashboard that simulates a real-time API observability system (similar to internal telemetry tools at Uber, Netflix, or Datadog). It ingests telemetry events, streams them through Kafka, aggregates them with Apache Spark, persists them in PostgreSQL, and serves metrics via a dedicated Monitoring API to a premium dark-themed HTML/CSS dashboard.

## System Architecture

```mermaid
graph TD

    %% Frontend Layer
    subgraph Frontend ["Frontend Dashboard - Port 3000"]
        UI[Multi-page Dashboard]
        Store[Telemetry Store / Mock Fallback]
    end

    %% API Layer
    subgraph BusinessAPI ["FastAPI Business Service - Port 8000"]
        App[Business App]
        MW[Telemetry Middleware]
        KP[aiokafka Producer]
        LS[Load Simulator]
    end

    %% Streaming Layer
    subgraph Streaming ["Message & Processing Backbone"]
        ZK[Zookeeper]
        Kafka[Kafka Broker]
        Spark[PySpark Structured Streaming]
    end

    %% Storage Layer
    subgraph Database ["Postgres Metrics DB - Port 5432"]
        PG[(PostgreSQL DB)]
    end

    %% Monitoring API Layer
    subgraph MonitoringAPI ["FastAPI Metrics Service - Port 8001"]
        MetricsApp[Metrics App]
    end

    %% Connections
    UI -- "GET /metrics/*" --> MetricsApp
    UI -- "POST /simulate/anomaly" --> App
    App -- "Simulated Business Requests" --> MW
    LS -- "Auto-Load Traffic" --> App
    MW -- "Async Telemetry events" --> KP
    KP -- "api-events topic" --> Kafka
    Kafka -- "Streaming Consumption" --> Spark
    Spark -- "Aggregate Metrics & Anomalies" --> PG
    MetricsApp -- "Query metrics/anomalies/logs" --> PG
```

## Service Port Mappings

| Service Name | Port | Description |
|---|---|---|
| **Frontend Dashboard** | `3000` | UI Dashboard (Nginx) |
| **Business API** | `8000` | Simulates business traffic and anomaly triggers |
| **Metrics / Monitoring API** | `8001` | Pulls statistics and logs from PostgreSQL |
| **PostgreSQL Database** | `5432` | Storage for raw events, aggregates, and anomalies |
| **Zookeeper** | `2181` | Kafka metadata manager |
| **Kafka Broker** | `9092` / `29092` | Event streaming backbone |

---

## Quick Start (How to Run)

To build and run all 7 services in the proper order, execute the following command at the root of the workspace:

```bash
docker compose up --build
```

### Verification & Usage

1. **Dashboard Interface**: Open your browser to `http://localhost:3000/`.
   - The top header status indicator will show `CONNECTED (API)` if the backend services are online, and automatically fall back to `CONNECTED (MOCK)` using local simulation if offline.
2. **Automated Traffic**: The `api-service` has an automated load simulator running in the background. Once the container is running, it will automatically send request payloads to `/users`, `/payments`, `/products`, etc., at random intervals.
3. **Live Logs Stream**: Visit `/logs.html` (or click Event Stream on the sidebar). It polls the PostgreSQL events table every 2 seconds, displaying live formatted logs of active HTTP operations.
4. **Endpoint Performance**: Navigate to `/endpoints.html` (Endpoint Stats) to see traffic counts, average latencies, and error rates per endpoint.
5. **Anomaly Alert Injection**:
   - Go to `/anomalies.html` (Anomaly Feed).
   - Click the **Inject Anomaly** button in the top right.
   - This fires a `POST` request to `http://localhost:8000/simulate/anomaly`. The simulator will initiate a temporary system anomaly (e.g., Latency Spike, Error Burst, or Traffic Surge) lasting 25 seconds.
   - Watch the Overview dashboard: Latency graphs will spike, the main status indicator will change from `healthy` to `degraded` or `down`, and red alert cards will appear in the anomalies feed! Once the anomaly duration expires, the system resolves it, and health statuses revert to normal.

---

## Project Structure

```
├── api-service/          # FastAPI business APIs + load simulator + Kafka producer
├── metrics-service/      # FastAPI monitoring APIs exposing aggregates
├── spark-streaming/      # PySpark Structured Streaming aggregator & anomaly engine
├── postgres/             # Database schema configuration
├── frontend/             # Premium dark-theme dashboard HTML, CSS, and JS
├── docker-compose.yml    # Main multi-service orchestration
└── README.md             # Documentation
```
