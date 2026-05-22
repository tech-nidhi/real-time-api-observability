import os
import time
from datetime import datetime
from pyspark.sql import SparkSession
from pyspark.sql.functions import col, from_json, to_timestamp, window, avg, count, sum, when, expr
from pyspark.sql.types import StructType, StructField, StringType, IntegerType, DoubleType, BooleanType
import psycopg2
from psycopg2 import pool

# Database connection pool setup on the Spark driver
DB_HOST = os.getenv("DB_HOST", "postgres")
DB_PORT = os.getenv("DB_PORT", "5432")
DB_NAME = os.getenv("DB_NAME", "observability")
DB_USER = os.getenv("DB_USER", "postgres")
DB_PASSWORD = os.getenv("DB_PASSWORD", "postgres")

# Base latencies for calculating rolling baseline fallbacks
DEFAULT_BASELINES = {
    "/users": 80.0,
    "/payments": 350.0,
    "/products": 70.0,
    "/orders": 90.0,
    "/auth/login": 60.0
}

def get_default_baseline(endpoint: str) -> float:
    for prefix, val in DEFAULT_BASELINES.items():
        if endpoint.startswith(prefix):
            return val
    return 100.0

try:
    connection_pool = psycopg2.pool.SimpleConnectionPool(
        1, 10,
        host=DB_HOST,
        port=DB_PORT,
        database=DB_NAME,
        user=DB_USER,
        password=DB_PASSWORD
    )
    print("Database connection pool created successfully.")
except Exception as e:
    print(f"Error creating database connection pool: {e}")
    connection_pool = None

