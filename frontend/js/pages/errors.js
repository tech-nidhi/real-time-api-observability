import { store } from '../telemetry-store.js';
import { configureChartJS } from '../charts.js';

configureChartJS();

let timelineChart = null;
let breakdownChart = null;
let isUsingAPI = false;
let apiInterval = null;

const labelErrRate = document.getElementById('lbl-err-rate');
const tableBody = document.getElementById('failing-endpoints-tbody');
const logsFeed = document.getElementById('error-logs-feed');

function initCharts() {
  const ctxTimeline = document.getElementById('canvas-error-timeline').getContext('2d');
  timelineChart = new Chart(ctxTimeline, {
    type: 'line',
    data: {
      labels: [],
      datasets: [{
        label: 'Error Rate (%)',
        data: [],
        borderColor: '#f85149',
        backgroundColor: 'rgba(248, 81, 73, 0.05)',
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.15,
        fill: true
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          beginAtZero: true,
          max: 100,
          title: {
            display: true,
            text: 'Error Rate (%)',
            color: '#8b949e'
          }
        },
        x: {
          grid: {
            display: false
          }
        }
      },
      plugins: {
        legend: {
          display: false
        }
      }
    }
  });

  const ctxBreakdown = document.getElementById('canvas-error-status-breakdown').getContext('2d');
  breakdownChart = new Chart(ctxBreakdown, {
    type: 'doughnut',
    data: {
      labels: ['4xx Client Errors', '5xx Server Errors'],
      datasets: [{
        data: [0, 0],
        backgroundColor: ['#d29922', '#f85149'],
        borderColor: '#121620',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'right',
          labels: {
            boxWidth: 12
          }
        }
      },
      cutout: '65%'
    }
  });
}

function getErrorMessage(statusCode, service) {
  switch (statusCode) {
    case 400:
      return "Bad Request: Malformed JSON packet format in transaction body.";
    case 401:
      return "Unauthorized: Token verification failed, authorization signature missing.";
    case 404:
      return "Not Found: Document ID query lookup returned zero rows.";
    case 500:
      return `Internal Server Error: Db connection pool exhaust in service cluster '${service}'.`;
    case 503:
      return `Service Unavailable: Circuit breaker opened for '${service}', fallback active.`;
    default:
      return "Protocol Error: Unexpected response returned from downstream service cluster.";
  }
}

// 1. Mock Fallback Refresh
function refreshDataMock() {
  const windowMs = 300000; // 5 Minutes rolling
  const cutoff = Date.now() - windowMs;

  const allEvents = store.getFilteredEvents();
  const windowEvents = allEvents.filter(e => new Date(e.timestamp).getTime() > cutoff);
  const errorEvents = windowEvents.filter(e => e.error);

  if (windowEvents.length === 0) {
    labelErrRate.textContent = "0.0%";
  } else {
    const rate = (errorEvents.length / windowEvents.length) * 100;
    labelErrRate.textContent = `${rate.toFixed(1)}%`;
  }

  const timelineData = store.getErrorRateTimeCharts(windowMs, 15000);
  if (timelineChart) {
    timelineChart.data.labels = timelineData.labels;
    timelineChart.data.datasets[0].data = timelineData.data;
    timelineChart.update('none');
  }

  const err4xx = errorEvents.filter(e => e.status_code >= 400 && e.status_code < 500).length;
  const err5xx = errorEvents.filter(e => e.status_code >= 500).length;

  if (breakdownChart) {
    breakdownChart.data.datasets[0].data = [err4xx, err5xx];
    breakdownChart.update('none');
  }

  updateFailingEndpointsList(
    calculateMockFailingEndpoints(errorEvents, windowEvents)
  );

  updateErrorLogsList(errorEvents.slice(0, 10));
}

function calculateMockFailingEndpoints(errorEvents, windowEvents) {
  const groupings = {};
  windowEvents.forEach(e => {
    const key = `${e.method} ${e.endpoint}`;
    if (!groupings[key]) {
      groupings[key] = {
        endpoint: e.endpoint,
        method: e.method,
        service: e.service,
        total: 0,
        errors: 0
      };
    }
    groupings[key].total++;
    if (e.error) {
      groupings[key].errors++;
    }
  });

  return Object.values(groupings)
    .filter(g => g.errors > 0)
    .map(g => {
      g.errorRate = (g.errors / g.total) * 100;
      return g;
    })
    .sort((a, b) => b.errors - a.errors)
    .slice(0, 5);
}

