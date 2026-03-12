/**
 * Alarm display manager for the dashboard.
 */

import { type ActiveAlarm } from '../simulation/models.js';

export function renderAlarms(container: HTMLElement, alarms: ActiveAlarm[]): void {
  // Sort: unacknowledged first, then by time descending
  const sorted = [...alarms].sort((a, b) => {
    if (a.acknowledged !== b.acknowledged) return a.acknowledged ? 1 : -1;
    return b.timestamp - a.timestamp;
  });

  container.innerHTML = '';

  if (sorted.length === 0) {
    container.innerHTML = '<div style="color:#8b949e;padding:8px;">No active alarms</div>';
    return;
  }

  for (const alarm of sorted) {
    const el = document.createElement('div');
    el.className = `alarm-entry${alarm.acknowledged ? '' : ' unacked'}`;

    const mins = Math.floor(alarm.timestamp / 60);
    const secs = Math.floor(alarm.timestamp % 60);
    const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'alarm-time';
    timeSpan.textContent = timeStr;

    const sevSpan = document.createElement('span');
    sevSpan.className = `alarm-severity ${alarm.severity}`;
    sevSpan.textContent = alarm.severity.toUpperCase();

    const msgSpan = document.createElement('span');
    msgSpan.className = 'alarm-message';
    msgSpan.textContent = alarm.message;

    const ackSpan = document.createElement('span');
    ackSpan.className = 'alarm-ack';
    ackSpan.textContent = alarm.acknowledged ? 'ACK' : '';

    el.append(timeSpan, sevSpan, msgSpan, ackSpan);
    container.appendChild(el);
  }
}

export function formatAlarmTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `T+${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}