def process_batch(batch_df, batch_id):
    """
    Spark structured streaming foreachBatch writer.
    Processes a static micro-batch DataFrame, persists the raw records,
    aggregates windows, checks anomalies, and performs PostgreSQL upserts.
    """
    print(f"--- Processing Batch: {batch_id} ---")
    batch_df.persist()
    
    cnt = batch_df.count()
    if cnt == 0:
        print("Empty batch, skipping.")
        batch_df.unpersist()
        return

    print(f"Batch contains {cnt} raw events.")

    # 1. Write raw events to postgres using PySpark JDBC Writer
    try:
        raw_to_write = batch_df.select(
            col("timestamp"),
            col("endpoint"),
            col("method"),
            col("status_code"),
            col("latency_ms"),
            col("service"),
            col("instance_id"),
            col("error")
        )
        
        raw_to_write.write \
            .format("jdbc") \
            .option("url", f"jdbc:postgresql://{DB_HOST}:{DB_PORT}/{DB_NAME}") \
            .option("dbtable", "raw_events") \
            .option("user", DB_USER) \
            .option("password", DB_PASSWORD) \
            .option("driver", "org.postgresql.Driver") \
            .mode("append") \
            .save()
        print("Raw events saved to database.")
    except Exception as e:
        print(f"Error saving raw events: {e}")

    # 2. Compute 1-minute tumbling windows
    # Note: tumbling window on event timestamp
    try:
        agg_df = batch_df \
            .groupBy(
                window(col("timestamp"), "1 minute"),
                col("endpoint"),
                col("method"),
                col("service")
            ).agg(
                avg("latency_ms").alias("avg_latency"),
                expr("percentile_approx(latency_ms, 0.95)").alias("p95_latency"),
                expr("percentile_approx(latency_ms, 0.99)").alias("p99_latency"),
                count("latency_ms").alias("request_count"),
                sum(when(col("error") == True, 1).otherwise(0)).alias("error_count")
            ).select(
                col("window.start").alias("window_start"),
                col("window.end").alias("window_end"),
                "endpoint", "method", "service",
                "avg_latency", "p95_latency", "p99_latency",
                "request_count", "error_count"
            )

        metrics_rows = agg_df.collect()
        print(f"Aggregated {len(metrics_rows)} window metrics in this batch.")
        
        if connection_pool:
            conn = connection_pool.getconn()
            try:
                with conn.cursor() as cursor:
                    for row in metrics_rows:
                        window_start = row["window_start"]
                        window_end = row["window_end"]
                        endpoint = row["endpoint"]
                        method = row["method"]
                        service = row["service"]
                        avg_latency = row["avg_latency"] or 0.0
                        p95_latency = row["p95_latency"] or avg_latency
                        p99_latency = row["p99_latency"] or avg_latency
                        request_count = row["request_count"] or 0
                        error_count = row["error_count"] or 0
                        
                        # Calculate error rate and rps
                        error_rate = (error_count / request_count * 100.0) if request_count > 0 else 0.0
                        requests_per_second = request_count / 60.0

                        # Get baseline latency from endpoint_stats table (rolling average baseline)
                        cursor.execute(
                            "SELECT avg_latency FROM endpoint_stats WHERE endpoint = %s AND method = %s",
                            (endpoint, method)
                        )
                        db_row = cursor.fetchone()
                        baseline_latency = db_row[0] if db_row else get_default_baseline(endpoint)

                        # Detect Anomalies
                        is_latency_anomaly = (avg_latency > 3 * baseline_latency)
                        is_error_anomaly = (error_rate > 20.0)

                        if is_latency_anomaly or is_error_anomaly:
                            # Classify anomaly
                            anomaly_type = "Anomaly Alert"
                            severity = "warning"
                            description = ""

                            if is_latency_anomaly and is_error_anomaly:
                                anomaly_type = "Latency & Error Burst"
                                severity = "critical"
                                description = f"Critical latency spike ({avg_latency:.1f}ms vs baseline {baseline_latency:.1f}ms) AND error rate burst ({error_rate:.1f}%) detected on '{service}'."
                            elif is_error_anomaly:
                                anomaly_type = "Error Burst"
                                severity = "critical" if error_rate > 40.0 else "high"
                                description = f"Critical error rate burst ({error_rate:.1f}%) detected on service '{service}'."
                            elif is_latency_anomaly:
                                anomaly_type = "Latency Spike"
                                severity = "critical" if avg_latency > 5 * baseline_latency else "warning"
                                description = f"High average latency spike ({avg_latency:.1f}ms vs baseline {baseline_latency:.1f}ms) detected on '{endpoint}'."

                            # Insert into anomaly_events
                            cursor.execute(
                                """
                                INSERT INTO anomaly_events (detected_at, endpoint, service, anomaly_type, severity, avg_latency, baseline_latency, error_rate, description, resolved)
                                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, FALSE)
                                """,
                                (window_end, endpoint, service, anomaly_type, severity, avg_latency, baseline_latency, error_rate, description)
                            )
                            print(f"🚨 ANOMALY DETECTED: {anomaly_type} on {endpoint}")
                        else:
                            # Resolve active anomalies for this endpoint if it's healthy now
                            cursor.execute(
                                """
                                UPDATE anomaly_events
                                SET resolved = TRUE, resolved_at = NOW()
                                WHERE endpoint = %s AND service = %s AND resolved = FALSE
                                """,
                                (endpoint, service)
                            )

                        # Upsert into api_metrics
                        cursor.execute(
                            """
                            INSERT INTO api_metrics (window_start, window_end, endpoint, method, service, avg_latency, p95_latency, p99_latency, request_count, error_count, error_rate, requests_per_second)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                            ON CONFLICT (window_start, window_end, endpoint, method, service)
                            DO UPDATE SET
                              avg_latency = (api_metrics.avg_latency * api_metrics.request_count + EXCLUDED.avg_latency * EXCLUDED.request_count) / (api_metrics.request_count + EXCLUDED.request_count),
                              p95_latency = EXCLUDED.p95_latency,
                              p99_latency = EXCLUDED.p99_latency,
                              request_count = api_metrics.request_count + EXCLUDED.request_count,
                              error_count = api_metrics.error_count + EXCLUDED.error_count,
                              error_rate = ((api_metrics.error_count + EXCLUDED.error_count)::float / (api_metrics.request_count + EXCLUDED.request_count)) * 100,
                              requests_per_second = (api_metrics.request_count + EXCLUDED.request_count) / 60.0;
                            """,
                            (window_start, window_end, endpoint, method, service, avg_latency, p95_latency, p99_latency, request_count, error_count, error_rate, requests_per_second)
                        )

                        # Upsert into endpoint_stats
                        cursor.execute(
                            """
                            INSERT INTO endpoint_stats (endpoint, method, service, total_requests, total_errors, avg_latency, last_seen, updated_at)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
                            ON CONFLICT (endpoint, method, service)
                            DO UPDATE SET
                              total_requests = endpoint_stats.total_requests + EXCLUDED.total_requests,
                              total_errors = endpoint_stats.total_errors + EXCLUDED.total_errors,
                              avg_latency = (endpoint_stats.avg_latency * endpoint_stats.total_requests + EXCLUDED.avg_latency * EXCLUDED.total_requests) / (endpoint_stats.total_requests + EXCLUDED.total_requests),
                              last_seen = GREATEST(endpoint_stats.last_seen, EXCLUDED.last_seen),
                              updated_at = NOW();
                            """,
                            (endpoint, method, service, request_count, error_count, avg_latency, window_end)
                        )
                
                conn.commit()
                print("Metrics aggregated and upserted to tables.")
            except Exception as dberr:
                conn.rollback()
                print(f"Database transaction error: {dberr}")
            finally:
                connection_pool.putconn(conn)
    except Exception as e:
        print(f"Error executing aggregation and metrics persist: {e}")

    batch_df.unpersist()

