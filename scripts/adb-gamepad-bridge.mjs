#!/usr/bin/env node
/**
 * Zero-dependency ADB evdev -> Vite SSE gamepad bridge for XREAL AURA.
 * Reads Bluetooth controller input directly from /dev/input/event* via `adb shell getevent`
 * and POSTs coalesced snapshots to `<url>/api/gamepad/push`, bypassing Android XR's
 * Chrome MotionEvent drop in WebXR `immersive-ar`.
 */
import { execFile, spawn } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import {
  EvdevGamepadTracker,
  parseGeteventCapabilities,
  parseGeteventLine,
  scoreEvdevGamepadDevice,
  selectGamepadDevices,
} from './evdev-parser.mjs';

function parseArgs(argv) {
  const opts = {
    url: process.env.BRIDGE_URL || 'https://localhost:5173',
    serial: process.env.ADB_SERIAL || '',
    device: '',
    list: false,
    verbose: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i];
    } else if (arg === '--serial' && argv[i + 1]) {
      opts.serial = argv[++i];
    } else if (arg === '--device' && argv[i + 1]) {
      opts.device = argv[++i];
    } else if (arg === '--list') {
      opts.list = true;
    } else if (arg === '--verbose' || arg === '-v') {
      opts.verbose = true;
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const pushUrl = new URL('/api/gamepad/push', opts.url.endsWith('/') ? opts.url : `${opts.url}/`);
const isHttps = pushUrl.protocol === 'https:';
const agent = isHttps
  ? new https.Agent({ keepAlive: true, rejectUnauthorized: false })
  : new http.Agent({ keepAlive: true });
const transport = isHttps ? https : http;

let stopping = false;
let activeChildren = [];
let heartbeatTimer = null;
let inFlight = false;
let pendingJson = null;
let postErrorLoggedAt = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function execFileAsync(bin, args, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(Object.assign(err, { stdout, stderr }));
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function enqueuePush(payload) {
  pendingJson = JSON.stringify(payload);
  flushPush();
}

function flushPush() {
  if (inFlight || pendingJson === null) return;
  const body = pendingJson;
  pendingJson = null;
  inFlight = true;

  const req = transport.request(
    {
      protocol: pushUrl.protocol,
      hostname: pushUrl.hostname,
      port: pushUrl.port || (isHttps ? 443 : 80),
      path: `${pushUrl.pathname}${pushUrl.search}`,
      method: 'POST',
      agent,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 3000,
    },
    (res) => {
      res.resume();
      res.on('end', () => {
        if (opts.verbose && res.statusCode && res.statusCode >= 400) {
          console.warn(`[bridge] POST ${pushUrl} -> HTTP ${res.statusCode}`);
        }
        inFlight = false;
        if (pendingJson !== null) flushPush();
      });
    },
  );

  req.on('error', (err) => {
    const now = Date.now();
    if (now - postErrorLoggedAt > 5000) {
      postErrorLoggedAt = now;
      console.warn(`[bridge] Push error (${pushUrl.href}): ${err.message}`);
    }
    inFlight = false;
    if (pendingJson !== null) {
      setTimeout(flushPush, 120);
    }
  });

  req.on('timeout', () => {
    req.destroy(new Error('Request timed out'));
  });

  req.end(body);
}

async function checkAdbExists() {
  try {
    await execFileAsync('adb', ['version'], 4000);
    return true;
  } catch {
    console.error('[bridge] `adb` was not found on PATH.');
    console.error('  On Termux (XREAL AURA puck): pkg install android-tools');
    console.error('  Then enable Wireless debugging and run: adb pair <ip:port> && adb connect <ip:port>');
    console.error('  On desktop: install Android Platform Tools and connect via USB or Wi-Fi ADB.');
    return false;
  }
}

async function resolveAdbSerial() {
  if (opts.serial) return opts.serial;
  const { stdout } = await execFileAsync('adb', ['devices'], 5000);
  const lines = stdout
    .replace(/\r/g, '')
    .split('\n')
    .slice(1)
    .map((l) => l.trim())
    .filter(Boolean);

  const online = lines
    .map((l) => l.split(/\s+/))
    .filter((parts) => parts[1] === 'device')
    .map((parts) => parts[0]);

  return online[0] || '';
}

function adbArgs(serial, ...rest) {
  return serial ? ['-s', serial, ...rest] : rest;
}

function mergeSnapshots(trackers) {
  if (trackers.length === 1) {
    return trackers[0].getSnapshot();
  }
  const base = trackers[0].getSnapshot();
  let bestLeftMag = Math.hypot(base.leftStick.x, base.leftStick.y);
  let bestRightMag = Math.hypot(base.rightStick.x, base.rightStick.y);

  for (let i = 1; i < trackers.length; i += 1) {
    const snap = trackers[i].getSnapshot();
    const lm = Math.hypot(snap.leftStick.x, snap.leftStick.y);
    if (lm > bestLeftMag) {
      bestLeftMag = lm;
      base.leftStick = snap.leftStick;
    }
    const rm = Math.hypot(snap.rightStick.x, snap.rightStick.y);
    if (rm > bestRightMag) {
      bestRightMag = rm;
      base.rightStick = snap.rightStick;
    }
    base.dpad.up = base.dpad.up || snap.dpad.up;
    base.dpad.down = base.dpad.down || snap.dpad.down;
    base.dpad.left = base.dpad.left || snap.dpad.left;
    base.dpad.right = base.dpad.right || snap.dpad.right;
    for (const k of Object.keys(base.buttons)) {
      base.buttons[k] = base.buttons[k] || snap.buttons[k];
    }
    for (let b = 0; b < Math.max(base.rawButtons.length, snap.rawButtons.length); b += 1) {
      base.rawButtons[b] = Boolean(base.rawButtons[b] || snap.rawButtons[b]);
    }
  }
  base.timestamp = Date.now();
  return base;
}

function cleanupChildren() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  for (const child of activeChildren) {
    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already exited child
    }
  }
  activeChildren = [];
}

