/**
 * LN2 Pumping System — Control Dashboard
 *
 * Main entry point. Wires simulation physics to dashboard UI.
 */

import { createInitialState, type SystemState, tankLevel, kpaToPsi, kelvinToCelsius } from './simulation/models.js';
import { stepPhysics } from './simulation/physics.js';
import { getGaugeConfig, updateGaugeDisplay } from './dashboard/gauges.js';
import { drawSchematic } from './dashboard/schematic.js';
import { TrendBuffer } from './dashboard/trends.js';
import { renderAlarms, formatAlarmTime } from './dashboard/alarms.js';

// ─── State ───

let state: SystemState = createInitialState();
let simRate = 1;   // Time scale multiplier
let paused = false;
const trendBuffer = new TrendBuffer();
let enabledTrends = new Set(['supplyPressure', 'dischargePressure', 'flowRate']);
let trendSampleAccum = 0;
const TREND_SAMPLE_INTERVAL = 1; // seconds

// ─── DOM References ───

const $clock = document.getElementById('sim-clock')!;
const $rate = document.getElementById('sim-rate')!;
const $btnPause = document.getElementById('btn-pause')!;
const $btnSpeedDown = document.getElementById('btn-speed-down')!;
const $btnSpeedUp = document.getElementById('btn-speed-up')!;
const $btnEmergency = document.getElementById('btn-emergency')!;
const $btnPumpStart = document.getElementById('btn-pump-start')!;
const $btnPumpStop = document.getElementById('btn-pump-stop')!;
const $pumpSpeed = document.getElementById('pump-speed') as HTMLInputElement;
const $pumpSpeedVal = document.getElementById('pump-speed-val')!;
const $pumpStatus = document.getElementById('pump-status')!;
const $valveSupply = document.getElementById('valve-supply') as HTMLInputElement;
const $valveSupplyVal = document.getElementById('valve-supply-val')!;
const $valveDischarge = document.getElementById('valve-discharge') as HTMLInputElement;
const $valveDischargeVal = document.getElementById('valve-discharge-val')!;
const $valveVent = document.getElementById('valve-vent') as HTMLInputElement;
const $valveVentVal = document.getElementById('valve-vent-val')!;
const $schematicCanvas = document.getElementById('schematic-canvas') as HTMLCanvasElement;
const $trendCanvas = document.getElementById('trend-canvas') as HTMLCanvasElement;
const $alarmList = document.getElementById('alarm-list')!;
const $btnAckAll = document.getElementById('btn-ack-all')!;

// ─── Gauge value extractors ───

interface GaugeBinding {
  id: string;
  extract: (s: SystemState) => number;
}

const GAUGE_BINDINGS: GaugeBinding[] = [
  { id: 'gauge-supply-pressure',    extract: s => kpaToPsi(s.supplyTank.pressureKpaG) },
  { id: 'gauge-supply-level',       extract: s => tankLevel(s.supplyTank) },
  { id: 'gauge-supply-temp',        extract: s => kelvinToCelsius(s.supplyTank.temperatureK) },
  { id: 'gauge-pump-flow',          extract: s => s.pump.flowRate },
  { id: 'gauge-pump-power',         extract: s => s.pump.powerKW },
  { id: 'gauge-discharge-pressure', extract: s => kpaToPsi(s.pump.dischargePressureKpaG) },
  { id: 'gauge-recv-level',         extract: s => tankLevel(s.receiverTank) },
  { id: 'gauge-recv-temp',          extract: s => kelvinToCelsius(s.receiverTank.temperatureK) },
];

// ─── Event Handlers ───

$btnPause.addEventListener('click', () => {
  paused = !paused;
  $btnPause.textContent = paused ? 'Resume' : 'Pause';
});

$btnSpeedDown.addEventListener('click', () => {
  const rates = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20];
  const idx = rates.indexOf(simRate);
  if (idx > 0) simRate = rates[idx - 1];
  $rate.textContent = simRate + 'x';
});

$btnSpeedUp.addEventListener('click', () => {
  const rates = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20];
  const idx = rates.indexOf(simRate);
  if (idx < rates.length - 1) simRate = rates[idx + 1];
  $rate.textContent = simRate + 'x';
});

$btnEmergency.addEventListener('click', () => {
  state.eStop = !state.eStop;
  $btnEmergency.classList.toggle('active', state.eStop);
  if (!state.eStop) {
    // Reset fault after E-Stop cleared
    if (state.pump.mode === 'fault') {
      state.pump.mode = 'off';
    }
  }
});

