# AURA Arena — Mixed-Reality Monster Fighter

A WebXR (`immersive-ar`) monster fighting game built with **Vite**, **TypeScript**, and **Three.js**, designed for optical see-through Android XR glasses (**XREAL AURA**) with a Bluetooth game controller and a desktop 3D orbit-camera fallback.

## Features

- **Real-World Tabletop Locking (WebXR `hit-test` & `anchors`) + Scale**:
  - Toggle **Place / Scale** (`P` on keyboard, hold `Select` or press `L3` on controller) to lock the ring onto a real table or floor with a live cyan/emerald reticle, rotate yaw (`Q`/`E` or Right Stick), and resize from **0.8× Mini** diorama up to **2.2× Kaiju** room scale (`0.7×–2.5×`).
- **4 High-Contrast Fresnel-Shaded Fighters**:
  - **VOLT-LYNX** (Cyan Cyber-Beast) — *Plasma Blink Barrage* (3-strike blink combo)
  - **MAGMA-REX** (Crimson Armored Brute) — *Magma Geyser Wave* (3 sequential tracking eruptions)
  - **AEGIS-GOLEM** (Emerald Crystal Titan) — *Prism Citadel Nova* (`+12 HP` heal + extended parry window)
  - **ZEPHYR-MANTIS** (Neon-Lime Cyber-Mantis) — *Cyclone Vortex* (3-spin scythe tornado)
  - Custom lightweight Micro-OLED **Fresnel rim-glow GLSL shaders**, articulated elbow/knee pivots, glowing battle-damage armor cracks below 40% HP, and additive **ribbon weapon trails**.
- **3 Game Modes & Deep Combat**:
  - **Quick Duel**, **3-Stage Arcade Ladder**, and **Parry Dojo** (non-lethal dummy with live `PERFECT / EARLY / LATE` parry timing, parry streak, and max combo counter).
  - **Projected floor danger-zone decals** telegraphing heavy slams, radial specials, and magma geysers.
  - **Wall-Splat** barrier rebounds (`+10` special meter), **Overdrive** comeback surge at `≤ 25% HP` (`+15%` damage, `+25%` special gain), 3D floating damage numbers, and vertical energy eruption pillars.
- **Adaptive Synth Music & Spatial Audio**:
  - Real-time 128 BPM procedural Web Audio soundtrack ramping dynamically across Title/Dojo, Fight, and Round 3/Overdrive/Boss (independent mute via `N`).
  - Pooled HRTF `THREE.PositionalAudio` SFX anchored to each monster and the arena, including spatialized footsteps, wall-splats, geysers, prism chimes, and vortex whooshes.

## Local Development & Testing

```bash
cd xr-monster-fighter
npm install
npm run dev
```

Vite serves over HTTPS automatically using `@vitejs/plugin-basic-ssl` on port `5173` (`host: true`).

### Testing on XREAL AURA (Android XR)

- **USB-C (`adb reverse`)**: Run `adb reverse tcp:5173 tcp:5173`, open `https://localhost:5173` in Chrome on the device, accept the self-signed certificate prompt, and tap **Enter AR**.
- **Local Wi-Fi**: Open the `https://<your-lan-ip>:5173` URL printed by Vite in the device browser and tap **Enter AR**.

## Controls

| Action | Bluetooth Gamepad | Keyboard |
| --- | --- | --- |
| Move / Strafe | Left Stick (0.15 deadzone) / D-Pad | `WASD` / Arrow Keys |
| Light Attack (×3 Combo) | `A` / South | `J` |
| Heavy Attack (Guard Break) | `X` / West | `K` |
| Dash / Dodge (i-frames) | `B` / East | `Space` |
| Block / Timed Parry | `L1` / `LB` | `L` |
| Signature Special | `R1` / `RB` or `Y` / North | `U` |
| Place / Scale Mode | Hold `Select` or `L3` (Right Stick scales/rotates, `A` locks, `B` cancels) | `P` (`[`/`]` scale, `Q`/`E` rotate, `Enter` locks, `Esc` cancels) |
| Recenter / Restart | `Select` tap / `Start` (hold to restart) | `R` / `Enter` |
| Music / SFX / Dummy / Help | — | `N` / `M` / `C` (Dojo) / `?` |

## Verification Scripts

```bash
npx tsc --noEmit   # TypeScript type-check
npm test           # Vitest unit tests
npm run build      # Production build (tsc && vite build)
```
