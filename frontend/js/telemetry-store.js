// Real-Time Telemetry Store and Simulator

const STORAGE_KEY_EVENTS = 'telemetry_events';
const STORAGE_KEY_ANOMALIES = 'telemetry_anomalies';
const STORAGE_KEY_LAST_PING = 'telemetry_last_ping';
const STORAGE_KEY_SIMULATOR_STATE = 'telemetry_sim_state';

const MAX_EVENTS_LIMIT = 600;
const MAX_ANOMALIES_LIMIT = 50;

const SERVICES = {
  'user-service': [
    { path: '/api/v1/users', method: 'GET', baseLatency: 80, latencyVar: 30 },
    { path: '/api/v1/users', method: 'POST', baseLatency: 120, latencyVar: 40 },
    { path: '/api/v1/users/:id', method: 'GET', baseLatency: 40, latencyVar: 20 },
    { path: '/api/v1/users/:id', method: 'PUT', baseLatency: 100, latencyVar: 30 },
    { path: '/api/v1/users/:id', method: 'DELETE', baseLatency: 90, latencyVar: 40 }
  ],
  'auth-service': [
    { path: '/api/v1/auth/login', method: 'POST', baseLatency: 60, latencyVar: 20 },
    { path: '/api/v1/auth/verify', method: 'GET', baseLatency: 8, latencyVar: 4 }
  ],
  'payment-service': [
    { path: '/api/v1/payments/charge', method: 'POST', baseLatency: 350, latencyVar: 100 },
    { path: '/api/v1/payments/refund', method: 'POST', baseLatency: 400, latencyVar: 150 }
  ],
  'inventory-service': [
    { path: '/api/v1/products', method: 'GET', baseLatency: 70, latencyVar: 25 },
    { path: '/api/v1/products/:id', method: 'GET', baseLatency: 35, latencyVar: 15 }
  ]
};

const INSTANCES = {
  'user-service': ['user-api-1', 'user-api-2'],
  'auth-service': ['auth-api-1'],
  'payment-service': ['pay-api-1', 'pay-api-2'],
  'inventory-service': ['inv-api-1']
};