$btnPumpStart.addEventListener('click', () => {
  if (state.eStop) return;
  if (state.pump.mode === 'off' || state.pump.mode === 'fault') {
    state.pump.mode = 'starting';
    state.pump.startupTimer = 3;
    // Reset fault
    state.pump.cavitating = false;
  }
});

$btnPumpStop.addEventListener('click', () => {
  if (state.pump.mode === 'running' || state.pump.mode === 'starting') {
    state.pump.mode = 'stopping';
  }
});

$pumpSpeed.addEventListener('input', () => {
  state.pump.speedSetpoint = Number($pumpSpeed.value);
  $pumpSpeedVal.textContent = $pumpSpeed.value + '%';
});

$valveSupply.addEventListener('input', () => {
  if (state.eStop) return;
  state.valveSupply.positionSetpoint = Number($valveSupply.value);
  $valveSupplyVal.textContent = $valveSupply.value + '%';
});

$valveDischarge.addEventListener('input', () => {
  if (state.eStop) return;
  state.valveDischarge.positionSetpoint = Number($valveDischarge.value);
  $valveDischargeVal.textContent = $valveDischarge.value + '%';
});

$valveVent.addEventListener('input', () => {
  if (state.eStop) return;
  state.valveVent.positionSetpoint = Number($valveVent.value);
  $valveVentVal.textContent = $valveVent.value + '%';
});

$btnAckAll.addEventListener('click', () => {
  for (const alarm of state.alarms) {
    alarm.acknowledged = true;
  }
});

// Trend checkboxes
document.querySelectorAll('#trend-selector input[type="checkbox"]').forEach(cb => {
  const input = cb as HTMLInputElement;
  input.addEventListener('change', () => {
    if (input.checked) {
      enabledTrends.add(input.value);
    } else {
      enabledTrends.delete(input.value);
    }
  });
});

// ─── Resize handling ───

function resizeCanvases(): void {
  const schematicPanel = $schematicCanvas.parentElement!;
  $schematicCanvas.width = schematicPanel.clientWidth - 32;

  const trendPanel = $trendCanvas.parentElement!;
  $trendCanvas.width = trendPanel.clientWidth - 32;
}

window.addEventListener('resize', resizeCanvases);

// ─── Simulation & Render Loop ───

const FIXED_DT = 1 / 60; // 60 Hz simulation
let lastFrameTime = performance.now();

function frame(now: number): void {
  const wallDt = (now - lastFrameTime) / 1000;
  lastFrameTime = now;

  if (!paused) {
    const simDt = Math.min(wallDt, 0.1) * simRate; // cap to prevent spiral
    const steps = Math.ceil(simDt / FIXED_DT);
    const stepDt = simDt / steps;

    for (let i = 0; i < steps; i++) {
      stepPhysics(state, stepDt);
    }

    // Sample trends
    trendSampleAccum += simDt;
    if (trendSampleAccum >= TREND_SAMPLE_INTERVAL) {
      trendBuffer.push(state);
      trendSampleAccum -= TREND_SAMPLE_INTERVAL;
    }
  }

  // ── Update UI ──

  // Clock
  $clock.textContent = formatAlarmTime(state.time);

  // Pump status
  const modeLabels: Record<string, string> = {
    off: 'OFF', starting: 'STARTING', running: 'RUNNING',
    stopping: 'STOPPING', fault: 'FAULT',
  };
  const modeClasses: Record<string, string> = {
    off: 'status-off', starting: 'status-starting', running: 'status-on',
    stopping: 'status-starting', fault: 'status-fault',
  };
  $pumpStatus.textContent = modeLabels[state.pump.mode] ?? 'OFF';
  $pumpStatus.className = modeClasses[state.pump.mode] ?? 'status-off';

  // Sync slider displays to actual state (e-stop may override setpoints)
  $valveSupplyVal.textContent = state.valveSupply.actualPosition.toFixed(0) + '%';
  $valveDischargeVal.textContent = state.valveDischarge.actualPosition.toFixed(0) + '%';
  $valveVentVal.textContent = state.valveVent.actualPosition.toFixed(0) + '%';

  // Gauges
  for (const g of GAUGE_BINDINGS) {
    updateGaugeDisplay(g.id, g.extract(state), getGaugeConfig(g.id));
  }

  // Schematic
  drawSchematic($schematicCanvas, state);

  // Trends
  trendBuffer.draw($trendCanvas, enabledTrends);

  // Alarms
  renderAlarms($alarmList, state.alarms);

  requestAnimationFrame(frame);
}

// ─── Init ───

resizeCanvases();
requestAnimationFrame(frame);
