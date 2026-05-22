import { store } from '../telemetry-store.js';

const severityFilter = document.getElementById('select-severity');
const statusFilter = document.getElementById('select-status');
const anomalyCountLabel = document.getElementById('val-anomaly-count');
const feedBody = document.getElementById('anomalies-feed-body');
const injectBtn = document.getElementById('btn-inject-anomaly');

let isUsingAPI = false;
let apiAnomalies = [];
let apiInterval = null;

function initFeed() {
  severityFilter.addEventListener('change', renderAnomalyFeed);
  statusFilter.addEventListener('change', renderAnomalyFeed);

  injectBtn.addEventListener('click', async () => {
    if (isUsingAPI) {
      try {
        const types = ['Latency Spike', 'Error Burst', 'Traffic Surge'];
        const randomType = types[Math.floor(Math.random() * types.length)];
        const services = ['user-service', 'payment-service', 'inventory-service', 'order-service', 'auth-service'];
        const randomService = services[Math.floor(Math.random() * services.length)];
        
        const response = await fetch('http://localhost:8000/simulate/anomaly', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            type: randomType,
            service: randomService,
            duration: 25
          })
        });
        if (!response.ok) throw new Error("Failed to inject anomaly via API");
        console.log("Successfully injected backend anomaly:", randomType, "on", randomService);
        // Refresh immediately
        refreshAnomaliesAPI();
      } catch (err) {
        console.error("Could not inject backend anomaly:", err);
      }
    } else {
      // Inject and immediately redraw
      store.injectAnomaly();
    }
  });
}

function renderAnomalyFeed() {
  const anomalies = isUsingAPI ? apiAnomalies : store.getAnomalies();
  const severity = severityFilter.value;
  const status = statusFilter.value;

  // Filter
  const filtered = anomalies.filter(anom => {
    if (severity && anom.severity !== severity) return false;
    if (status) {
      if (status === 'active' && anom.resolved) return false;
      if (status === 'resolved' && !anom.resolved) return false;
    }
    return true;
  });

  anomalyCountLabel.textContent = filtered.length;

  if (filtered.length === 0) {
    feedBody.innerHTML = `
      <div style="color: var(--text-muted); font-family: var(--font-mono); font-size: 0.85rem; text-align: center; padding: 4rem 1rem;">
        No anomalies matching the current filter settings.
      </div>
    `;
    return;
  }

  feedBody.innerHTML = filtered.map(anom => {
    const isCritical = anom.severity === 'critical';
    
    const severityBadge = `<span class="badge" style="background-color: ${isCritical ? 'var(--color-danger-bg)' : 'var(--color-warning-bg)'}; color: ${isCritical ? 'var(--color-danger)' : 'var(--color-warning)'}; border: 1px solid ${isCritical ? 'rgba(248, 81, 73, 0.2)' : 'rgba(210, 153, 34, 0.2)'};">${anom.severity}</span>`;
    
    const activeBadge = anom.resolved
      ? `<span class="badge" style="background-color: var(--color-success-bg); color: var(--color-success); border: 1px solid rgba(63, 185, 80, 0.2);">RESOLVED</span>`
      : `<span class="badge" style="background-color: rgba(248, 81, 73, 0.15); color: var(--color-danger); border: 1px solid rgba(248, 81, 73, 0.3); animation: flash 1s infinite alternate;">ACTIVE ALERT</span>`;

    const timestamp = new Date(anom.timestamp).toLocaleString();
    const resolutionDetails = anom.resolved && (anom.resolvedTime || anom.resolved_at)
      ? `<div style="font-size: 0.75rem; color: var(--color-success); font-family: var(--font-mono); margin-top: 0.5rem; border-top: 1px dashed rgba(63, 185, 80, 0.2); padding-top: 0.4rem;">
           ✓ RESOLVED AT: ${new Date(anom.resolvedTime || anom.resolved_at).toLocaleString()}
         </div>`
      : '';

    return `
      <div class="anomaly-card ${anom.resolved ? 'info' : (isCritical ? 'critical' : 'warning')}" style="padding: 1.25rem;">
        <div class="anomaly-icon" style="font-size: 1.8rem; margin-right: 0.5rem;">
          ${anom.resolved ? '✓' : (isCritical ? '🚨' : '⚠️')}
        </div>
        <div class="anomaly-details">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.5rem;">
            <h3 style="font-family: var(--font-mono); font-size: 1rem; color: var(--text-primary); margin: 0;">
              ${anom.type}
            </h3>
            <div style="display: flex; gap: 0.5rem;">
              ${severityBadge}
              ${activeBadge}
            </div>
          </div>
          
          <div class="anomaly-meta" style="margin-bottom: 0.5rem;">
            <span>MICROSERVICE: <strong style="color: var(--text-primary);">${anom.service}</strong></span>
            <span>|</span>
            <span class="anomaly-time">DETECTED: ${timestamp}</span>
          </div>

          <div class="anomaly-desc">
            ${anom.description}
          </div>
          
          ${resolutionDetails}
        </div>
      </div>
    `;
  }).join('');
}

async function refreshAnomaliesAPI() {
  try {
    const response = await fetch('http://localhost:8001/metrics/anomalies?limit=50');
    if (!response.ok) throw new Error("Anomalies API failed");
    const data = await response.json();
    apiAnomalies = data;
    isUsingAPI = true;
    renderAnomalyFeed();
  } catch (err) {
    console.warn("Failed to retrieve live anomalies. Falling back to local data.", err);
    isUsingAPI = false;
    renderAnomalyFeed();
  }
}

// Init Page
initFeed();
refreshAnomaliesAPI();

// Start API Poller (5 seconds)
apiInterval = setInterval(refreshAnomaliesAPI, 5000);

// Subscribe to local store events (mock fallback only)
const unsubscribeMock = store.subscribe((type) => {
  if (!isUsingAPI && type === 'anomalies') {
    renderAnomalyFeed();
  }
});

// Clean up
window.addEventListener('beforeunload', () => {
  clearInterval(apiInterval);
  unsubscribeMock();
});