async function run() {
  console.log(`[bridge] Target server: ${pushUrl.href}`);
  if (!(await checkAdbExists())) {
    process.exit(1);
  }

  while (!stopping) {
    let serial = '';
    try {
      serial = await resolveAdbSerial();
    } catch (err) {
      console.warn(`[bridge] Waiting for adb devices (${err.message})…`);
      await sleep(2000);
      continue;
    }

    if (!serial) {
      console.log('[bridge] No ADB device connected. Retrying in 2s… (run `adb connect <ip:port>` for Wireless ADB)');
      await sleep(2000);
      continue;
    }

    let capsOut = '';
    try {
      const res = await execFileAsync('adb', adbArgs(serial, 'shell', 'getevent', '-p'), 8000);
      capsOut = res.stdout;
    } catch (err) {
      console.warn(`[bridge] Failed to read getevent -p on ${serial}: ${err.message}. Retrying in 2s…`);
      await sleep(2000);
      continue;
    }

    const allDevices = parseGeteventCapabilities(capsOut);

    if (opts.list) {
      console.log(`[bridge] Input devices on ${serial}:`);
      for (const dev of allDevices) {
        const score = scoreEvdevGamepadDevice(dev);
        const axes = Array.from(dev.absAxes.keys())
          .map((c) => `0x${c.toString(16).padStart(2, '0')}`)
          .join(',');
        console.log(
          `  ${dev.path}  score=${String(score).padStart(5)}  keys=${String(dev.keyCodes.size).padStart(3)}  axes=[${axes}]  "${dev.name}"`,
        );
      }
      agent.destroy();
      process.exit(0);
    }

    const selected = opts.device
      ? allDevices.filter((d) => d.path === opts.device)
      : selectGamepadDevices(allDevices);

    if (selected.length === 0) {
      if (opts.device) {
        console.log(`[bridge] Device ${opts.device} not found on ${serial}. Retrying in 2s…`);
      } else {
        console.log(`[bridge] No gamepad found on ${serial}. Power on your controller and wait…`);
      }
      await sleep(2000);
      continue;
    }

    console.log(
      `[bridge] Streaming from ${serial}: ${selected.map((d) => `${d.path} ("${d.name}")`).join(', ')}`,
    );

    const trackers = selected.map(
      (dev) => new EvdevGamepadTracker({ deviceName: dev.name || dev.path, absAxes: dev.absAxes }),
    );

    // Send initial snapshot immediately so the app marks the bridge active
    enqueuePush(mergeSnapshots(trackers));

    heartbeatTimer = setInterval(() => {
      enqueuePush(mergeSnapshots(trackers));
    }, 1000);

    await new Promise((resolve) => {
      let exited = false;
      const finish = (reason) => {
        if (exited) return;
        exited = true;
        cleanupChildren();
        console.log(`[bridge] Stream ended (${reason}).`);
        resolve();
      };

      selected.forEach((dev, idx) => {
        const tracker = trackers[idx];
        const child = spawn('adb', adbArgs(serial, 'shell', 'getevent', dev.path), {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        activeChildren.push(child);

        let lineBuf = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
          lineBuf += chunk;
          const lines = lineBuf.split('\n');
          lineBuf = lines.pop() ?? '';
          for (const line of lines) {
            const ev = parseGeteventLine(line, dev.path);
            if (!ev) continue;
            const snap = tracker.applyEvent(ev);
            if (snap) {
              const merged = mergeSnapshots(trackers);
              if (opts.verbose) {
                console.log(
                  `[bridge] lx=${merged.leftStick.x.toFixed(2)} ly=${merged.leftStick.y.toFixed(2)} dp=${merged.dpad.up ? 'U' : ''}${merged.dpad.down ? 'D' : ''}${merged.dpad.left ? 'L' : ''}${merged.dpad.right ? 'R' : ''}`,
                );
              }
              enqueuePush(merged);
            }
          }
        });

        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk) => {
          if (opts.verbose) {
            console.warn(`[bridge:${dev.path}] ${chunk.trim()}`);
          }
        });

        child.on('error', (err) => finish(`spawn error: ${err.message}`));
        child.on('close', (code) => finish(`exit ${code ?? 'null'}`));
      });
    });

    for (const tracker of trackers) {
      tracker.resetNeutral();
    }
    enqueuePush(mergeSnapshots(trackers));

    if (!stopping) {
      console.log('[bridge] Re-scanning in 1.5s…');
      await sleep(1500);
    }
  }

  cleanupChildren();
  agent.destroy();
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    cleanupChildren();
    agent.destroy();
    process.exit(0);
  });
}

void run();
