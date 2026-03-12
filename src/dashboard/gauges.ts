/**
 * Radial gauge renderer for the control dashboard.
 * Draws arc-style gauges on canvas elements.
 */

export interface GaugeConfig {
  min: number;
  max: number;
  lowWarn?: number;
  lowCrit?: number;
  highWarn?: number;
  highCrit?: number;
  unit: string;
  decimals?: number;
}

const GAUGE_CONFIGS: Record<string, GaugeConfig> = {
  'gauge-supply-pressure':   { min: 0, max: 80, highWarn: 35, highCrit: 50, unit: 'psig', decimals: 1 },
  'gauge-supply-level':      { min: 0, max: 100, lowWarn: 15, lowCrit: 5, unit: '%', decimals: 1 },
  'gauge-supply-temp':       { min: -210, max: -170, unit: '°C', decimals: 1 },
  'gauge-pump-flow':         { min: 0, max: 100, unit: 'L/min', decimals: 1 },
  'gauge-pump-power':        { min: 0, max: 10, unit: 'kW', decimals: 2 },
  'gauge-discharge-pressure':{ min: 0, max: 80, highWarn: 50, highCrit: 60, unit: 'psig', decimals: 1 },
  'gauge-recv-level':        { min: 0, max: 100, highWarn: 90, highCrit: 95, unit: '%', decimals: 1 },
  'gauge-recv-temp':         { min: -210, max: -170, unit: '°C', decimals: 1 },
};

export function getGaugeConfig(id: string): GaugeConfig {
  return GAUGE_CONFIGS[id] ?? { min: 0, max: 100, unit: '', decimals: 1 };
}

/**
 * Draw a radial gauge on a canvas.
 */
export function drawGauge(
  canvas: HTMLCanvasElement,
  value: number,
  config: GaugeConfig,
): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2 + 10;
  const r = Math.min(cx, cy) - 16;

  ctx.clearRect(0, 0, w, h);

  // Arc angles
  const startAngle = Math.PI * 0.75;
  const endAngle = Math.PI * 2.25;
  const range = config.max - config.min;
  const fraction = Math.max(0, Math.min(1, (value - config.min) / range));
  const valueAngle = startAngle + fraction * (endAngle - startAngle);

  // Background arc
  ctx.beginPath();
  ctx.arc(cx, cy, r, startAngle, endAngle);
  ctx.strokeStyle = '#30363d';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Determine color based on alarm thresholds
  let color = '#58a6ff';
  if (config.highCrit !== undefined && value >= config.highCrit) {
    color = '#f85149';
  } else if (config.highWarn !== undefined && value >= config.highWarn) {
    color = '#d29922';
  } else if (config.lowCrit !== undefined && value <= config.lowCrit) {
    color = '#f85149';
  } else if (config.lowWarn !== undefined && value <= config.lowWarn) {
    color = '#d29922';
  } else {
    color = '#3fb950';
  }

  // Value arc
  if (fraction > 0.001) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, startAngle, valueAngle);
    ctx.strokeStyle = color;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // Warning/critical zone markers
  drawZoneMarker(ctx, cx, cy, r, startAngle, endAngle, config);

  // Needle
  const needleLen = r - 8;
  const nx = cx + Math.cos(valueAngle) * needleLen;
  const ny = cy + Math.sin(valueAngle) * needleLen;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(nx, ny);
  ctx.strokeStyle = '#e6edf3';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.stroke();

  // Center dot
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#e6edf3';
  ctx.fill();

  // Min/max labels
  ctx.font = '9px sans-serif';
  ctx.fillStyle = '#8b949e';
  ctx.textAlign = 'center';
  const minX = cx + Math.cos(startAngle) * (r + 14);
  const minY = cy + Math.sin(startAngle) * (r + 14);
  ctx.fillText(config.min.toString(), minX, minY);
  const maxX = cx + Math.cos(endAngle) * (r + 14);
  const maxY = cy + Math.sin(endAngle) * (r + 14);
  ctx.fillText(config.max.toString(), maxX, maxY);
}

function drawZoneMarker(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, r: number,
  startAngle: number, endAngle: number,
  config: GaugeConfig,
): void {
  const range = config.max - config.min;
  const arcSpan = endAngle - startAngle;

  const drawArc = (from: number, to: number, color: string) => {
    const a1 = startAngle + ((from - config.min) / range) * arcSpan;
    const a2 = startAngle + ((to - config.min) / range) * arcSpan;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 6, a1, a2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  if (config.highCrit !== undefined) {
    drawArc(config.highCrit, config.max, '#f85149');
  }
  if (config.highWarn !== undefined) {
    const upper = config.highCrit ?? config.max;
    drawArc(config.highWarn, upper, '#d29922');
  }
  if (config.lowCrit !== undefined) {
    drawArc(config.min, config.lowCrit, '#f85149');
  }
  if (config.lowWarn !== undefined) {
    const lower = config.lowCrit ?? config.min;
    drawArc(lower, config.lowWarn, '#d29922');
  }
}

/**
 * Update a gauge card's display value and CSS alarm class.
 */
export function updateGaugeDisplay(
  cardId: string,
  value: number,
  config: GaugeConfig,
): void {
  const card = document.getElementById(cardId);
  if (!card) return;

  const canvas = card.querySelector('.gauge-canvas') as HTMLCanvasElement | null;
  if (canvas) drawGauge(canvas, value, config);

  const valEl = card.querySelector('.gauge-value');
  if (valEl) {
    valEl.textContent = value.toFixed(config.decimals ?? 1);
    valEl.classList.remove('alarm-high', 'alarm-low');
    if ((config.highCrit !== undefined && value >= config.highCrit) ||
        (config.highWarn !== undefined && value >= config.highWarn)) {
      valEl.classList.add('alarm-high');
    } else if ((config.lowCrit !== undefined && value <= config.lowCrit) ||
               (config.lowWarn !== undefined && value <= config.lowWarn)) {
      valEl.classList.add('alarm-low');
    }
  }
}
