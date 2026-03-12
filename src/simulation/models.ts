/**
 * Physical models for a liquid-nitrogen (LN2) pumping system.
 *
 * System topology:
 *   Supply Dewar → V-101 → Pump P-101 → V-102 → Receiver Tank
 *                                          ↑
 *                                        V-103 (vent)
 */

// ─── LN2 Physical Constants ───

export const LN2 = {
  /** Normal boiling point (°C) */
  boilingPointC: -195.79,
  /** Normal boiling point (K) */
  boilingPointK: 77.36,
  /** Liquid density at NBP (kg/m³) */
  liquidDensity: 808,
  /** Gas density at NBP (kg/m³) */
  gasDensity: 4.614,
  /** Heat of vaporization (kJ/kg) */
  heatOfVaporization: 199.2,
  /** Specific heat of liquid (kJ/kg·K) */
  specificHeatLiquid: 2.042,
  /** Critical temperature (K) */
  criticalTempK: 126.2,
  /** Critical pressure (kPa abs) */
  criticalPressurekPa: 3400,
} as const;

// ─── Unit conversions ───

export function psiToKpa(psi: number): number { return psi * 6.89476; }
export function kpaToPsi(kpa: number): number { return kpa / 6.89476; }
export function celsiusToKelvin(c: number): number { return c + 273.15; }
export function kelvinToCelsius(k: number): number { return k - 273.15; }
export function litersToM3(l: number): number { return l / 1000; }
export function m3ToLiters(m3: number): number { return m3 * 1000; }

/**
 * Approximate saturation pressure (kPa gauge) for LN2 at a given temperature (K).
 * Uses a simplified Antoine-type correlation.
 */
export function saturationPressureKpaG(tempK: number): number {
  // Clausius-Clapeyron approximation
  const Tref = LN2.boilingPointK;
  const Pref = 101.325; // 1 atm in kPa abs
  const R = 8.314; // J/(mol·K)
  const M = 0.028014; // kg/mol N2
  // LN2.heatOfVaporization is in kJ/kg; convert to J/mol for use with R
  const Hvap = LN2.heatOfVaporization * 1000 * M; // J/mol

  const Pabs = Pref * Math.exp((Hvap / R) * (1 / Tref - 1 / tempK));
  return Math.max(0, Pabs - 101.325); // gauge pressure
}

// ─── Tank Model ───

export interface TankState {
  /** Volume of liquid (liters) */
  liquidVolume: number;
  /** Total capacity (liters) */
  capacity: number;
  /** Temperature of liquid (K) */
  temperatureK: number;
  /** Pressure in vapor space (kPa gauge) */
  pressureKpaG: number;
  /** Heat leak into tank (W) */
  heatLeakW: number;
}

export function createTank(
  capacity: number,
  fillPercent: number,
  heatLeakW: number,
): TankState {
  return {
    liquidVolume: capacity * fillPercent / 100,
    capacity,
    temperatureK: LN2.boilingPointK,
    pressureKpaG: 0,
    heatLeakW,
  };
}

export function tankLevel(tank: TankState): number {
  return (tank.liquidVolume / tank.capacity) * 100;
}

// ─── Pump Model ───

export type PumpMode = 'off' | 'starting' | 'running' | 'stopping' | 'fault';

export interface PumpState {
  mode: PumpMode;
  /** Commanded speed 0-100% */
  speedSetpoint: number;
  /** Actual speed 0-100% (ramps) */
  actualSpeed: number;
  /** Current flow rate (L/min) */
  flowRate: number;
  /** Discharge pressure (kPa gauge) */
  dischargePressureKpaG: number;
  /** Power consumption (kW) */
  powerKW: number;
  /** Runtime (seconds) */
  runtime: number;
  /** Rated max flow (L/min) */
  ratedFlow: number;
  /** Rated max head (kPa) */
  ratedHead: number;
  /** Motor startup timer (seconds remaining) */
  startupTimer: number;
  /** Cavitation flag */
  cavitating: boolean;
}

export function createPump(ratedFlow: number, ratedHead: number): PumpState {
  return {
    mode: 'off',
    speedSetpoint: 75,
    actualSpeed: 0,
    flowRate: 0,
    dischargePressureKpaG: 0,
    powerKW: 0,
    runtime: 0,
    ratedFlow,
    ratedHead,
    startupTimer: 0,
    cavitating: false,
  };
}

// ─── Valve Model ───

export interface ValveState {
  /** Commanded position 0-100% */
  positionSetpoint: number;
  /** Actual position 0-100% (travels at stroke rate) */
  actualPosition: number;
  /** Valve Cv (flow coefficient) at 100% open */
  cvFull: number;
  /** Stroke time in seconds (full open to full close) */
  strokeTime: number;
}

export function createValve(cvFull: number, strokeTime: number): ValveState {
  return {
    positionSetpoint: 0,
    actualPosition: 0,
    cvFull,
    strokeTime,
  };
}

/** Effective Cv at current position (linear characteristic) */
export function effectiveCv(valve: ValveState): number {
  return valve.cvFull * (valve.actualPosition / 100);
}

// ─── Alarm Definitions ───

export type AlarmSeverity = 'info' | 'warning' | 'critical';

export interface AlarmDef {
  id: string;
  message: string;
  severity: AlarmSeverity;
  condition: (sys: SystemState) => boolean;
}

export interface ActiveAlarm {
  id: string;
  message: string;
  severity: AlarmSeverity;
  timestamp: number;
  acknowledged: boolean;
}

// ─── Overall System State ───

export interface SystemState {
  /** Simulation elapsed time (seconds) */
  time: number;
  /** Supply dewar */
  supplyTank: TankState;
  /** Receiver tank */
  receiverTank: TankState;
  /** Transfer pump */
  pump: PumpState;
  /** Supply isolation valve */
  valveSupply: ValveState;
  /** Discharge isolation valve */
  valveDischarge: ValveState;
  /** Vent valve */
  valveVent: ValveState;
  /** Active alarms */
  alarms: ActiveAlarm[];
  /** Emergency stop active */
  eStop: boolean;
  /** Ambient temperature (K) */
  ambientTempK: number;
}

export function createInitialState(): SystemState {
  return {
    time: 0,
    supplyTank: createTank(5000, 85, 25),   // 5000L dewar, 85% full, 25W heat leak
    receiverTank: createTank(2000, 10, 15),  // 2000L receiver, 10% full, 15W heat leak
    pump: createPump(80, 350),               // 80 L/min, 350 kPa head
    valveSupply: createValve(50, 5),         // Cv=50, 5s stroke
    valveDischarge: createValve(40, 5),      // Cv=40, 5s stroke
    valveVent: createValve(20, 3),           // Cv=20, 3s stroke
    alarms: [],
    eStop: false,
    ambientTempK: 293.15, // 20°C
  };
}