def main():
    # Initialize Spark Session configured with Kafka and Postgres dependencies
    spark = SparkSession.builder \
        .appName("ApiTelemetryAggregator") \
        .config("spark.jars.packages", "org.apache.spark:spark-sql-kafka-0-10_2.12:3.4.0,org.postgresql:postgresql:42.6.0") \
        .config("spark.sql.streaming.forceDeleteTempCheckpointLocation", "true") \
        .getOrCreate()
    
    spark.sparkContext.setLogLevel("WARN")
    print("Spark Session started successfully!")

    # Define event schema
    schema = StructType([
        StructField("timestamp", StringType(), True),
        StructField("endpoint", StringType(), True),
        StructField("method", StringType(), True),
        StructField("status_code", IntegerType(), True),
        StructField("latency_ms", DoubleType(), True),
        StructField("service", StringType(), True),
        StructField("instance_id", StringType(), True),
        StructField("error", BooleanType(), True)
    ])

    # Read streaming data from Kafka
    kafka_bootstrap_servers = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:9092")
    
    print(f"Connecting stream to Kafka: {kafka_bootstrap_servers}")
    raw_stream = spark.readStream \
        .format("kafka") \
        .option("kafka.bootstrap.servers", kafka_bootstrap_servers) \
        .option("subscribe", "api-events") \
        .option("startingOffsets", "latest") \
        .load()

    # Parse JSON values
    parsed_stream = raw_stream \
        .selectExpr("CAST(value AS STRING) as json_val") \
        .select(from_json(col("json_val"), schema).alias("parsed")) \
        .select("parsed.*")

    # Cast timestamp string to proper Spark timestamp
    parsed_stream = parsed_stream.withColumn("timestamp", to_timestamp(col("timestamp")))

    # Setup the structured query with 2-minute watermark
    query = parsed_stream \
        .writeStream \
        .trigger(processingTime="5 seconds") \
        .foreachBatch(process_batch) \
        .option("checkpointLocation", "/tmp/spark-checkpoint") \
        .start()

    query.awaitTermination()

if __name__ == "__main__":
    main()
