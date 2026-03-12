/**
 * Trend chart renderer — scrolling time-series display.
 */

import { type SystemState, tankLevel, kpaToPsi, kelvinToCelsius } from '../simulation/models.js';

export interface TrendSeries {
  key: string;
  label: string;
  color: string;
  unit: string;
  min: number;
  max: number;
  extract: (s: SystemState) => number;
}

export const SERIES: TrendSeries[] = [
  { key: 'supplyPressure',    label: 'Supply Press.',  color: '#58a6ff', unit: 'psig',  min: 0, max: 80,   extract: s => kpaToPsi(s.supplyTank.pressureKpaG) },
  { key: 'dischargePressure', label: 'Disch. Press.',  color: '#f0883e', unit: 'psig',  min: 0, max: 80,   extract: s => kpaToPsi(s.pump.dischargePressureKpaG) },
  { key: 'flowRate',          label: 'Flow Rate',      color: '#3fb950', unit: 'L/min', min: 0, max: 100,  extract: s => s.pump.flowRate },
  { key: 'supplyLevel',       label: 'Supply Level',   color: '#39d2c0', unit: '%',     min: 0, max: 100,  extract: s => tankLevel(s.supplyTank) },
  { key: 'receiverLevel',     label: 'Recv. Level',    color: '#d2a8ff', unit: '%',     min: 0, max: 100,  extract: s => tankLevel(s.receiverTank) },
  { key: 'supplyTemp',        label: 'Supply Temp.',   color: '#f85149', unit: '°C',    min: -210, max: -170, extract: s => kelvinToCelsius(s.supplyTank.temperatureK) },
];

const MAX_POINTS = 600; // 10 minutes at 1 sample/sec

export class TrendBuffer {
  private data: Map<string, number[]> = new Map();
  private timeData: number[] = [];

  constructor() {
    for (const s of SERIES) {
      this.data.set(s.key, []);
    }
  }

  push(state: SystemState): void {
    this.timeData.push(state.time);
    if (this.timeData.length > MAX_POINTS) {
      this.timeData.shift();
    }

    for (const s of SERIES) {
      const arr = this.data.get(s.key)!;
      arr.push(s.extract(state));
      if (arr.length > MAX_POINTS) {
        arr.shift();
      }
    }
  }

  draw(canvas: HTMLCanvasElement, enabledKeys: Set<string>): void {
    const ctx = canvas.getContext('2d')!;
    const w = canvas.width;
    const h = canvas.height;
    const pad = { top: 10, right: 10, bottom: 25, left: 50 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    ctx.clearRect(0, 0, w, h);

    // Background
    ctx.fillStyle = '#1c2128';
    ctx.fillRect(0, 0, w, h);

    // Grid lines
    ctx.strokeStyle = '#30363d';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (i / 4) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
    }

    if (this.timeData.length < 2) return;

    const timeSpan = Math.max(60, this.timeData[this.timeData.length - 1] - this.timeData[0]);
    const tStart = this.timeData[this.timeData.length - 1] - timeSpan;

    // Time axis labels
    ctx.font = '9px monospace';
    ctx.fillStyle = '#8b949e';
    ctx.textAlign = 'center';
    for (let i = 0; i <= 5; i++) {
      const t = tStart + (i / 5) * timeSpan;
      const x = pad.left + (i / 5) * plotW;
      const mins = Math.floor(t / 60);
      const secs = Math.floor(t % 60);
      ctx.fillText(`${mins}:${secs.toString().padStart(2, '0')}`, x, h - 5);
    }

    // Draw each enabled series
    const activeSeries = SERIES.filter(s => enabledKeys.has(s.key));

    // Legend
    let legendX = pad.left + 5;
    ctx.font = '10px sans-serif';
    for (const s of activeSeries) {
      ctx.fillStyle = s.color;
      ctx.fillRect(legendX, 3, 8, 8);
      ctx.fillStyle = '#8b949e';
      ctx.textAlign = 'left';
      ctx.fillText(s.label, legendX + 12, 10);
      legendX += ctx.measureText(s.label).width + 24;
    }

    // Plot lines
    for (const series of activeSeries) {
      const data = this.data.get(series.key)!;
      if (data.length < 2) continue;

      ctx.beginPath();
      ctx.strokeStyle = series.color;
      ctx.lineWidth = 1.5;

      let started = false;
      for (let i = 0; i < data.length; i++) {
        const t = this.timeData[i];
        const x = pad.left + ((t - tStart) / timeSpan) * plotW;
        const normalized = (data[i] - series.min) / (series.max - series.min);
        const y = pad.top + plotH - normalized * plotH;

        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();

      // Y-axis scale for first series
      if (series === activeSeries[0]) {
        ctx.font = '9px monospace';
        ctx.fillStyle = series.color;
        ctx.textAlign = 'right';
        for (let i = 0; i <= 4; i++) {
          const val = series.min + (1 - i / 4) * (series.max - series.min);
          const y = pad.top + (i / 4) * plotH + 3;
          ctx.fillText(val.toFixed(0), pad.left - 4, y);
        }
      }
    }
  }
}
