import { powerMonitor, screen } from 'electron';
import { arch, cpus, freemem, totalmem } from 'node:os';
import { num, type Apis, type Emit } from './types';

const DEFAULT_INTERVAL = 60;
const MIN_INTERVAL = 15;
const CHECK_EVERY = 15_000;

export interface DeviceDeps {
  emit: Emit;
  withPermission(permission: string): string[];
}

export function createDevice(deps: DeviceDeps) {
  const intervals = new Map<string, number>();
  const states = new Map<string, string>();
  const stateFor = (eid: string) => powerMonitor.getSystemIdleState(intervals.get(eid) ?? DEFAULT_INTERVAL);
  function check() {
    for (const eid of deps.withPermission('idle')) {
      const now = stateFor(eid);
      const was = states.get(eid);
      states.set(eid, now);
      if (was !== undefined && was !== now) deps.emit('idle.onStateChanged', [now], eid);
    }
  }
  let timer: NodeJS.Timeout | null = null;
  function watch() {
    if (timer) return;
    timer = setInterval(check, CHECK_EVERY);
    timer.unref();
    powerMonitor.on('lock-screen', check);
    powerMonitor.on('unlock-screen', check);
    check();
  }

  const cpu = () => {
    const list = cpus();
    return {
      numOfProcessors: list.length,
      archName: arch() === 'x64' ? 'x86_64' : arch(),
      modelName: list[0]?.model ?? '',
      features: [],
      processors: list.map(({ times: t }) => ({ usage: { user: t.user + t.nice, kernel: t.sys + t.irq, idle: t.idle, total: t.user + t.nice + t.sys + t.irq + t.idle } })),
    };
  };

  const displays = () => {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d) => ({
      id: String(d.id),
      name: d.label,
      mirroringSourceId: '',
      mirroringDestinationIds: [],
      isPrimary: d.id === primary,
      isInternal: d.internal,
      isEnabled: true,
      isUnified: false,
      dpiX: 96 * d.scaleFactor,
      dpiY: 96 * d.scaleFactor,
      rotation: d.rotation,
      bounds: d.bounds,
      overscan: { left: 0, top: 0, right: 0, bottom: 0 },
      workArea: d.workArea,
      modes: [],
      hasTouchSupport: d.touchSupport === 'available',
      hasAccelerometerSupport: false,
      availableDisplayZoomFactors: [1],
      displayZoomFactor: 1,
    }));
  };

  const apis: Apis = {
    'idle.queryState': { permission: ['idle'], run: ({ args }) => powerMonitor.getSystemIdleState(Math.max(MIN_INTERVAL, num(args[0]) ?? DEFAULT_INTERVAL)) },
    'idle.setDetectionInterval': {
      permission: ['idle'],
      run: ({ eid, args }) => {
        intervals.set(eid, Math.max(MIN_INTERVAL, num(args[0]) ?? DEFAULT_INTERVAL));
        watch();
      },
    },
    // ChromeOS only; elsewhere Chrome answers 0.
    'idle.getAutoLockDelay': { permission: ['idle'], run: () => 0 },
    'system.cpu.getInfo': { permission: ['system.cpu'], run: cpu },
    'system.memory.getInfo': { permission: ['system.memory'], run: () => ({ capacity: totalmem(), availableCapacity: freemem() }) },
    'system.display.getInfo': { permission: ['system.display'], run: displays },
  };

  return { apis, watch };
}
