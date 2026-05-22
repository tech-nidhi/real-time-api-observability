import { store } from '../telemetry-store.js';

let isPaused = false;
let serviceFilter = '';
let endpointFilter = '';
let statusCodeClass = '';
let isUsingAPI = false;
let apiLogs = [];

const logsWindow = document.getElementById('logs-window');
const toggleBtn = document.getElementById('btn-stream-toggle');
const toggleIcon = document.getElementById('stream-toggle-icon');
const toggleText = document.getElementById('stream-toggle-text');

const statusClassSelect = document.getElementById('select-status-class');
const serviceSelect = document.getElementById('select-service');
const endpointSelect = document.getElementById('select-endpoint');
const bufferCountLabel = document.getElementById('val-buffer-count');

// Inject syntax highlighting CSS rules dynamically
function injectSyntaxStyles() {
  if (document.getElementById('json-syntax-styles')) return;
  const style = document.createElement('style');
  style.id = 'json-syntax-styles';
  style.textContent = `
    .json-key { color: #58a6ff; font-weight: bold; }
    .json-string { color: #5cff7a; }
    .json-number { color: #fcc23b; }
    .json-boolean { color: #ff7b72; font-weight: bold; }
    .json-null { color: #8b949e; }
  `;
  document.head.appendChild(style);
}

function syntaxHighlight(jsonObj) {
  let json = JSON.stringify(jsonObj, null, 2);
  json = json.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return json.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g, function (match) {
    let cls = 'number';
    if (/^"/.test(match)) {
      if (/:$/.test(match)) {
        cls = 'key';
      } else {
        cls = 'string';
      }
    } else if (/true|false/.test(match)) {
      cls = 'boolean';
    } else if (/null/.test(match)) {
      cls = 'null';
    }
    return '<span class="json-' + cls + '">' + match + '</span>';
  });
}

function initPage() {
  injectSyntaxStyles();

  // Populate services dropdown
  const services = store.getServicesList();
  serviceSelect.innerHTML = '<option value="">All Services</option>' + 
    services.map(s => `<option value="${s}">${s}</option>`).join('');

  // Setup listeners
  serviceSelect.addEventListener('change', (e) => {
    serviceFilter = e.target.value;
    updateEndpointDropdown();
    refreshLogs(true); // Force refresh even if paused on filter change
  });

  endpointSelect.addEventListener('change', (e) => {
    endpointFilter = e.target.value;
    refreshLogs(true);
  });

  statusClassSelect.addEventListener('change', (e) => {
    statusCodeClass = e.target.value;
    refreshLogs(true);
  });

  // Toggle Stream Pause/Resume
  toggleBtn.addEventListener('click', () => {
    isPaused = !isPaused;
    
    if (isPaused) {
      toggleIcon.textContent = '▶';
      toggleText.textContent = 'Resume Feed';
      toggleBtn.classList.remove('btn-primary');
      toggleBtn.classList.add('btn-danger');
      
      // Print local pause feedback in terminal
      const feedPauseMsg = document.createElement('div');
      feedPauseMsg.className = 'log-entry info-log';
      feedPauseMsg.style.color = 'var(--color-warning)';
      feedPauseMsg.style.borderLeftColor = 'var(--color-warning)';
      feedPauseMsg.style.fontWeight = 'bold';
      feedPauseMsg.innerHTML = `[SYSTEM] Log stream PAUSED by operator session. Freezing buffer display...`;
      logsWindow.prepend(feedPauseMsg);
    } else {
      toggleIcon.textContent = '⏸';
      toggleText.textContent = 'Pause Feed';
      toggleBtn.classList.remove('btn-danger');
      toggleBtn.classList.add('btn-primary');
      refreshLogs(true); // Draw immediately
    }
  });

  updateEndpointDropdown();
}

function updateEndpointDropdown() {
  const endpoints = store.getEndpointsForService(serviceFilter);
  endpointSelect.innerHTML = '<option value="">All Endpoints</option>' + 
    endpoints.map(e => `<option value="${e}">${e}</option>`).join('');
}

function refreshLogs(force = false) {
  if (isPaused && !force) return;

  let filteredEvents = [];

  if (isUsingAPI) {
    filteredEvents = apiLogs.filter(event => {
      if (serviceFilter && event.service !== serviceFilter) return false;
      if (endpointFilter && event.endpoint !== endpointFilter) return false;
      if (statusCodeClass) {
        const cls = Math.floor(event.status_code / 100);
        if (statusCodeClass === '2xx' && cls !== 2) return false;
        if (statusCodeClass === '3xx' && cls !== 3) return false;
        if (statusCodeClass === '4xx' && cls !== 4) return false;
        if (statusCodeClass === '5xx' && cls !== 5) return false;
      }
      return true;
    });
  } else {
    const filters = {
      service: serviceFilter,
      endpoint: endpointFilter,
      statusCodeClass: statusCodeClass
    };
    filteredEvents = store.getFilteredEvents(filters);
  }

  bufferCountLabel.textContent = filteredEvents.length;

  if (filteredEvents.length === 0) {
    logsWindow.innerHTML = `
      <div style="color: var(--text-muted); font-family: var(--font-mono); font-size: 0.85rem; text-align: center; padding-top: 3.5rem;">
        No telemetry records matching filter criteria.
      </div>
    `;
    return;
  }

  // Display top 60 records
  const recentSlice = filteredEvents.slice(0, 60);

  logsWindow.innerHTML = recentSlice.map(event => {
    let logTypeClass = 'info-log';
    if (event.status_code >= 500) {
      logTypeClass = 'error-log';
    } else if (event.status_code >= 400) {
      logTypeClass = 'warn-log';
    }

    const prettyJSON = syntaxHighlight(event);
    return `
      <div class="log-entry ${logTypeClass}">
        <pre style="margin: 0; font-family: inherit; font-size: inherit;">${prettyJSON}</pre>
      </div>
    `;
  }).join('');
}

async function refreshLogsAPI() {
  if (isPaused) return;
  try {
    const response = await fetch('http://localhost:8001/metrics/events/stream?limit=100');
    if (!response.ok) throw new Error("Logs stream API failed");
    const data = await response.json();
    apiLogs = data;
    isUsingAPI = true;
    refreshLogs();
  } catch (err) {
    console.warn("Failed to retrieve live logs. Falling back to local data.", err);
    isUsingAPI = false;
    refreshLogs();
  }
}

// Init Page
initPage();
refreshLogsAPI();

// Start API Poller (2 seconds)
const apiInterval = setInterval(refreshLogsAPI, 2000);

// Subscribe to store events (only triggers in mock fallback mode)
const unsubscribeMock = store.subscribe((type) => {
  if (!isUsingAPI && type === 'new_events') {
    refreshLogs();
  }
});

// Clean up
window.addEventListener('beforeunload', () => {
  clearInterval(apiInterval);
  unsubscribeMock();
});