class TelemetryStore {
  constructor() {
    this.events = [];
    this.anomalies = [];
    this.subscribers = new Set();
    this.isLeader = false;
    this.pingInterval = null;
    this.simInterval = null;
    this.simState = {
      anomalyActive: false,
      anomalyType: null,
      anomalyService: null,
      anomalyEndTime: 0
    };

    this.loadFromStorage();
    this.initLeaderElection();
    
    // Listen for storage events from other tabs
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY_EVENTS) {
        this.loadFromStorage();
        this.notifySubscribers('new_events');
      } else if (e.key === STORAGE_KEY_ANOMALIES) {
        this.loadFromStorage();
        this.notifySubscribers('anomalies');
      }
    });
  }

  loadFromStorage() {
    try {
      const rawEvents = localStorage.getItem(STORAGE_KEY_EVENTS);
      this.events = rawEvents ? JSON.parse(rawEvents) : [];
      
      const rawAnomalies = localStorage.getItem(STORAGE_KEY_ANOMALIES);
      this.anomalies = rawAnomalies ? JSON.parse(rawAnomalies) : [];

      const rawState = localStorage.getItem(STORAGE_KEY_SIMULATOR_STATE);
      this.simState = rawState ? JSON.parse(rawState) : {
        anomalyActive: false,
        anomalyType: null,
        anomalyService: null,
        anomalyEndTime: 0
      };
    } catch (e) {
      console.error("Failed to read telemetry storage:", e);
    }
  }

  saveToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY_EVENTS, JSON.stringify(this.events));
      localStorage.setItem(STORAGE_KEY_ANOMALIES, JSON.stringify(this.anomalies));
      localStorage.setItem(STORAGE_KEY_SIMULATOR_STATE, JSON.stringify(this.simState));
    } catch (e) {
      console.error("Failed to write telemetry storage:", e);
    }
  }

  initLeaderElection() {
    // Check leader status every second
    this.checkLeader();
    this.pingInterval = setInterval(() => this.checkLeader(), 1000);
    
    // Release leadership on tab close
    window.addEventListener('beforeunload', () => {
      if (this.isLeader) {
        localStorage.removeItem(STORAGE_KEY_LAST_PING);
      }
    });
  }

  checkLeader() {
    const now = Date.now();
    const lastPing = parseInt(localStorage.getItem(STORAGE_KEY_LAST_PING) || '0', 10);
    
    // If last ping is older than 2.5 seconds, we attempt to claim leadership
    if (now - lastPing > 2500 || this.isLeader) {
      this.claimLeadership();
    }
  }

  claimLeadership() {
    localStorage.setItem(STORAGE_KEY_LAST_PING, Date.now().toString());
    
    if (!this.isLeader) {
      this.isLeader = true;
      console.log("%cTelemetryStore: Claimed simulation leadership", "color: #58a6ff; font-weight: bold;");
      this.startSimulator();
    }
  }

  startSimulator() {
    if (this.simInterval) clearInterval(this.simInterval);
    
    this.simInterval = setInterval(() => {
      // Refresh leadership ping
      localStorage.setItem(STORAGE_KEY_LAST_PING, Date.now().toString());
      
      this.generateSimulatedTick();
    }, 1500);
  }

  generateSimulatedTick() {
    this.loadFromStorage();
    const now = Date.now();
    
    // Anomaly State Management
    if (this.simState.anomalyActive && now > this.simState.anomalyEndTime) {
      // Resolve active anomaly
      const resolvedType = this.simState.anomalyType;
      const resolvedService = this.simState.anomalyService;
      
      this.simState.anomalyActive = false;
      this.simState.anomalyType = null;
      this.simState.anomalyService = null;
      
      // Update anomalies log
      const activeAnom = this.anomalies.find(a => a.service === resolvedService && !a.resolved);
      if (activeAnom) {
        activeAnom.resolved = true;
        activeAnom.resolvedTime = new Date(now).toISOString();
      }
      
      console.log(`%cSimulation Anomaly Resolved: ${resolvedType} on ${resolvedService}`, "color: #3fb950;");
    }

    // Trigger random anomalies (1.5% chance per tick if none is active)
    if (!this.simState.anomalyActive && Math.random() < 0.015) {
      const types = ['Latency Spike', 'Error Burst', 'Traffic Surge'];
      const anomalyType = types[Math.floor(Math.random() * types.length)];
      const serviceKeys = Object.keys(SERVICES);
      const anomalyService = serviceKeys[Math.floor(Math.random() * serviceKeys.length)];
      
      this.simState.anomalyActive = true;
      this.simState.anomalyType = anomalyType;
      this.simState.anomalyService = anomalyService;
      this.simState.anomalyEndTime = now + (15 + Math.random() * 20) * 1000; // 15-35 seconds duration

      // Log anomaly
      const newAnomaly = {
        id: 'anom_' + Math.floor(Math.random() * 1000000),
        timestamp: new Date(now).toISOString(),
        service: anomalyService,
        type: anomalyType,
        severity: anomalyType === 'Error Burst' ? 'critical' : 'warning',
        resolved: false,
        description: this.getAnomalyDescription(anomalyType, anomalyService)
      };
      
      this.anomalies.unshift(newAnomaly);
      if (this.anomalies.length > MAX_ANOMALIES_LIMIT) {
        this.anomalies.pop();
      }
      
      console.log(`%cSimulation Anomaly Triggered: ${anomalyType} on ${anomalyService}`, "color: #f85149; font-weight: bold;");
    }

    // Generate random requests
    let requestCount = Math.floor(Math.random() * 5) + 2; // Normal: 2-6 requests
    if (this.simState.anomalyActive && this.simState.anomalyType === 'Traffic Surge') {
      // 3x to 4x traffic surge on the affected service
      requestCount = Math.floor(Math.random() * 12) + 8;
    }

    const newEvents = [];
    for (let i = 0; i < requestCount; i++) {
      // Pick random service and endpoint
      const serviceNames = Object.keys(SERVICES);
      const service = (this.simState.anomalyActive && this.simState.anomalyType === 'TrafficSurge' && Math.random() < 0.7) 
        ? this.simState.anomalyService 
        : serviceNames[Math.floor(Math.random() * serviceNames.length)];
        
      const endpoints = SERVICES[service];
      const endpointDef = endpoints[Math.floor(Math.random() * endpoints.length)];
      
      // Calculate Latency
      let latency = endpointDef.baseLatency + Math.floor((Math.random() - 0.5) * endpointDef.latencyVar);
      latency = Math.max(2, latency); // Avoid negative
      
      if (this.simState.anomalyActive && this.simState.anomalyType === 'Latency Spike' && service === this.simState.anomalyService) {
        // Latency Spike increases service latency by 8x-12x
        latency = Math.floor(latency * (8 + Math.random() * 4));
      }

      // Calculate Error status
      let isError = Math.random() < 0.015; // 1.5% base error rate
      if (this.simState.anomalyActive && this.simState.anomalyType === 'Error Burst' && service === this.simState.anomalyService) {
        isError = Math.random() < 0.45; // 45% error rate on degraded service
      }

      let statusCode = 200;
      if (isError) {
        const errorCodes = [500, 503, 400, 401, 404];
        const weights = [0.4, 0.3, 0.15, 0.1, 0.05]; // More 5xx during simulation
        statusCode = this.weightedRandom(errorCodes, weights);
      } else {
        statusCode = Math.random() < 0.98 ? 200 : (endpointDef.method === 'POST' ? 201 : 204);
      }

      const instanceList = INSTANCES[service];
      const instanceId = instanceList[Math.floor(Math.random() * instanceList.length)];

      const event = {
        timestamp: new Date(now - Math.random() * 200).toISOString(), // slight variance to spread timings
        endpoint: endpointDef.path,
        method: endpointDef.method,
        status_code: statusCode,
        latency_ms: latency,
        service: service,
        instance_id: instanceId,
        error: isError
      };
      
      newEvents.push(event);
    }

    // Insert events, keep sorted by timestamp (newest first)
    this.events.unshift(...newEvents);
    this.events.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    
    // Trim size
    if (this.events.length > MAX_EVENTS_LIMIT) {
      this.events = this.events.slice(0, MAX_EVENTS_LIMIT);
    }

    this.saveToStorage();
    this.notifySubscribers('new_events');
  }

  getAnomalyDescription(type, service) {
    if (type === 'Latency Spike') {
      return `Database connection pool exhaustion detected on '${service}'. Downstream requests exhibiting heavy latencies.`;
    } else if (type === 'Error Burst') {
      return `Critical failure rate spiked on service '${service}'. Circuit breaker opened. Throwing 503 errors.`;
    } else {
      return `Traffic volume surge on '${service}' instance cluster. Load balancer scaling instances.`;
    }
  }

  weightedRandom(items, weights) {
    let sum = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * sum;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }

  // Subscriptions management
  subscribe(callback) {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  notifySubscribers(eventType) {
    for (const callback of this.subscribers) {
      try {
        callback(eventType);
      } catch (e) {
        console.error("Error running subscriber callback:", e);
      }
    }
  }

  // Getters & Aggregations
  getRecentEvents(limit = 100) {
    this.loadFromStorage();
    return this.events.slice(0, limit);
  }

  getAnomalies() {
    this.loadFromStorage();
    return this.anomalies;
  }

  getFilteredEvents(filters = {}) {
    this.loadFromStorage();
    return this.events.filter(event => {
      if (filters.service && event.service !== filters.service) return false;
      if (filters.endpoint && event.endpoint !== filters.endpoint) return false;
      if (filters.statusCodeClass) {
        const cls = Math.floor(event.status_code / 100);
        if (filters.statusCodeClass === '2xx' && cls !== 2) return false;
        if (filters.statusCodeClass === '3xx' && cls !== 3) return false;
        if (filters.statusCodeClass === '4xx' && cls !== 4) return false;
        if (filters.statusCodeClass === '5xx' && cls !== 5) return false;
      }
      if (filters.errorOnly && !event.error) return false;
      return true;
    });
  }

  getAggregatedMetrics(windowMs = 60000) {
    this.loadFromStorage();
    const cutoff = Date.now() - windowMs;
    const windowEvents = this.events.filter(e => new Date(e.timestamp).getTime() > cutoff);
    
    if (windowEvents.length === 0) {
      return {
        totalRequests: 0,
        avgLatency: 0,
        errorRate: 0,
        requestsPerSec: 0,
        status: 'healthy'
      };
    }

    const totalRequests = windowEvents.length;
    const errors = windowEvents.filter(e => e.error).length;
    const errorRate = (errors / totalRequests) * 100;
    
    const sumLatency = windowEvents.reduce((sum, e) => sum + e.latency_ms, 0);
    const avgLatency = sumLatency / totalRequests;
    
    const durationSec = windowMs / 1000;
    const requestsPerSec = totalRequests / durationSec;

    // Determine health status
    let status = 'healthy';
    if (errorRate > 10 || avgLatency > 800) {
      status = 'down';
    } else if (errorRate > 2.5 || avgLatency > 300 || this.simState.anomalyActive) {
      status = 'degraded';
    }

    return {
      totalRequests,
      avgLatency: Math.round(avgLatency),
      errorRate: parseFloat(errorRate.toFixed(2)),
      requestsPerSec: parseFloat(requestsPerSec.toFixed(1)),
      status
    };
  }

  getSparklineData(windowMs = 60000, intervals = 10) {
    this.loadFromStorage();
    const now = Date.now();
    const cutoff = now - windowMs;
    const intervalSize = windowMs / intervals;
    
    const points = [];
    for (let i = 0; i < intervals; i++) {
      const start = cutoff + i * intervalSize;
      const end = start + intervalSize;
      const bucketEvents = this.events.filter(e => {
        const t = new Date(e.timestamp).getTime();
        return t >= start && t < end;
      });

      if (bucketEvents.length === 0) {
        points.push({ reqs: 0, latency: 0, errors: 0 });
      } else {
        const latencySum = bucketEvents.reduce((acc, e) => acc + e.latency_ms, 0);
        const errs = bucketEvents.filter(e => e.error).length;
        points.push({
          reqs: bucketEvents.length,
          latency: Math.round(latencySum / bucketEvents.length),
          errors: parseFloat(((errs / bucketEvents.length) * 100).toFixed(1))
        });
      }
    }
    return points;
  }

  getLatencyPercentiles(eventsList) {
    if (eventsList.length === 0) return { avg: 0, p95: 0, p99: 0 };
    const latencies = eventsList.map(e => e.latency_ms).sort((a, b) => a - b);
    
    const sum = latencies.reduce((acc, l) => acc + l, 0);
    const avg = Math.round(sum / latencies.length);
    
    const p95Idx = Math.max(0, Math.floor(latencies.length * 0.95) - 1);
    const p99Idx = Math.max(0, Math.floor(latencies.length * 0.99) - 1);
    
    return {
      avg,
      p95: latencies[p95Idx],
      p99: latencies[p99Idx]
    };
  }

  getLatencyTimeCharts(windowMs = 5 * 60 * 1000, bucketSizeMs = 15000, service = null, endpoint = null) {
    this.loadFromStorage();
    const now = Date.now();
    const cutoff = now - windowMs;
    
    // Filter events
    const filtered = this.events.filter(e => {
      const t = new Date(e.timestamp).getTime();
      if (t < cutoff) return false;
      if (service && e.service !== service) return false;
      if (endpoint && e.endpoint !== endpoint) return false;
      return true;
    });

    const bucketsCount = Math.floor(windowMs / bucketSizeMs);
    const labels = [];
    const avgData = [];
    const p95Data = [];
    const p99Data = [];

    for (let i = 0; i < bucketsCount; i++) {
      const bucketStart = cutoff + i * bucketSizeMs;
      const bucketEnd = bucketStart + bucketSizeMs;
      
      const bucketEvents = filtered.filter(e => {
        const t = new Date(e.timestamp).getTime();
        return t >= bucketStart && t < bucketEnd;
      });

      const timeLabel = new Date(bucketStart).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      labels.push(timeLabel);

      if (bucketEvents.length === 0) {
        // Pull forward previous values or output 0
        avgData.push(avgData.length > 0 ? avgData[avgData.length - 1] : 0);
        p95Data.push(p95Data.length > 0 ? p95Data[p95Data.length - 1] : 0);
        p99Data.push(p99Data.length > 0 ? p99Data[p99Data.length - 1] : 0);
      } else {
        const metrics = this.getLatencyPercentiles(bucketEvents);
        avgData.push(metrics.avg);
        p95Data.push(metrics.p95);
        p99Data.push(metrics.p99);
      }
    }

    return { labels, avgData, p95Data, p99Data };
  }

  getErrorRateTimeCharts(windowMs = 5 * 60 * 1000, bucketSizeMs = 15000) {
    this.loadFromStorage();
    const now = Date.now();
    const cutoff = now - windowMs;
    const bucketsCount = Math.floor(windowMs / bucketSizeMs);
    
    const labels = [];
    const data = [];

    for (let i = 0; i < bucketsCount; i++) {
      const bucketStart = cutoff + i * bucketSizeMs;
      const bucketEnd = bucketStart + bucketSizeMs;
      
      const bucketEvents = this.events.filter(e => {
        const t = new Date(e.timestamp).getTime();
        return t >= bucketStart && t < bucketEnd;
      });

      const timeLabel = new Date(bucketStart).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      labels.push(timeLabel);

      if (bucketEvents.length === 0) {
        data.push(0);
      } else {
        const errs = bucketEvents.filter(e => e.error).length;
        const rate = (errs / bucketEvents.length) * 100;
        data.push(parseFloat(rate.toFixed(1)));
      }
    }

    return { labels, data };
  }

  getServicesList() {
    return Object.keys(SERVICES);
  }

  getEndpointsForService(service) {
    if (!service) {
      // Return all endpoints
      const list = [];
      Object.values(SERVICES).forEach(endpoints => {
        endpoints.forEach(ep => {
          if (!list.includes(ep.path)) list.push(ep.path);
        });
      });
      return list;
    }
    return SERVICES[service] ? SERVICES[service].map(ep => ep.path) : [];
  }

  injectAnomaly() {
    this.loadFromStorage();
    const now = Date.now();
    const types = ['Latency Spike', 'Error Burst', 'Traffic Surge'];
    const anomalyType = types[Math.floor(Math.random() * types.length)];
    
    // Choose a service
    const serviceKeys = Object.keys(SERVICES);
    const anomalyService = serviceKeys[Math.floor(Math.random() * serviceKeys.length)];

    // Force active state
    this.simState.anomalyActive = true;
    this.simState.anomalyType = anomalyType;
    this.simState.anomalyService = anomalyService;
    this.simState.anomalyEndTime = now + 25000; // 25s duration

    // Log anomaly event
    const newAnomaly = {
      id: 'anom_' + Math.floor(Math.random() * 1000000),
      timestamp: new Date(now).toISOString(),
      service: anomalyService,
      type: anomalyType,
      severity: anomalyType === 'Error Burst' ? 'critical' : 'warning',
      resolved: false,
      description: this.getAnomalyDescription(anomalyType, anomalyService)
    };

    this.anomalies.unshift(newAnomaly);
    if (this.anomalies.length > MAX_ANOMALIES_LIMIT) {
      this.anomalies.pop();
    }

    this.saveToStorage();
    this.notifySubscribers('anomalies');
    
    console.log(`%cSimulation Anomaly INJECTED: ${anomalyType} on ${anomalyService}`, "color: #f85149; font-weight: bold; border: 1px solid #f85149; padding: 2px;");
  }
}

// Export singleton instance
export const store = new TelemetryStore();
