/**
 * Physics engine for LN2 pumping system simulation.
 *
 * Models thermodynamics, fluid flow, pump curves, and valve dynamics.
 * Uses a simplified but physically plausible approach.
 */

import {
  type SystemState, type TankState, type PumpState, type ValveState,
  type AlarmDef, type ActiveAlarm,
  LN2, saturationPressureKpaG, effectiveCv, tankLevel,
} from './models.js';

// ─── Alarm Definitions ───

const ALARM_DEFS: AlarmDef[] = [
  {
    id: 'HI_SUPPLY_PRESS',
    message: 'Supply tank pressure HIGH (>35 psig)',
    severity: 'warning',
    condition: (s) => s.supplyTank.pressureKpaG > 241,
  },
  {
    id: 'HIHI_SUPPLY_PRESS',
    message: 'Supply tank pressure VERY HIGH (>50 psig)',
    severity: 'critical',
    condition: (s) => s.supplyTank.pressureKpaG > 345,
  },
  {
    id: 'LO_SUPPLY_LEVEL',
    message: 'Supply tank level LOW (<15%)',
    severity: 'warning',
    condition: (s) => tankLevel(s.supplyTank) < 15,
  },
  {
    id: 'LOLO_SUPPLY_LEVEL',
    message: 'Supply tank level VERY LOW (<5%) — pump trip',
    severity: 'critical',
    condition: (s) => tankLevel(s.supplyTank) < 5,
  },
  {
    id: 'HI_RECV_LEVEL',
    message: 'Receiver tank level HIGH (>90%)',
    severity: 'warning',
    condition: (s) => tankLevel(s.receiverTank) > 90,
  },
  {
    id: 'HIHI_RECV_LEVEL',
    message: 'Receiver tank level VERY HIGH (>95%) — pump trip',
    severity: 'critical',
    condition: (s) => tankLevel(s.receiverTank) > 95,
  },
  {
    id: 'PUMP_CAVITATION',
    message: 'Pump cavitation detected — low NPSH',
    severity: 'critical',
    condition: (s) => s.pump.cavitating,
  },
  {
    id: 'PUMP_DEADHEAD',
    message: 'Pump deadhead — discharge valve closed while running',
    severity: 'critical',
    condition: (s) => s.pump.mode === 'running' && s.pump.actualSpeed > 20 &&
      s.valveDischarge.actualPosition < 3,
  },
  {
    id: 'PUMP_DRY_RUN',
    message: 'Pump dry run risk — supply valve closed while running',
    severity: 'critical',
    condition: (s) => s.pump.mode === 'running' && s.pump.actualSpeed > 20 &&
      s.valveSupply.actualPosition < 3,
  },
  {
    id: 'ESTOP_ACTIVE',
    message: 'Emergency stop activated',
    severity: 'critical',
    condition: (s) => s.eStop,
  },
];

// ─── Physics Step ───

/**
 * Advance the simulation by dt seconds.
 * Mutates state in place for performance.
 */
export function stepPhysics(state: SystemState, dt: number): void {
  state.time += dt;

  // 1. Update valve positions (stroke dynamics)
  updateValve(state.valveSupply, dt);
  updateValve(state.valveDischarge, dt);
  updateValve(state.valveVent, dt);

  // 2. Handle E-Stop
  if (state.eStop) {
    if (state.pump.mode === 'running' || state.pump.mode === 'starting') {
      state.pump.mode = 'stopping';
    }
    state.valveSupply.positionSetpoint = 0;
    state.valveDischarge.positionSetpoint = 0;
    state.valveVent.positionSetpoint = 100; // open vent for pressure relief
  }

  // 3. Tank thermodynamics
  updateTankThermo(state.supplyTank, dt, state.ambientTempK);
  updateTankThermo(state.receiverTank, dt, state.ambientTempK);

  // 4. Pump dynamics
  updatePump(state, dt);

  // 5. Flow calculations
  calculateFlow(state, dt);

  // 6. Vent flow
  calculateVentFlow(state, dt);

  // 7. Safety interlocks
  checkInterlocks(state);

  // 8. Alarms
  updateAlarms(state);
}

// ─── Valve Dynamics ───

function updateValve(valve: ValveState, dt: number): void {
  const diff = valve.positionSetpoint - valve.actualPosition;
  if (Math.abs(diff) < 0.1) {
    valve.actualPosition = valve.positionSetpoint;
    return;
  }
  const rate = 100 / valve.strokeTime; // %/s
  const maxMove = rate * dt;
  if (Math.abs(diff) <= maxMove) {
    valve.actualPosition = valve.positionSetpoint;
  } else {
    valve.actualPosition += Math.sign(diff) * maxMove;
  }
  valve.actualPosition = clamp(valve.actualPosition, 0, 100);
}

// ─── Tank Thermodynamics ───

