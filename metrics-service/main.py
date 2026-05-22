import os
import datetime
from typing import Optional, List
from fastapi import FastAPI, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import psycopg2
from psycopg2.extras import RealDictCursor

app = FastAPI(title="Metrics Monitoring API Service", version="1.0.0")

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# DB config
DB_HOST = os.getenv("DB_HOST", "postgres")
DB_PORT = os.getenv("DB_PORT", "5432")
DB_NAME = os.getenv("DB_NAME", "observability")
DB_USER = os.getenv("DB_USER", "postgres")
DB_PASSWORD = os.getenv("DB_PASSWORD", "postgres")

def get_db_connection():
    try:
        conn = psycopg2.connect(
            host=DB_HOST,
            port=DB_PORT,
            database=DB_NAME,
            user=DB_USER,
            password=DB_PASSWORD,
            cursor_factory=RealDictCursor
        )
        return conn
    except Exception as e:
        print(f"Database connection error: {e}")
        raise HTTPException(status_code=500, detail="Database connection failed")

@app.get("/health")
async def health_check():
    conn = None
    try:
        conn = get_db_connection()
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
        return {"status": "healthy", "database": "connected"}
    except Exception:
        return {"status": "unhealthy", "database": "disconnected"}
    finally:
        if conn:
            conn.close()

