import { store } from '../telemetry-store.js';

let sortKey = 'requests';
let sortDirection = 'desc';
let searchTerm = '';
let selectedService = '';
let isUsingAPI = false;
let apiEndpoints = [];

const searchInput = document.getElementById('input-search');
const serviceSelect = document.getElementById('select-service');
const endpointCountLabel = document.getElementById('val-endpoint-count');
const tbody = document.getElementById('endpoints-grid-body');

function initFilters() {
  const services = store.getServicesList();
  serviceSelect.innerHTML = '<option value="">All Services</option>' + 
    services.map(s => `<option value="${s}">${s}</option>`).join('');

  // Event Listeners
  searchInput.addEventListener('input', (e) => {
    searchTerm = e.target.value.toLowerCase().trim();
    renderEndpointsTable();
  });

  serviceSelect.addEventListener('change', (e) => {
    selectedService = e.target.value;
    renderEndpointsTable();
  });

  // Setup Sorting Header listeners
  document.querySelectorAll('th.sortable').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort-key');
      
      if (sortKey === key) {
        sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
      } else {
        sortKey = key;
        sortDirection = 'desc'; // default to desc on new key
      }

      // Update header indicators
      document.querySelectorAll('th.sortable').forEach(header => {
        header.classList.remove('sort-asc', 'sort-desc');
      });
      th.classList.add(sortDirection === 'asc' ? 'sort-asc' : 'sort-desc');

      renderEndpointsTable();
    });
  });
}

function renderEndpointsTable() {
  let dataList = [];

  if (isUsingAPI) {
    dataList = apiEndpoints.map(item => ({
      ...item,
      // Map API property names to match client-side names if needed
      // API returns avgLatency and errorRate and lastSeen as ISO strings
      avgLatency: item.avgLatency,
      errorRate: item.errorRate,
      lastSeen: new Date(item.lastSeen)
    }));
  } else {
    const allEvents = store.getFilteredEvents();
    
    // 1. Group events by endpoint + method
    const groupings = {};
    allEvents.forEach(e => {
      const key = `${e.method}::${e.endpoint}`;
      if (!groupings[key]) {
        groupings[key] = {
          endpoint: e.endpoint,
          method: e.method,
          service: e.service,
          requests: 0,
          latencySum: 0,
          errors: 0,
          lastSeen: new Date(0)
        };
      }
      const group = groupings[key];
      group.requests++;
      group.latencySum += e.latency_ms;
      if (e.error) {
        group.errors++;
      }
      const t = new Date(e.timestamp);
      if (t > group.lastSeen) {
        group.lastSeen = t;
      }
    });

    // 2. Map groups to stats objects
    dataList = Object.values(groupings).map(g => {
      return {
        endpoint: g.endpoint,
        method: g.method,
        service: g.service,
        requests: g.requests,
        avgLatency: Math.round(g.latencySum / g.requests),
        errorRate: parseFloat(((g.errors / g.requests) * 100).toFixed(1)),
        lastSeen: g.lastSeen
      };
    });
  }

  // 3. Filter dataList
  if (selectedService) {
    dataList = dataList.filter(item => item.service === selectedService);
  }
  if (searchTerm) {
    dataList = dataList.filter(item => item.endpoint.toLowerCase().includes(searchTerm));
  }

  // 4. Update unique endpoint count
  endpointCountLabel.textContent = dataList.length;

  // 5. Sort dataList
  dataList.sort((a, b) => {
    let valA = a[sortKey];
    let valB = b[sortKey];

    // Handle string comparisons
    if (typeof valA === 'string') {
      valA = valA.toLowerCase();
      valB = valB.toLowerCase();
      if (valA < valB) return sortDirection === 'asc' ? -1 : 1;
      if (valA > valB) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    }

    // Handle date comparisons
    if (valA instanceof Date) {
      return sortDirection === 'asc' ? valA - valB : valB - valA;
    }

    // Default numeric comparisons
    return sortDirection === 'asc' ? valA - valB : valB - valA;
  });

  // 6. Output rows to table body
  if (dataList.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; color: var(--text-muted); font-family: var(--font-mono); padding: 2rem;">
          No matching endpoints found in active stream database.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = dataList.map(item => {
    const formattedTime = item.lastSeen.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const errStyle = item.errorRate > 0 ? 'color: var(--color-danger); font-weight: 500;' : 'color: var(--text-secondary);';
    
    return `
      <tr>
        <td style="font-family: var(--font-mono); font-weight: bold; color: var(--text-primary);">${item.endpoint}</td>
        <td><span class="badge ${item.method.toLowerCase()}">${item.method}</span></td>
        <td style="font-family: var(--font-mono); font-size: 0.8rem; color: var(--text-secondary);">${item.service}</td>
        <td style="font-family: var(--font-mono); font-weight: bold;">${item.requests}</td>
        <td style="font-family: var(--font-mono); color: var(--color-info);">${item.avgLatency}ms</td>
        <td style="font-family: var(--font-mono); ${errStyle}">${item.errorRate}%</td>
        <td style="font-family: var(--font-mono); font-size: 0.8rem; color: var(--text-muted);">${formattedTime}</td>
      </tr>
    `;
  }).join('');
}

async function refreshEndpointsAPI() {
  try {
    const response = await fetch('http://localhost:8001/metrics/top-endpoints?limit=50');
    if (!response.ok) throw new Error("Top endpoints API failed");
    const data = await response.json();
    apiEndpoints = data;
    isUsingAPI = true;
    renderEndpointsTable();
  } catch (err) {
    console.warn("Failed to retrieve live endpoints. Falling back to local data.", err);
    isUsingAPI = false;
    renderEndpointsTable();
  }
}

// Init Page
initFilters();
refreshEndpointsAPI();

// Start API Poller (15 seconds)
const apiInterval = setInterval(refreshEndpointsAPI, 15000);

// Subscribe to store events (only triggers in mock fallback mode)
const unsubscribeMock = store.subscribe((type) => {
  if (!isUsingAPI && type === 'new_events') {
    renderEndpointsTable();
  }
});

// Clean up
window.addEventListener('beforeunload', () => {
  clearInterval(apiInterval);
  unsubscribeMock();
});
