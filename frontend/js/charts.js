// Helper functions for Drawing Charts and Sparklines

/**
 * Draws a lightweight sparkline trend on a canvas element
 */
export function drawSparkline(canvas, dataPoints, color) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  
  // Reset resolution to match dimensions
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || canvas.width;
  const height = rect.height || canvas.height;
  
  canvas.width = width * window.devicePixelRatio;
  canvas.height = height * window.devicePixelRatio;
  ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
  
  ctx.clearRect(0, 0, width, height);
  
  if (!dataPoints || dataPoints.length < 2) return;
  
  const max = Math.max(...dataPoints, 1);
  const min = Math.min(...dataPoints, 0);
  const range = max - min || 1;
  
  // Set stroke style
  ctx.beginPath();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  
  const xStep = width / (dataPoints.length - 1);
  
  dataPoints.forEach((val, idx) => {
    const x = idx * xStep;
    // Map value to Y coordinates with 2px margins
    const y = height - 4 - ((val - min) / range) * (height - 8);
    if (idx === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.stroke();
  
  // Fill gradient below line
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  // Extract rgba equivalents or approximate transparent color
  const baseColor = color.includes('rgb') ? color : 'rgba(88, 166, 255, 1)';
  const transparentColor = baseColor.replace(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*\d+(?:\.\d+)?)?\)/, 'rgba($1, $2, $3, 0.1)');
  const endColor = baseColor.replace(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*\d+(?:\.\d+)?)?\)/, 'rgba($1, $2, $3, 0)');
  
  gradient.addColorStop(0, transparentColor);
  gradient.addColorStop(1, endColor);
  ctx.fillStyle = gradient;
  ctx.fill();
}

/**
 * Configure Chart.js global dark theme defaults
 */
export function configureChartJS() {
  if (typeof Chart === 'undefined') return;

  Chart.defaults.color = '#8b949e';
  Chart.defaults.font.family = '"Inter", sans-serif';
  Chart.defaults.font.size = 11;
  
  Chart.defaults.plugins.tooltip.backgroundColor = '#161b22';
  Chart.defaults.plugins.tooltip.titleColor = '#e6edf3';
  Chart.defaults.plugins.tooltip.bodyColor = '#e6edf3';
  Chart.defaults.plugins.tooltip.borderColor = '#30363d';
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.cornerRadius = 4;
  Chart.defaults.plugins.tooltip.titleFont = { weight: 'bold' };
  Chart.defaults.plugins.tooltip.padding = 8;
  
  Chart.defaults.scale.grid.color = '#21262d';
  Chart.defaults.scale.grid.borderColor = '#30363d';
}