@app.get("/metrics/overview")
async def get_overview():
    """
    Overview stats: requests, latency, errors, requests/sec (last 5 minutes)
    And sparklines, anomalies, and services list.
    """
    conn = get_db_connection()
    try:
        with conn.cursor() as cur:
            # 1. Base aggregations over last 5 minutes
            cur.execute("""
                SELECT 
                    COUNT(*) as total_requests,
                    COALESCE(AVG(latency_ms), 0.0) as avg_latency,
                    COALESCE(SUM(CASE WHEN error THEN 1 ELSE 0 END), 0) as error_count
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '5 minutes'
            """)
            agg = cur.fetchone()
            total_reqs = agg["total_requests"]
            avg_lat = round(agg["avg_latency"])
            err_count = agg["error_count"]
            err_rate = round((err_count / total_reqs * 100.0), 2) if total_reqs > 0 else 0.0
            rps = round((total_reqs / 300.0), 2)

            # 2. Sparklines (last 75 seconds in 5-second buckets -> 15 buckets)
            # Fetch events from last 75 seconds
            cur.execute("""
                SELECT 
                    (FLOOR(EXTRACT(EPOCH FROM timestamp) / 5) * 5) as bucket_epoch,
                    COUNT(*) as reqs,
                    AVG(latency_ms) as latency,
                    SUM(CASE WHEN error THEN 1 ELSE 0 END) as errors
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '75 seconds'
                GROUP BY bucket_epoch
                ORDER BY bucket_epoch ASC
            """)
            spark_rows = cur.fetchall()
            
            # Align sparkline buckets (15 intervals of 5 seconds)
            now_epoch = int(datetime.datetime.utcnow().timestamp())
            start_epoch = ((now_epoch - 75) // 5) * 5
            
            spark_buckets = {start_epoch + i*5: {"reqs": 0, "latency": 0.0, "errors": 0} for i in range(15)}
            for r in spark_rows:
                b_epoch = int(r["bucket_epoch"])
                if b_epoch in spark_buckets:
                    spark_buckets[b_epoch] = {
                        "reqs": r["reqs"],
                        "latency": r["latency"],
                        "errors": r["errors"]
                    }

            reqs_spark = []
            lat_spark = []
            err_spark = []
            rps_spark = []
            
            for b in sorted(spark_buckets.keys()):
                info = spark_buckets[b]
                reqs_spark.append(info["reqs"])
                lat_spark.append(round(info["latency"]))
                err_spark.append(round((info["errors"] / info["reqs"] * 100.0), 1) if info["reqs"] > 0 else 0.0)
                rps_spark.append(round((info["reqs"] / 5.0), 1))

            # 3. Active/recent anomalies (top 4)
            cur.execute("""
                SELECT 
                    id, 
                    detected_at as timestamp, 
                    service, 
                    anomaly_type as type, 
                    severity, 
                    resolved, 
                    resolved_at as "resolvedTime", 
                    description
                FROM anomaly_events
                ORDER BY detected_at DESC
                LIMIT 4
            """)
            anomalies = cur.fetchall()
            # Convert timestamp to ISO string
            for a in anomalies:
                a["timestamp"] = a["timestamp"].isoformat()
                if a["resolvedTime"]:
                    a["resolvedTime"] = a["resolvedTime"].isoformat()

            # 4. Services health status
            # Services list and metrics over last 2 minutes
            cur.execute("""
                SELECT 
                    service,
                    COUNT(*) as count,
                    COALESCE(AVG(latency_ms), 0.0) as avg_latency,
                    COALESCE(SUM(CASE WHEN error THEN 1 ELSE 0 END), 0) as error_count
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '120 seconds'
                GROUP BY service
            """)
            svc_rows = cur.fetchall()
            
            services_status = []
            # Make sure we list all expected service clusters
            all_services = ["user-service", "payment-service", "inventory-service", "order-service", "auth-service"]
            svc_map = {r["service"]: r for r in svc_rows}
            
            for s in all_services:
                if s in svc_map:
                    r = svc_map[s]
                    count = r["count"]
                    s_avg_lat = round(r["avg_latency"])
                    s_err_count = r["error_count"]
                    s_err_rate = (s_err_count / count * 100.0)
                    
                    status = "HEALTHY"
                    if s_err_rate > 15 or s_avg_lat > 1200:
                        status = "CRITICAL"
                    elif s_err_rate > 3 or s_avg_lat > 350:
                        status = "DEGRADED"
                else:
                    count = 0
                    s_avg_lat = 0
                    s_err_rate = 0.0
                    status = "INACTIVE"
                    
                services_status.append({
                    "service": s,
                    "count": count,
                    "avg_latency": s_avg_lat,
                    "error_rate": round(s_err_rate, 1),
                    "status": status
                })

            # Check if system status should be degraded or down
            system_status = "healthy"
            if any(s["status"] == "CRITICAL" for s in services_status):
                system_status = "down"
            elif any(s["status"] == "DEGRADED" for s in services_status):
                system_status = "degraded"

            return {
                "total_requests": total_reqs,
                "avg_latency": avg_lat,
                "error_rate": err_rate,
                "requests_per_second": rps,
                "status": system_status,
                "sparklines": {
                    "requests": reqs_spark,
                    "latency": lat_spark,
                    "errors": err_spark,
                    "rps": rps_spark
                },
                "anomalies": anomalies,
                "services": services_status
            }
            
    finally:
        conn.close()

@app.get("/metrics/latency")
async def get_latency(
    endpoint: Optional[str] = Query(None),
    service: Optional[str] = Query(None),
    window: str = Query("5m")
):
    """
    Latency explorer endpoint.
    Returns: timeseries of avg, p95, p99 latency in N-second buckets, and overall summary.
    """
    conn = get_db_connection()
    try:
        # Determine duration and bucket size based on window query
        if window == "1m":
            interval_str = "1 minute"
            bucket_sec = 5
            periods = 12
        elif window == "15m":
            interval_str = "15 minutes"
            bucket_sec = 30
            periods = 30
        elif window == "1h":
            interval_str = "60 minutes"
            bucket_sec = 120
            periods = 30
        else: # "5m" default
            interval_str = "5 minutes"
            bucket_sec = 15
            periods = 20

        # Construct filters
        filter_sql = ""
        params = []
        if endpoint:
            filter_sql += " AND endpoint = %s"
            params.append(endpoint)
        if service:
            filter_sql += " AND service = %s"
            params.append(service)

        # 1. Fetch timeseries buckets
        query_ts = f"""
            SELECT 
                (FLOOR(EXTRACT(EPOCH FROM timestamp) / {bucket_sec}) * {bucket_sec}) as bucket_epoch,
                AVG(latency_ms) as avg_lat,
                PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms) as p95_lat,
                PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY latency_ms) as p99_lat
            FROM raw_events
            WHERE timestamp > NOW() - INTERVAL '{interval_str}' {filter_sql}
            GROUP BY bucket_epoch
            ORDER BY bucket_epoch ASC
        """
        with conn.cursor() as cur:
            cur.execute(query_ts, params)
            rows = cur.fetchall()

            # Align timeseries buckets
            now_epoch = int(datetime.datetime.utcnow().timestamp())
            start_epoch = ((now_epoch - (bucket_sec * periods)) // bucket_sec) * bucket_sec
            
            ts_buckets = {start_epoch + i*bucket_sec: {"avg": 0, "p95": 0, "p99": 0} for i in range(periods)}
            for r in rows:
                b_epoch = int(r["bucket_epoch"])
                if b_epoch in ts_buckets:
                    ts_buckets[b_epoch] = {
                        "avg": round(r["avg_lat"] or 0),
                        "p95": round(r["p95_lat"] or 0),
                        "p99": round(r["p99_lat"] or 0)
                    }

            labels = []
            avg_data = []
            p95_data = []
            p99_data = []
            
            for b in sorted(ts_buckets.keys()):
                info = ts_buckets[b]
                time_lbl = datetime.datetime.utcfromtimestamp(b).strftime("%H:%M:%S")
                labels.append(time_lbl)
                avg_data.append(info["avg"])
                p95_data.append(info["p95"])
                p99_data.append(info["p99"])

            # 2. Overall percentiles summary
            query_summary = f"""
                SELECT 
                    AVG(latency_ms) as avg_lat,
                    PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms) as p95_lat,
                    PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY latency_ms) as p99_lat
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '{interval_str}' {filter_sql}
            """
            cur.execute(query_summary, params)
            summ = cur.fetchone()
            
            overall_avg = round(summ["avg_lat"] or 0)
            overall_p95 = round(summ["p95_lat"] or 0)
            overall_p99 = round(summ["p99_lat"] or 0)

            return {
                "labels": labels,
                "avgData": avg_data,
                "p95Data": p95_data,
                "p99Data": p99_data,
                "summary": {
                    "avg": overall_avg,
                    "p95": overall_p95,
                    "p99": overall_p99
                }
            }
    finally:
        conn.close()

@app.get("/metrics/errors")
async def get_errors(service: Optional[str] = Query(None)):
    """
    Error Analysis endpoint.
    Returns: timeline of error_rate (last 5 min, 15s buckets), status code breakdown, top failing endpoints, and recent error logs.
    """
    conn = get_db_connection()
    try:
        filter_sql = ""
        params = []
        if service:
            filter_sql += " AND service = %s"
            params.append(service)

        with conn.cursor() as cur:
            # 1. Total errors and count in last 5 minutes
            cur.execute(f"""
                SELECT 
                    COUNT(*) as total_requests,
                    SUM(CASE WHEN error THEN 1 ELSE 0 END) as error_count,
                    SUM(CASE WHEN status_code >= 400 AND status_code < 500 THEN 1 ELSE 0 END) as err_4xx,
                    SUM(CASE WHEN status_code >= 500 THEN 1 ELSE 0 END) as err_5xx
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '5 minutes' {filter_sql}
            """, params)
            summ = cur.fetchone()
            
            total_reqs = summ["total_requests"]
            err_count = summ["error_count"] or 0
            err_4xx = summ["err_4xx"] or 0
            err_5xx = summ["err_5xx"] or 0
            
            overall_rate = round((err_count / total_reqs * 100.0), 1) if total_reqs > 0 else 0.0

            # 2. Timeline error rate (last 5 minutes in 15-second buckets -> 20 periods)
            cur.execute(f"""
                SELECT 
                    (FLOOR(EXTRACT(EPOCH FROM timestamp) / 15) * 15) as bucket_epoch,
                    COUNT(*) as reqs,
                    SUM(CASE WHEN error THEN 1 ELSE 0 END) as errors
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '5 minutes' {filter_sql}
                GROUP BY bucket_epoch
                ORDER BY bucket_epoch ASC
            """, params)
            rows = cur.fetchall()

            now_epoch = int(datetime.datetime.utcnow().timestamp())
            start_epoch = ((now_epoch - 300) // 15) * 15
            
            ts_buckets = {start_epoch + i*15: {"reqs": 0, "errors": 0} for i in range(20)}
            for r in rows:
                b_epoch = int(r["bucket_epoch"])
                if b_epoch in ts_buckets:
                    ts_buckets[b_epoch] = {
                        "reqs": r["reqs"],
                        "errors": r["errors"]
                    }

            labels = []
            timeline_data = []
            
            for b in sorted(ts_buckets.keys()):
                info = ts_buckets[b]
                time_lbl = datetime.datetime.utcfromtimestamp(b).strftime("%H:%M:%S")
                labels.append(time_lbl)
                rate = (info["errors"] / info["reqs"] * 100.0) if info["reqs"] > 0 else 0.0
                timeline_data.append(round(rate, 1))

            # 3. Top failing endpoints in last 5 minutes
            cur.execute(f"""
                SELECT 
                    endpoint, 
                    method, 
                    service, 
                    COUNT(*) as total_requests,
                    SUM(CASE WHEN error THEN 1 ELSE 0 END) as error_count
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '5 minutes' {filter_sql}
                GROUP BY endpoint, method, service
                HAVING SUM(CASE WHEN error THEN 1 ELSE 0 END) > 0
                ORDER BY error_count DESC
                LIMIT 5
            """, params)
            top_failing = cur.fetchall()
            
            formatted_failing = []
            for tf in top_failing:
                tot = tf["total_requests"]
                errs = tf["error_count"]
                formatted_failing.append({
                    "endpoint": tf["endpoint"],
                    "method": tf["method"],
                    "service": tf["service"],
                    "errors": errs,
                    "errorRate": round((errs / tot * 100.0), 1)
                })

            # 4. Recent error logs (limit 10)
            cur.execute(f"""
                SELECT 
                    timestamp, 
                    endpoint, 
                    method, 
                    status_code, 
                    latency_ms, 
                    service, 
                    instance_id, 
                    error
                FROM raw_events
                WHERE timestamp > NOW() - INTERVAL '5 minutes' AND error = TRUE {filter_sql}
                ORDER BY timestamp DESC
                LIMIT 10
            """, params)
            recent_errors = cur.fetchall()
            for re in recent_errors:
                re["timestamp"] = re["timestamp"].isoformat()

            return {
                "error_rate": f"{overall_rate}%",
                "timeline": {
                    "labels": labels,
                    "data": timeline_data
                },
                "breakdown": {
                    "err_4xx": err_4xx,
                    "err_5xx": err_5xx
                },
                "top_failing_endpoints": formatted_failing,
                "recent_errors": recent_errors
            }
    finally:
        conn.close()

@app.get("/metrics/top-endpoints")
async def get_top_endpoints(
    sort: str = Query("traffic"), # errors | traffic | latency
    limit: int = Query(10)
):
    """
    Ranks list of endpoints with requests count, average latency, error rate.
    """
    conn = get_db_connection()
    try:
        # We can queries from endpoint_stats table (or dynamically aggregates from raw_events last 15 minutes)
        # Using endpoint_stats table is extremely fast!
        sort_col = "total_requests"
        if sort == "errors":
            sort_col = "total_errors"
        elif sort == "latency":
            sort_col = "avg_latency"

        query = f"""
            SELECT 
                endpoint,
                method,
                service,
                total_requests as requests,
                ROUND(avg_latency) as "avgLatency",
                ROUND((total_errors::float / GREATEST(total_requests, 1) * 100.0)::numeric, 1)::float as "errorRate",
                last_seen as "lastSeen"
            FROM endpoint_stats
            ORDER BY {sort_col} DESC
            LIMIT %s
        """
        with conn.cursor() as cur:
            cur.execute(query, (limit,))
            rows = cur.fetchall()
            for r in rows:
                r["lastSeen"] = r["lastSeen"].isoformat()
            return rows
    finally:
        conn.close()

@app.get("/metrics/anomalies")
async def get_anomalies(
    severity: Optional[str] = Query(None),
    limit: int = Query(50)
):
    """
    Get recent anomaly events.
    """
    conn = get_db_connection()
    try:
        filter_sql = ""
        params = []
        if severity:
            filter_sql += " WHERE severity = %s"
            params.append(severity)
            
        query = f"""
            SELECT 
                id,
                detected_at as timestamp,
                endpoint,
                service,
                anomaly_type as type,
                severity,
                resolved,
                resolved_at as "resolvedTime",
                description
            FROM anomaly_events
            {filter_sql}
            ORDER BY detected_at DESC
            LIMIT %s
        """
        params.append(limit)
        with conn.cursor() as cur:
            cur.execute(query, params)
            rows = cur.fetchall()
            for r in rows:
                r["timestamp"] = r["timestamp"].isoformat()
                if r["resolvedTime"]:
                    r["resolvedTime"] = r["resolvedTime"].isoformat()
            return rows
    finally:
        conn.close()

@app.get("/metrics/events/stream")
async def get_events_stream(limit: int = Query(100)):
    """
    Fetch most recent raw events for display.
    """
    conn = get_db_connection()
    try:
        query = """
            SELECT 
                timestamp,
                endpoint,
                method,
                status_code,
                latency_ms,
                service,
                instance_id,
                error
            FROM raw_events
            ORDER BY timestamp DESC
            LIMIT %s
        """
        with conn.cursor() as cur:
            cur.execute(query, (limit,))
            rows = cur.fetchall()
            for r in rows:
                r["timestamp"] = r["timestamp"].isoformat()
            return rows
    finally:
        conn.close()

@app.get("/metrics/throughput")
async def get_throughput():
    """
    Throughput endpoint: requests_per_second timeseries for last 30 minutes in 1-minute buckets.
    """
    conn = get_db_connection()
    try:
        query = """
            SELECT 
                (FLOOR(EXTRACT(EPOCH FROM timestamp) / 60) * 60) as bucket_epoch,
                COUNT(*) as reqs
            FROM raw_events
            WHERE timestamp > NOW() - INTERVAL '30 minutes'
            GROUP BY bucket_epoch
            ORDER BY bucket_epoch ASC
        """
        with conn.cursor() as cur:
            cur.execute(query)
            rows = cur.fetchall()

            # Align 30 minute buckets
            now_epoch = int(datetime.datetime.utcnow().timestamp())
            start_epoch = ((now_epoch - 1800) // 60) * 60
            
            ts_buckets = {start_epoch + i*60: 0 for i in range(30)}
            for r in rows:
                b_epoch = int(r["bucket_epoch"])
                if b_epoch in ts_buckets:
                    ts_buckets[b_epoch] = r["reqs"]

            labels = []
            data = []
            
            for b in sorted(ts_buckets.keys()):
                time_lbl = datetime.datetime.utcfromtimestamp(b).strftime("%H:%M")
                labels.append(time_lbl)
                rps = round((ts_buckets[b] / 60.0), 2)
                data.append(rps)

            return {
                "labels": labels,
                "data": data
            }
    finally:
        conn.close()