function updateTankThermo(tank: TankState, dt: number, ambientK: number): void {
  if (tank.liquidVolume <= 0) {
    tank.liquidVolume = 0;
    tank.pressureKpaG = 0;
    return;
  }

  // Heat leak causes boil-off
  const heatInput = tank.heatLeakW * dt; // Joules
  const boilOffMass = heatInput / (LN2.heatOfVaporization * 1000); // kg
  const boilOffVolume = boilOffMass / LN2.liquidDensity * 1000; // liters

  tank.liquidVolume = Math.max(0, tank.liquidVolume - boilOffVolume);

  // Vapor space increases → pressure builds if tank is closed
  // Simplified: pressure rises from boil-off gas accumulating
  const vaporSpaceL = tank.capacity - tank.liquidVolume;
  if (vaporSpaceL > 0) {
    // Add pressure from new gas (ideal gas approximation)
    const boilOffMoles = boilOffMass / 0.028014;
    const R = 8.314;
    const dP = (boilOffMoles * R * tank.temperatureK) / (vaporSpaceL / 1000) / 1000; // kPa
    tank.pressureKpaG += dP;
  }

  // Temperature rises slightly from heat leak (subcooled → saturated)
  const liquidMass = tank.liquidVolume * LN2.liquidDensity / 1000; // kg
  if (liquidMass > 0) {
    const dT = heatInput / (liquidMass * LN2.specificHeatLiquid * 1000);
    tank.temperatureK += dT;
  }

  // Pressure equilibrates with saturation pressure
  const pSat = saturationPressureKpaG(tank.temperatureK);
  tank.pressureKpaG = Math.max(tank.pressureKpaG, pSat);

  // Natural pressure decay (relief/equalization)
  if (tank.pressureKpaG > pSat + 5) {
    tank.pressureKpaG -= (tank.pressureKpaG - pSat) * 0.002 * dt;
  }
}

// ─── Pump Dynamics ───

const PUMP_RAMP_RATE = 25; // %/s speed ramp rate
const PUMP_STARTUP_TIME = 3; // seconds

function updatePump(state: SystemState, dt: number): void {
  const pump = state.pump;

  switch (pump.mode) {
    case 'off':
      pump.actualSpeed = Math.max(0, pump.actualSpeed - PUMP_RAMP_RATE * dt);
      pump.flowRate = 0;
      pump.dischargePressureKpaG = 0;
      pump.powerKW = 0;
      break;

    case 'starting':
      pump.startupTimer -= dt;
      if (pump.startupTimer <= 0) {
        pump.mode = 'running';
        pump.startupTimer = 0;
      }
      // Slowly ramp during startup
      pump.actualSpeed = Math.min(pump.actualSpeed + 5 * dt, 10);
      break;

    case 'running':
      // Ramp speed toward setpoint
      const speedDiff = pump.speedSetpoint - pump.actualSpeed;
      if (Math.abs(speedDiff) > 0.5) {
        pump.actualSpeed += Math.sign(speedDiff) * Math.min(PUMP_RAMP_RATE * dt, Math.abs(speedDiff));
      } else {
        pump.actualSpeed = pump.speedSetpoint;
      }
      pump.actualSpeed = clamp(pump.actualSpeed, 0, 100);
      pump.runtime += dt;
      break;

    case 'stopping':
      pump.actualSpeed = Math.max(0, pump.actualSpeed - PUMP_RAMP_RATE * dt * 1.5);
      if (pump.actualSpeed <= 0) {
        pump.actualSpeed = 0;
        pump.mode = 'off';
      }
      break;

    case 'fault':
      pump.actualSpeed = Math.max(0, pump.actualSpeed - PUMP_RAMP_RATE * dt * 3);
      pump.flowRate = 0;
      break;
  }
}

// ─── Flow Calculations ───

