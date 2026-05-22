import { store } from '../telemetry-store.js';
import { configureChartJS } from '../charts.js';

configureChartJS();

let chart = null;
let isUsingAPI = false;
let apiInterval = null;

const windowSelect = document.getElementById('filter-window');
const serviceSelect = document.getElementById('filter-service');
const endpointSelect = document.getElementById('filter-endpoint');

const labelAvg = document.getElementById('lbl-avg');
const labelP95 = document.getElementById('lbl-p95');
const labelP99 = document.getElementById('lbl-p99');

// Cache lists to avoid redundant renders
let loadedServices = [];

function initFilters() {
  // Populate services dropdown from mock store initially or keep static fallback
  loadedServices = store.getServicesList();
  
  serviceSelect.innerHTML = '<option value="">All Services</option>' + 
    loadedServices.map(s => `<option value="${s}">${s}</option>`).join('');

  serviceSelect.addEventListener('change', () => {
    updateEndpointDropdown();
    refreshLatencyData();
  });

  endpointSelect.addEventListener('change', () => {
    refreshLatencyData();
  });

  windowSelect.addEventListener('change', () => {
    refreshLatencyData();
  });

  updateEndpointDropdown();
}

function updateEndpointDropdown() {
  const service = serviceSelect.value;
  const endpoints = store.getEndpointsForService(service);

  endpointSelect.innerHTML = '<option value="">All Endpoints</option>' + 
    endpoints.map(e => `<option value="${e}">${e}</option>`).join('');
}

function initChart() {
  const ctx = document.getElementById('canvas-latency-chart').getContext('2d');
  
  chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: [],
      datasets: [
        {
          label: 'Avg Latency',
          data: [],
          borderColor: '#58a6ff',
          backgroundColor: 'rgba(88, 166, 255, 0.05)',
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 4,
          tension: 0.15,
          fill: true
        },
        {
          label: 'p95 Latency',
          data: [],
          borderColor: '#d29922',
          backgroundColor: 'transparent',
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 4,
          tension: 0.15
        },
        {
          label: 'p99 Latency',
          data: [],
          borderColor: '#f85149',
          backgroundColor: 'transparent',
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 4,
          tension: 0.15
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index',
        intersect: false
      },
      scales: {
        y: {
          beginAtZero: true,
          title: {
            display: true,
            text: 'Latency (ms)',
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
          position: 'top',
          labels: {
            boxWidth: 12,
            boxHeight: 12
          }
        }
      }
    }
  });
}

// Mock Fallback Refresh
function refreshChartMock() {
  if (!chart) return;

  const windowMs = parseInt(windowSelect.value, 10);
  const service = serviceSelect.value;
  const endpoint = endpointSelect.value;

  // Determine bucket size based on total window duration
  let bucketSizeMs = 15000; // default for 5m
  if (windowMs === 60000) {
    bucketSizeMs = 5000; // 1m
  } else if (windowMs === 900000) {
    bucketSizeMs = 30000; // 15m
  }

  const { labels, avgData, p95Data, p99Data } = store.getLatencyTimeCharts(
    windowMs,
    bucketSizeMs,
    service,
    endpoint
  );

  chart.data.labels = labels;
  chart.data.datasets[0].data = avgData;
  chart.data.datasets[1].data = p95Data;
  chart.data.datasets[2].data = p99Data;
  chart.update('none');

  const filteredEvents = store.getFilteredEvents({ service, endpoint });
  const cutoff = Date.now() - windowMs;
  
  const activeEvents = filteredEvents.filter(e => new Date(e.timestamp).getTime() > cutoff);
  const percentiles = store.getLatencyPercentiles(activeEvents);

  labelAvg.textContent = `${percentiles.avg}ms`;
  labelP95.textContent = `${percentiles.p95}ms`;
  labelP99.textContent = `${percentiles.p99}ms`;
}

// Live API Refresh
async function refreshLatencyData() {
  const windowMs = parseInt(windowSelect.value, 10);
  const service = serviceSelect.value || "";
  const endpoint = endpointSelect.value || "";

  // Convert milliseconds to API window strings (5m, 15m, 1h, 1m)
  let windowStr = "5m";
  if (windowMs === 60000) windowStr = "1m";
  else if (windowMs === 900000) windowStr = "15m";
  else if (windowMs === 3600000) windowStr = "1h";

  try {
    const url = `http://localhost:8001/metrics/latency?window=${windowStr}&service=${encodeURIComponent(service)}&endpoint=${encodeURIComponent(endpoint)}`;
    const response = await fetch(url);
    if (!response.ok) throw new Error("Latency endpoint failed");

    const data = await response.json();
    isUsingAPI = true;

    if (chart) {
      chart.data.labels = data.labels;
      chart.data.datasets[0].data = data.avgData;
      chart.data.datasets[1].data = data.p95Data;
      chart.data.datasets[2].data = data.p99Data;
      chart.update('none');
    }

    labelAvg.textContent = `${data.summary.avg}ms`;
    labelP95.textContent = `${data.summary.p95}ms`;
    labelP99.textContent = `${data.summary.p99}ms`;

  } catch (err) {
    console.warn("Failed to retrieve live API latency metrics. Falling back to local data.", err);
    isUsingAPI = false;
    refreshChartMock();
  }
}

// Boot Page
initFilters();
initChart();
refreshLatencyData();

// Start API Poller (10 seconds)
apiInterval = setInterval(refreshLatencyData, 10000);

// Subscribe to store events (only triggers in mock fallback mode)
const unsubscribeMock = store.subscribe((type) => {
  if (!isUsingAPI && type === 'new_events') {
    const servicesList = store.getServicesList();
    if (servicesList.length !== loadedServices.length) {
      initFilters();
    }
    refreshChartMock();
  }
});

// Clean up
window.addEventListener('beforeunload', () => {
  clearInterval(apiInterval);
  unsubscribeMock();
});