// 2. DOM Renderers (Shared)
function updateFailingEndpointsList(sortedEndpoints) {
  if (sortedEndpoints.length === 0) {
    tableBody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; color: var(--text-muted); font-family: var(--font-mono);">
          Zero endpoint errors in this window.
        </td>
      </tr>
    `;
    return;
  }

  tableBody.innerHTML = sortedEndpoints.map(g => `
    <tr>
      <td style="font-family: var(--font-mono); font-weight: bold; color: var(--text-primary);">${g.endpoint}</td>
      <td><span class="badge ${g.method.toLowerCase()}">${g.method}</span></td>
      <td style="font-family: var(--font-mono); font-size: 0.8rem; color: var(--text-secondary);">${g.service}</td>
      <td style="font-family: var(--font-mono); font-weight: bold; color: var(--color-danger);">${g.errors}</td>
      <td style="font-family: var(--font-mono); color: var(--color-danger); font-weight: 500;">
        ${g.errorRate.toFixed(1)}%
      </td>
    </tr>
  `).join('');
}

function updateErrorLogsList(errorEvents) {
  if (errorEvents.length === 0) {
    logsFeed.innerHTML = `
      <div style="color: var(--text-muted); font-family: var(--font-mono); font-size: 0.85rem; text-align: center; padding-top: 3.5rem;">
        No error events in recent stream buffer.
      </div>
    `;
    return;
  }

  logsFeed.innerHTML = errorEvents.map(e => {
    const time = new Date(e.timestamp).toLocaleTimeString();
    const errorMsg = getErrorMessage(e.status_code, e.service);
    
    return `
      <div class="log-entry error-log" style="padding: 0.6rem; font-size: 0.8rem;">
        <div style="display: flex; justify-content: space-between; font-family: var(--font-mono); color: var(--text-secondary); margin-bottom: 0.2rem;">
          <div>
            <span style="color: var(--color-danger); font-weight: bold;">[${time}]</span>
            <span class="badge ${e.method.toLowerCase()}" style="font-size: 0.65rem; padding: 1px 4px; vertical-align: middle; line-height: 1;">${e.method}</span>
            <strong style="color: var(--text-primary); margin-left: 2px;">${e.endpoint}</strong>
          </div>
          <div>
            <span class="status-code server-err">${e.status_code}</span>
          </div>
        </div>
        <div style="font-family: var(--font-mono); color: var(--text-secondary); font-size: 0.75rem; margin-bottom: 0.3rem;">
          SERVICE: ${e.service} | INSTANCE: ${e.instance_id}
        </div>
        <div style="font-family: var(--font-mono); color: var(--text-primary); border-top: 1px solid rgba(255, 255, 255, 0.03); padding-top: 0.25rem;">
          ${errorMsg}
        </div>
      </div>
    `;
  }).join('');
}

// 3. API Data Fetcher
async function refreshErrorsAPI() {
  try {
    // Read optional service selector filter (add if there is any select-service filter element on this page, or default to all)
    // Wait, the errors.html page has no service filter element (only latency and logs do). So service is always empty/all.
    const url = 'http://localhost:8001/metrics/errors';
    const response = await fetch(url);
    if (!response.ok) throw new Error("Errors API failed");

    const data = await response.json();
    isUsingAPI = true;

    // Update overall error rate text
    labelErrRate.textContent = data.error_rate;

    // Render timeline chart
    if (timelineChart) {
      timelineChart.data.labels = data.timeline.labels;
      timelineChart.data.datasets[0].data = data.timeline.data;
      timelineChart.update('none');
    }

    // Render breakdown doughnut chart
    if (breakdownChart) {
      breakdownChart.data.datasets[0].data = [data.breakdown.err_4xx, data.breakdown.err_5xx];
      breakdownChart.update('none');
    }

    // Render tables and lists
    updateFailingEndpointsList(data.top_failing_endpoints);
    updateErrorLogsList(data.recent_errors);

  } catch (err) {
    console.warn("Failed to retrieve live error metrics. Falling back to local data.", err);
    isUsingAPI = false;
    refreshDataMock();
  }
}

// Boot Page
initCharts();
refreshErrorsAPI();

// Start API Poller (10 seconds)
apiInterval = setInterval(refreshErrorsAPI, 10000);

// Subscribe to local store events (mock fallback only)
const unsubscribeMock = store.subscribe((type) => {
  if (!isUsingAPI && type === 'new_events') {
    refreshDataMock();
  }
});

// Clean up
window.addEventListener('beforeunload', () => {
  clearInterval(apiInterval);
  unsubscribeMock();
});