function calculateFlow(state: SystemState, dt: number): void {
  const { pump, valveSupply, valveDischarge, supplyTank, receiverTank } = state;

  if (pump.actualSpeed < 1 || pump.mode === 'off' || pump.mode === 'fault') {
    pump.flowRate = 0;
    pump.dischargePressureKpaG = 0;
    pump.powerKW = 0;
    pump.cavitating = false;
    return;
  }

  // Pump curve: Q = ratedFlow * (speed/100), head decreases with flow
  const speedFraction = pump.actualSpeed / 100;
  const maxFlowAtSpeed = pump.ratedFlow * speedFraction;
  const maxHeadAtSpeed = pump.ratedHead * speedFraction * speedFraction; // affinity law

  // System resistance: pressure drop through valves
  const cvSupply = effectiveCv(valveSupply);
  const cvDischarge = effectiveCv(valveDischarge);

  // If either valve is essentially closed, no flow
  if (cvSupply < 0.5 || cvDischarge < 0.5) {
    pump.flowRate = 0;
    // Deadhead pressure builds
    pump.dischargePressureKpaG = maxHeadAtSpeed + supplyTank.pressureKpaG;
    pump.powerKW = 0.5 * speedFraction; // idle power
    pump.cavitating = cvSupply < 0.5 && pump.actualSpeed > 20;
    return;
  }

  // Combined system Cv
  const systemCv = 1 / Math.sqrt(1 / (cvSupply * cvSupply) + 1 / (cvDischarge * cvDischarge));

  // Pressure differential: supply tank → receiver tank
  const staticHead = receiverTank.pressureKpaG - supplyTank.pressureKpaG;

  // Flow through system (simplified valve equation)
  // Q (L/min) = Cv * sqrt(dP) where dP in kPa
  const availableHead = maxHeadAtSpeed - Math.max(0, staticHead);
  if (availableHead <= 0) {
    pump.flowRate = 0;
    pump.dischargePressureKpaG = supplyTank.pressureKpaG + maxHeadAtSpeed;
    pump.powerKW = 0.8 * speedFraction;
    pump.cavitating = false;
    return;
  }

  // Flow limited by pump curve and system resistance
  const flowFromCv = systemCv * Math.sqrt(availableHead) * 0.5; // scaling factor
  pump.flowRate = Math.min(maxFlowAtSpeed, flowFromCv);
  pump.flowRate = Math.max(0, pump.flowRate);

  // Cavitation check: if suction pressure too low relative to saturation
  const suctionP = supplyTank.pressureKpaG - (pump.flowRate / cvSupply) * 2;
  const pSat = saturationPressureKpaG(supplyTank.temperatureK);
  pump.cavitating = suctionP < pSat - 10;
  if (pump.cavitating) {
    pump.flowRate *= 0.3; // severe flow reduction during cavitation
  }

  // Discharge pressure
  pump.dischargePressureKpaG = supplyTank.pressureKpaG + maxHeadAtSpeed -
    (pump.flowRate / maxFlowAtSpeed) * maxHeadAtSpeed * 0.4;

  // Power consumption (P = Q * dP / efficiency)
  const efficiency = 0.65 * (1 - 0.3 * Math.pow(1 - speedFraction, 2));
  pump.powerKW = (pump.flowRate / 60000 * pump.dischargePressureKpaG * 1000) /
    (efficiency * 1000) + 0.3 * speedFraction;
  pump.powerKW = Math.max(0, pump.powerKW);

  // Transfer liquid
  const transferVolume = pump.flowRate * dt / 60; // liters
  if (supplyTank.liquidVolume >= transferVolume) {
    supplyTank.liquidVolume -= transferVolume;
    receiverTank.liquidVolume = Math.min(
      receiverTank.capacity,
      receiverTank.liquidVolume + transferVolume,
    );
  } else {
    // Running dry
    pump.flowRate = 0;
    pump.cavitating = true;
  }
}

// ─── Vent Flow ───

function calculateVentFlow(state: SystemState, dt: number): void {
  const { valveVent, supplyTank } = state;
  if (valveVent.actualPosition < 1 || supplyTank.pressureKpaG <= 0) return;

  const cv = effectiveCv(valveVent);
  // Vent to atmosphere: pressure drops
  const ventRate = cv * Math.sqrt(Math.max(0, supplyTank.pressureKpaG)) * 0.8; // kPa/s equivalent
  supplyTank.pressureKpaG = Math.max(0, supplyTank.pressureKpaG - ventRate * dt * 0.5);
}

// ─── Safety Interlocks ───

function checkInterlocks(state: SystemState): void {
  const { pump, supplyTank, receiverTank } = state;

  // Low-low supply level → trip pump
  if (tankLevel(supplyTank) < 5 && pump.mode === 'running') {
    pump.mode = 'fault';
  }

  // High-high receiver level → trip pump
  if (tankLevel(receiverTank) > 95 && pump.mode === 'running') {
    pump.mode = 'fault';
  }

  // Cavitation for too long → trip pump
  if (pump.cavitating && pump.mode === 'running' && pump.actualSpeed > 10) {
    // In a real system, this would have a timer. We trip after brief delay
    // (simulated by checking the flag which persists across ticks)
    pump.mode = 'fault';
  }
}

// ─── Alarms ───

function updateAlarms(state: SystemState): void {
  for (const def of ALARM_DEFS) {
    const isActive = def.condition(state);
    const existing = state.alarms.find(a => a.id === def.id);

    if (isActive && !existing) {
      state.alarms.push({
        id: def.id,
        message: def.message,
        severity: def.severity,
        timestamp: state.time,
        acknowledged: false,
      });
    } else if (!isActive && existing) {
      // Clear the alarm
      state.alarms = state.alarms.filter(a => a.id !== def.id);
    }
  }
}

// ─── Utility ───

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
