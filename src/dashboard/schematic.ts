/**
 * P&ID (Piping and Instrumentation Diagram) schematic renderer.
 * Draws a simplified process flow diagram on canvas.
 */

import { type SystemState, tankLevel, kpaToPsi, kelvinToCelsius } from '../simulation/models.js';

const COLORS = {
  pipe: '#58a6ff',
  pipeFlow: '#39d2c0',
  pipeEmpty: '#30363d',
  tank: '#1c2128',
  tankBorder: '#58a6ff',
  liquid: '#39d2c0',
  pumpOn: '#3fb950',
  pumpOff: '#8b949e',
  pumpFault: '#f85149',
  valveOpen: '#3fb950',
  valveClosed: '#f85149',
  valvePartial: '#d29922',
  text: '#e6edf3',
  textDim: '#8b949e',
  label: '#58a6ff',
};

export function drawSchematic(canvas: HTMLCanvasElement, state: SystemState): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  const hasFlow = state.pump.flowRate > 0.1;

  // ── Supply Tank ──
  drawTank(ctx, 60, 60, 120, 200, 'Supply Dewar', tankLevel(state.supplyTank), state.supplyTank.pressureKpaG);

  // ── Supply Tank labels ──
  ctx.font = '10px monospace';
  ctx.fillStyle = COLORS.textDim;
  ctx.textAlign = 'left';
  ctx.fillText(`P: ${kpaToPsi(state.supplyTank.pressureKpaG).toFixed(1)} psig`, 65, 280);
  ctx.fillText(`T: ${kelvinToCelsius(state.supplyTank.temperatureK).toFixed(1)}°C`, 65, 294);
  ctx.fillText(`L: ${tankLevel(state.supplyTank).toFixed(1)}%`, 65, 308);

  // ── Pipe: Supply tank → V-101 ──
  drawPipe(ctx, 180, 160, 230, 160, hasFlow);

  // ── Valve V-101 (Supply) ──
  drawValve(ctx, 240, 160, state.valveSupply.actualPosition, 'V-101');

  // ── Pipe: V-101 → Pump ──
  drawPipe(ctx, 270, 160, 330, 160, hasFlow);

  // ── Pump P-101 ──
  drawPump(ctx, 350, 160, state.pump);

  // ── Pipe: Pump → V-102 ──
  drawPipe(ctx, 390, 160, 450, 160, hasFlow);

  // ── Valve V-102 (Discharge) ──
  drawValve(ctx, 460, 160, state.valveDischarge.actualPosition, 'V-102');

  // ── Pipe: V-102 → Receiver ──
  drawPipe(ctx, 490, 160, 540, 160, hasFlow);

  // ── Receiver Tank ──
  drawTank(ctx, 540, 60, 120, 200, 'Receiver', tankLevel(state.receiverTank), state.receiverTank.pressureKpaG);

  // ── Receiver labels ──
  ctx.font = '10px monospace';
  ctx.fillStyle = COLORS.textDim;
  ctx.textAlign = 'left';
  ctx.fillText(`P: ${kpaToPsi(state.receiverTank.pressureKpaG).toFixed(1)} psig`, 545, 280);
  ctx.fillText(`T: ${kelvinToCelsius(state.receiverTank.temperatureK).toFixed(1)}°C`, 545, 294);
  ctx.fillText(`L: ${tankLevel(state.receiverTank).toFixed(1)}%`, 545, 308);

  // ── Vent line from supply tank ──
  drawPipe(ctx, 120, 60, 120, 30, state.valveVent.actualPosition > 5);
  drawPipe(ctx, 120, 30, 200, 30, state.valveVent.actualPosition > 5);
  drawValve(ctx, 210, 30, state.valveVent.actualPosition, 'V-103');
  // Vent to atmosphere symbol
  ctx.font = '12px sans-serif';
  ctx.fillStyle = COLORS.textDim;
  ctx.textAlign = 'left';
  ctx.fillText('ATM', 240, 34);

  // ── Flow indicator near pump ──
  if (state.pump.mode === 'running') {
    ctx.font = 'bold 11px monospace';
    ctx.fillStyle = COLORS.pipeFlow;
    ctx.textAlign = 'center';
    ctx.fillText(`${state.pump.flowRate.toFixed(1)} L/min`, 360, 200);

    // Flow arrows
    if (hasFlow) {
      const t = (state.time * 3) % 1;
      drawFlowArrow(ctx, 200 + t * 30, 155);
      drawFlowArrow(ctx, 300 + t * 30, 155);
      drawFlowArrow(ctx, 420 + t * 30, 155);
      drawFlowArrow(ctx, 510 + t * 30, 155);
    }
  }

  // ── Pump info ──
  ctx.font = '10px monospace';
  ctx.fillStyle = state.pump.mode === 'fault' ? COLORS.pumpFault :
                  state.pump.mode === 'running' ? COLORS.pumpOn : COLORS.textDim;
  ctx.textAlign = 'center';
  ctx.fillText(`P-101 [${state.pump.mode.toUpperCase()}]`, 360, 218);
  ctx.fillText(`${state.pump.actualSpeed.toFixed(0)}% | ${state.pump.powerKW.toFixed(1)} kW`, 360, 232);
}

