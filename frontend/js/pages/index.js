import { store } from '../telemetry-store.js';
import { drawSparkline } from '../charts.js';

// Base benchmarks to calculate trends against
const BASELINES = {
  requests: 120, // baseline requests per min
  latency: 120,  // baseline ms
  errors: 1.5,   // baseline error %
  rps: 2.0       // baseline requests/sec
};

let isUsingAPI = false;

// 1. Fetch metrics from the 60s rolling window (Mock Fallback)
function updateDashboardMock() {
  const metrics = store.getAggregatedMetrics(60000);
  
  // Update metric value cards
  document.getElementById('metric-requests').textContent = metrics.totalRequests;
  document.getElementById('metric-latency').innerHTML = `${metrics.avgLatency}<span style="font-size: 1rem; color: var(--text-secondary); font-weight: normal;">ms</span>`;
  document.getElementById('metric-errors').textContent = `${metrics.errorRate}%`;
  document.getElementById('metric-rps').innerHTML = `${metrics.requestsPerSec}<span style="font-size: 1rem; color: var(--text-secondary); font-weight: normal;">req/s</span>`;

  // Compute and render trends
  updateTrendBadge('trend-requests', metrics.totalRequests, BASELINES.requests, false);
  updateTrendBadge('trend-latency', metrics.avgLatency, BASELINES.latency, true);
  updateTrendBadge('trend-errors', metrics.errorRate, BASELINES.errors, true);
  updateTrendBadge('trend-rps', metrics.requestsPerSec, BASELINES.rps, false, true);

  // Render Sparkline charts (using the last 15 periods of 5-second buckets)
  const sparklinePeriods = store.getSparklineData(75000, 15);
  
  const reqData = sparklinePeriods.map(p => p.reqs);
  const latData = sparklinePeriods.map(p => p.latency);
  const errData = sparklinePeriods.map(p => p.errors);
  const rpsData = sparklinePeriods.map(p => p.reqs / 5);

  drawSparkline(document.getElementById('canvas-sparkline-requests'), reqData, 'rgba(88, 166, 255, 1)');
  drawSparkline(document.getElementById('canvas-sparkline-latency'), latData, 'rgba(210, 153, 34, 1)');
  drawSparkline(document.getElementById('canvas-sparkline-errors'), errData, 'rgba(248, 81, 73, 1)');
  drawSparkline(document.getElementById('canvas-sparkline-rps'), rpsData, 'rgba(63, 185, 80, 1)');

  // Render active anomalies list
  renderAnomaliesList(store.getAnomalies().slice(0, 4));

  // Render services health table
  renderServicesHealthMock();
}

function updateTrendBadge(elementId, current, baseline, lowerIsBetter, higherIsBetter = false) {
  const badge = document.getElementById(elementId);
  if (!badge) return;

  if (baseline === 0) baseline = 1;
  const pctChange = ((current - baseline) / baseline) * 100;
  const sign = pctChange >= 0 ? '+' : '';
  badge.textContent = `${sign}${pctChange.toFixed(0)}%`;

  // Reset classes
  badge.className = 'trend-badge';

  if (Math.abs(pctChange) < 5) {
    badge.classList.add('trend-neutral');
  } else if (lowerIsBetter) {
    if (pctChange > 0) {
      badge.classList.add('trend-up'); // Higher is worse (e.g. latency/errors)
    } else {
      badge.classList.add('trend-down'); // Lower is better
    }
  } else if (higherIsBetter) {
    if (pctChange > 0) {
      badge.classList.add('trend-down'); // Higher is better (e.g. throughput, trend-down is green colored)
    } else {
      badge.classList.add('trend-up'); // Lower is worse (red colored)
    }
  } else {
    // Neutral volume changes
    badge.classList.add('trend-neutral');
  }
}

