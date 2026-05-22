import { logoutUser } from './auth.js';
import { store } from './telemetry-store.js';

class AppSidebar extends HTMLElement {
  connectedCallback() {
    const activeRoute = this.getAttribute('active-route') || 'overview';
    
    // Read user information from token
    const token = localStorage.getItem('jwt_token');
    let username = 'Engineer';
    let role = 'OPS';
    if (token) {
      const parts = token.split('.');
      if (parts.length === 3) {
        try {
          const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
          username = payload.name || username;
          role = payload.role ? payload.role.toUpperCase() : role;
        } catch (e) {}
      }
    }

    this.innerHTML = `
      <div class="sidebar-container" style="display: flex; flex-direction: column; height: 100%; background-color: var(--bg-secondary); padding: 1.5rem; justify-content: space-between;">
        <div>
          <!-- Logo Header -->
          <div class="logo-area" style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 2rem; border-bottom: 1px solid var(--border-color); padding-bottom: 1rem;">
            <div style="font-size: 1.5rem; line-height: 1;">⚡</div>
            <div>
              <div style="font-family: var(--font-mono); font-weight: bold; font-size: 1.1rem; letter-spacing: -0.5px; color: var(--text-primary);">OBSERVE.OPS</div>
              <div style="font-size: 0.7rem; text-transform: uppercase; color: var(--text-secondary); letter-spacing: 1px; font-weight: 600;">API Telemetry v1</div>
            </div>
          </div>

          <!-- Streaming Live Indicator -->
          <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 2rem; padding: 0.5rem 0.75rem; background-color: rgba(255, 255, 255, 0.02); border: 1px solid var(--border-color); border-radius: 4px;">
            <span class="pulse-dot"></span>
            <span style="font-family: var(--font-mono); font-size: 0.75rem; color: var(--color-success); font-weight: bold; letter-spacing: 0.5px;">STREAM ACTIVE</span>
          </div>

          <!-- Navigation Links -->
          <nav style="display: flex; flex-direction: column; gap: 0.4rem;">
            <a href="./index.html" class="nav-item ${activeRoute === 'overview' ? 'active' : ''}">
              <span class="nav-icon">📊</span>
              <span>Overview</span>
            </a>
            <a href="./latency.html" class="nav-item ${activeRoute === 'latency' ? 'active' : ''}">
              <span class="nav-icon">⏱️</span>
              <span>Latency Explorer</span>
            </a>
            <a href="./errors.html" class="nav-item ${activeRoute === 'errors' ? 'active' : ''}">
              <span class="nav-icon">⚠️</span>
              <span>Error Analysis</span>
            </a>
            <a href="./endpoints.html" class="nav-item ${activeRoute === 'endpoints' ? 'active' : ''}">
              <span class="nav-icon">🔀</span>
              <span>Endpoint Stats</span>
            </a>
            <a href="./anomalies.html" class="nav-item ${activeRoute === 'anomalies' ? 'active' : ''}">
              <span class="nav-icon">🚨</span>
              <span>Anomaly Feed</span>
            </a>
            <a href="./logs.html" class="nav-item ${activeRoute === 'logs' ? 'active' : ''}">
              <span class="nav-icon">📝</span>
              <span>Event Stream</span>
            </a>
          </nav>
        </div>

        <!-- Profile / Session Controls -->
        <div style="border-top: 1px solid var(--border-color); padding-top: 1.25rem; display: flex; flex-direction: column; gap: 1rem;">
          <div style="display: flex; align-items: center; gap: 0.75rem;">
            <div style="width: 32px; height: 32px; background-color: var(--bg-tertiary); border: 1px solid var(--border-color); border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; font-weight: bold; color: var(--color-info);">
              ${username.charAt(0)}
            </div>
            <div>
              <div style="font-weight: 600; font-size: 0.85rem; color: var(--text-primary);">${username}</div>
              <div style="font-family: var(--font-mono); font-size: 0.7rem; color: var(--text-secondary);">${role}</div>
            </div>
          </div>
          <button id="logout-btn" class="btn btn-danger" style="width: 100%; display: flex; justify-content: center; align-items: center; gap: 0.5rem; font-size: 0.8rem; padding: 0.4rem;">
            <span>🚪</span> Sign Out
          </button>
        </div>
      </div>
    `;

    // Inject Navigation Item Styles
    if (!document.getElementById('sidebar-styles')) {
      const styles = document.createElement('style');
      styles.id = 'sidebar-styles';
      styles.textContent = `
        .nav-item {
          display: flex;
          align-items: center;
          gap: 0.75rem;
          color: var(--text-secondary);
          text-decoration: none;
          padding: 0.6rem 0.8rem;
          border-radius: 4px;
          font-weight: 500;
          transition: all 0.15s ease;
        }
        .nav-item:hover {
          color: var(--text-primary);
          background-color: rgba(255, 255, 255, 0.03);
        }
        .nav-item.active {
          color: var(--text-primary);
          background-color: var(--bg-tertiary);
          border-left: 3px solid var(--color-info);
          padding-left: calc(0.8rem - 3px);
          font-weight: 600;
        }
        .nav-icon {
          font-size: 1.1rem;
        }
      `;
      document.head.appendChild(styles);
    }

    // Attach click handler for Logout
    this.querySelector('#logout-btn').addEventListener('click', (e) => {
      e.preventDefault();
      logoutUser();
    });
  }
}

class StatusBanner extends HTMLElement {
  connectedCallback() {
    this.updateStatus();
    
    // Subscribe to store updates to keep the banner active
    this.unsubscribe = store.subscribe(() => {
      this.updateStatus();
    });
  }

  disconnectedCallback() {
    if (this.unsubscribe) this.unsubscribe();
  }

  updateStatus() {
    const metrics = store.getAggregatedMetrics(60000); // 1 minute window
    
    let text = 'SYSTEM HEALTHY';
    let cls = 'healthy';
    let desc = 'All services responding within baseline limits.';

    if (metrics.status === 'down') {
      text = 'SYSTEM DOWN';
      cls = 'down';
      desc = 'Critical failure rates or latency thresholds exceeded.';
    } else if (metrics.status === 'degraded') {
      text = 'SYSTEM DEGRADED';
      cls = 'degraded';
      desc = 'Sub-optimal performance detected. Latency spikes active.';
    }

    this.innerHTML = `
      <div class="status-indicator ${cls}" style="display: flex; align-items: center; justify-content: space-between; padding: 0.75rem 1.25rem; border-radius: 6px; width: 100%; box-sizing: border-box;">
        <div style="display: flex; align-items: center; gap: 0.75rem;">
          <span class="status-indicator-badge" style="font-weight: 800; font-size: 0.85rem; letter-spacing: 0.5px;">${text}</span>
          <span style="font-size: 0.8rem; font-weight: normal; color: rgba(255, 255, 255, 0.7); opacity: 0.85; font-family: var(--font-sans);">${desc}</span>
        </div>
        <div style="font-family: var(--font-mono); font-size: 0.8rem; opacity: 0.8;">
          ERR RATE: ${metrics.errorRate}% | AVG LATENCY: ${metrics.avgLatency}ms
        </div>
      </div>
    `;
  }
}

// Define custom elements
customElements.define('app-sidebar', AppSidebar);
customElements.define('status-banner', StatusBanner);
export { AppSidebar, StatusBanner };
