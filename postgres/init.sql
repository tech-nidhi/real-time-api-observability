-- Create Database Tables for API Observability

CREATE TABLE IF NOT EXISTS raw_events (
  id SERIAL PRIMARY KEY,
  timestamp TIMESTAMP WITH TIME ZONE NOT NULL,
  endpoint VARCHAR(255) NOT NULL,
  method VARCHAR(10) NOT NULL,
  status_code INTEGER NOT NULL,
  latency_ms FLOAT NOT NULL,
  service VARCHAR(100) NOT NULL,
  instance_id VARCHAR(100) NOT NULL,
  error BOOLEAN NOT NULL
);

CREATE TABLE IF NOT EXISTS api_metrics (
  id SERIAL PRIMARY KEY,
  window_start TIMESTAMP WITH TIME ZONE NOT NULL,
  window_end TIMESTAMP WITH TIME ZONE NOT NULL,
  endpoint VARCHAR(255) NOT NULL,
  method VARCHAR(10) NOT NULL,
  service VARCHAR(100) NOT NULL,
  avg_latency FLOAT NOT NULL,
  p95_latency FLOAT NOT NULL,
  p99_latency FLOAT NOT NULL,
  request_count INTEGER NOT NULL,
  error_count INTEGER NOT NULL,
  error_rate FLOAT NOT NULL,
  requests_per_second FLOAT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT unique_metric_window UNIQUE (window_start, window_end, endpoint, method, service)
);

CREATE TABLE IF NOT EXISTS endpoint_stats (
  id SERIAL PRIMARY KEY,
  endpoint VARCHAR(255) NOT NULL,
  method VARCHAR(10) NOT NULL,
  service VARCHAR(100) NOT NULL,
  total_requests BIGINT NOT NULL,
  total_errors BIGINT NOT NULL,
  avg_latency FLOAT NOT NULL,
  last_seen TIMESTAMP WITH TIME ZONE NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT unique_endpoint UNIQUE (endpoint, method, service)
);

CREATE TABLE IF NOT EXISTS anomaly_events (
  id SERIAL PRIMARY KEY,
  detected_at TIMESTAMP WITH TIME ZONE NOT NULL,
  endpoint VARCHAR(255) NOT NULL,
  service VARCHAR(100) NOT NULL,
  anomaly_type VARCHAR(50) NOT NULL,
  severity VARCHAR(20) NOT NULL,
  avg_latency FLOAT NOT NULL,
  baseline_latency FLOAT NOT NULL,
  error_rate FLOAT NOT NULL,
  description TEXT NOT NULL,
  resolved BOOLEAN DEFAULT FALSE,
  resolved_at TIMESTAMP WITH TIME ZONE
);

-- Optimized Indices
CREATE INDEX IF NOT EXISTS idx_raw_events_timestamp ON raw_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_api_metrics_window_start ON api_metrics(window_start);
CREATE INDEX IF NOT EXISTS idx_api_metrics_endpoint ON api_metrics(endpoint);
CREATE INDEX IF NOT EXISTS idx_anomaly_events_detected_at ON anomaly_events(detected_at);
CREATE INDEX IF NOT EXISTS idx_endpoint_stats_endpoint ON endpoint_stats(endpoint);