function drawTank(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  label: string, level: number, pressureKpaG: number,
): void {
  // Tank outline
  ctx.strokeStyle = COLORS.tankBorder;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);

  // Liquid fill
  const fillH = h * Math.min(1, Math.max(0, level / 100));
  const fillY = y + h - fillH;
  ctx.fillStyle = COLORS.liquid + '60'; // semi-transparent
  ctx.fillRect(x + 1, fillY, w - 2, fillH - 1);

  // Liquid surface line
  if (level > 0 && level < 100) {
    ctx.beginPath();
    ctx.moveTo(x + 1, fillY);
    ctx.lineTo(x + w - 1, fillY);
    ctx.strokeStyle = COLORS.liquid;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Label
  ctx.font = 'bold 12px sans-serif';
  ctx.fillStyle = COLORS.label;
  ctx.textAlign = 'center';
  ctx.fillText(label, x + w / 2, y - 8);
}

function drawPipe(
  ctx: CanvasRenderingContext2D,
  x1: number, y1: number, x2: number, y2: number,
  flowing: boolean,
): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = flowing ? COLORS.pipeFlow : COLORS.pipeEmpty;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function drawValve(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, position: number, label: string,
): void {
  const size = 14;

  // Bowtie shape
  ctx.beginPath();
  ctx.moveTo(x - size, y - size);
  ctx.lineTo(x + size, y + size);
  ctx.lineTo(x + size, y - size);
  ctx.lineTo(x - size, y + size);
  ctx.closePath();

  const color = position > 90 ? COLORS.valveOpen :
                position < 5  ? COLORS.valveClosed :
                COLORS.valvePartial;
  ctx.fillStyle = color + '40';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Label
  ctx.font = '9px sans-serif';
  ctx.fillStyle = COLORS.textDim;
  ctx.textAlign = 'center';
  ctx.fillText(`${label} ${position.toFixed(0)}%`, x, y + size + 12);
}

function drawPump(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, pump: { mode: string; actualSpeed: number },
): void {
  const r = 20;

  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  const color = pump.mode === 'running' ? COLORS.pumpOn :
                pump.mode === 'fault'   ? COLORS.pumpFault :
                pump.mode === 'starting' ? '#d29922' :
                COLORS.pumpOff;
  ctx.fillStyle = color + '30';
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Triangle inside (pump symbol)
  ctx.beginPath();
  ctx.moveTo(x - 10, y - 12);
  ctx.lineTo(x - 10, y + 12);
  ctx.lineTo(x + 14, y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawFlowArrow(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - 5, y - 4);
  ctx.lineTo(x - 5, y + 4);
  ctx.closePath();
  ctx.fillStyle = COLORS.pipeFlow + '80';
  ctx.fill();
}