function renderAnomaliesList(anomalies) {
  const container = document.getElementById('anomalies-list');
  if (!container) return;

  if (anomalies.length === 0) {
    container.innerHTML = `
      <div style="color: var(--text-muted); font-family: var(--font-mono); font-size: 0.85rem; text-align: center; padding-top: 3.5rem;">
        NO ANOMALIES DETECTED IN ACTIVE STREAM
      </div>
    `;
    return;
  }

  container.innerHTML = anomalies.map(anom => {
    const isCritical = anom.severity === 'critical';
    const severityBadge = `<span class="badge" style="background-color: ${isCritical ? 'var(--color-danger-bg)' : 'var(--color-warning-bg)'}; color: ${isCritical ? 'var(--color-danger)' : 'var(--color-warning)'}; border: 1px solid ${isCritical ? 'rgba(248, 81, 73, 0.2)' : 'rgba(210, 153, 34, 0.2)'};">${anom.severity}</span>`;
    const resolvedBadge = anom.resolved
      ? `<span class="badge" style="background-color: var(--color-success-bg); color: var(--color-success); border: 1px solid rgba(63, 185, 80, 0.2);">RESOLVED</span>`
      : `<span class="badge" style="background-color: rgba(248, 81, 73, 0.15); color: var(--color-danger); border: 1px solid rgba(248, 81, 73, 0.3); animation: flash 1s infinite alternate;">ACTIVE</span>`;

    return `
      <div class="anomaly-card ${anom.resolved ? 'info' : (isCritical ? 'critical' : 'warning')}" style="padding: 0.75rem; font-size: 0.85rem;">
        <div class="anomaly-details">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.25rem;">
            <strong style="font-family: var(--font-mono); color: var(--text-primary);">${anom.type}</strong>
            <div style="display: flex; gap: 0.4rem;">
              ${severityBadge}
              ${resolvedBadge}
            </div>
          </div>
          <div style="font-family: var(--font-mono); color: var(--text-secondary); margin-bottom: 0.4rem; font-size: 0.75rem;">
            SERVICE: ${anom.service} | TIME: ${new Date(anom.timestamp).toLocaleTimeString()}
          </div>
          <div style="color: var(--text-primary); font-size: 0.8rem; background-color: var(--bg-primary); padding: 0.4rem; border-radius: 4px; border: 1px solid var(--border-color); font-family: var(--font-mono);">
            ${anom.description}
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function renderServicesHealthMock() {
  const tbody = document.getElementById('services-grid-body');
  if (!tbody) return;

  const services = store.getServicesList();
  
  // Calculate health metrics for each service in the last 2 minutes
  const now = Date.now();
  const windowMs = 120000;
  const recentEvents = store.getFilteredEvents();
  const windowEvents = recentEvents.filter(e => now - new Date(e.timestamp).getTime() < windowMs);

  const html = services.map(serviceName => {
    const sEvents = windowEvents.filter(e => e.service === serviceName);
    
    if (sEvents.length === 0) {
      return `
        <tr>
          <td style="font-family: var(--font-mono); font-weight: bold; color: var(--text-primary);">${serviceName}</td>
          <td style="font-family: var(--font-mono);">0</td>
          <td style="font-family: var(--font-mono); color: var(--text-muted);">-</td>
          <td style="font-family: var(--font-mono); color: var(--text-muted);">-</td>
          <td><span class="badge" style="background-color: var(--border-color); color: var(--text-muted);">INACTIVE</span></td>
        </tr>
      `;
    }

    const count = sEvents.length;
    const errors = sEvents.filter(e => e.error).length;
    const errorRate = (errors / count) * 100;
    
    const sumLatency = sEvents.reduce((acc, e) => acc + e.latency_ms, 0);
    const avgLatency = Math.round(sumLatency / count);

    // Determine status
    let statusClass = 'healthy';
    let statusText = 'HEALTHY';
    
    if (errorRate > 15 || avgLatency > 1200) {
      statusClass = 'down';
      statusText = 'CRITICAL';
    } else if (errorRate > 3 || avgLatency > 350) {
      statusClass = 'degraded';
      statusText = 'DEGRADED';
    }

    return `
      <tr>
        <td style="font-family: var(--font-mono); font-weight: bold; color: var(--text-primary);">${serviceName}</td>
        <td style="font-family: var(--font-mono);">${count}</td>
        <td style="font-family: var(--font-mono); color: var(--color-info);">${avgLatency}ms</td>
        <td style="font-family: var(--font-mono); color: ${errorRate > 0 ? 'var(--color-danger)' : 'var(--text-secondary)'};">
          ${errorRate.toFixed(1)}%
        </td>
        <td>
          <span class="status-indicator ${statusClass}" style="font-size: 0.7rem; padding: 2px 6px;">${statusText}</span>
        </td>
      </tr>
    `;
  }).join('');

  tbody.innerHTML = html;
}

function renderServicesHealthData(services) {
  const tbody = document.getElementById('services-grid-body');
  if (!tbody) return;

  tbody.innerHTML = services.map(s => {
    let statusClass = 'healthy';
    if (s.status === 'CRITICAL') {
      statusClass = 'down';
    } else if (s.status === 'DEGRADED') {
      statusClass = 'degraded';
    } else if (s.status === 'INACTIVE') {
      statusClass = 'inactive';
    }

    const avgLatencyVal = s.count > 0 ? `${s.avg_latency}ms` : '-';
    const errorRateVal = s.count > 0 ? `${s.error_rate}%` : '-';

    return `
      <tr>
        <td style="font-family: var(--font-mono); font-weight: bold; color: var(--text-primary);">${s.service}</td>
        <td style="font-family: var(--font-mono);">${s.count}</td>
        <td style="font-family: var(--font-mono); color: var(--color-info);">${avgLatencyVal}</td>
        <td style="font-family: var(--font-mono); color: ${s.error_rate > 0 ? 'var(--color-danger)' : 'var(--text-secondary)'};">
          ${errorRateVal}
        </td>
        <td>
          <span class="status-indicator ${statusClass.toLowerCase()}" style="font-size: 0.7rem; padding: 2px 6px;">${s.status}</span>
        </td>
      </tr>
    `;
  }).join('');
}

// 2. Fetch metrics from live backend API
async function updateDashboardAPI() {
  try {
    const response = await fetch('http://localhost:8001/metrics/overview');
    if (!response.ok) throw new Error("Metrics endpoint failed");
    
    const data = await response.json();
    isUsingAPI = true;

    // Update connection status label
    const connStatus = document.getElementById('connection-status');
    if (connStatus) {
      connStatus.innerHTML = `<span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background-color: var(--color-success);"></span> CONNECTED (API)`;
    }

    // Update metric value cards
    document.getElementById('metric-requests').textContent = data.total_requests;
    document.getElementById('metric-latency').innerHTML = `${data.avg_latency}<span style="font-size: 1rem; color: var(--text-secondary); font-weight: normal;">ms</span>`;
    document.getElementById('metric-errors').textContent = `${data.error_rate}%`;
    document.getElementById('metric-rps').innerHTML = `${data.requests_per_second}<span style="font-size: 1rem; color: var(--text-secondary); font-weight: normal;">req/s</span>`;

    // Compute trends
    updateTrendBadge('trend-requests', data.total_requests, BASELINES.requests, false);
    updateTrendBadge('trend-latency', data.avg_latency, BASELINES.latency, true);
    updateTrendBadge('trend-errors', data.error_rate, BASELINES.errors, true);
    updateTrendBadge('trend-rps', data.requests_per_second, BASELINES.rps, false, true);

    // Draw sparklines
    drawSparkline(document.getElementById('canvas-sparkline-requests'), data.sparklines.requests, 'rgba(88, 166, 255, 1)');
    drawSparkline(document.getElementById('canvas-sparkline-latency'), data.sparklines.latency, 'rgba(210, 153, 34, 1)');
    drawSparkline(document.getElementById('canvas-sparkline-errors'), data.sparklines.errors, 'rgba(248, 81, 73, 1)');
    drawSparkline(document.getElementById('canvas-sparkline-rps'), data.sparklines.rps, 'rgba(63, 185, 80, 1)');

    // Render anomalies
    renderAnomaliesList(data.anomalies);

    // Render service health list
    renderServicesHealthData(data.services);

  } catch (error) {
    console.warn("Could not connect to Metrics API. Falling back to local mock data stream.", error);
    isUsingAPI = false;
    
    const connStatus = document.getElementById('connection-status');
    if (connStatus) {
      connStatus.innerHTML = `<span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background-color: var(--color-warning);"></span> CONNECTED (MOCK)`;
    }
    
    updateDashboardMock();
  }
}

// Boot Page
// Start API poller (5 seconds)
updateDashboardAPI();
const apiInterval = setInterval(updateDashboardAPI, 5000);

// Also subscribe to mock store events in case API is disconnected
const unsubscribeMock = store.subscribe((type) => {
  if (!isUsingAPI && (type === 'new_events' || type === 'anomalies')) {
    updateDashboardMock();
  }
});

// Clean up
window.addEventListener('beforeunload', () => {
  clearInterval(apiInterval);
  unsubscribeMock();
});
