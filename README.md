# AURA Arena — Mixed-Reality Monster Fighter

A WebXR (`immersive-ar`) monster fighting game built with **Vite**, **TypeScript**, and **Three.js**, designed for optical see-through Android XR glasses (**XREAL AURA**) with a Bluetooth game controller and a desktop 3D orbit-camera fallback.

## Features

- **Optical See-Through Micro-OLED Rendering**: Pure transparent WebGL framebuffer (`alpha: true`, `setClearColor(0x000000, 0)`) with no black meshes, no opaque dark HUD panels, and high-saturation emissive materials + additive glow sprites.
- **Floating Tabletop Battle Ring**: 1.2 m holographic arena floating 1.5 m ahead at tabletop height (`local-floor`), complete with emitter sub-ring, animated perimeter pylons that flash on wall bounces, and instant recentering.
- **Two Procedural High-Contrast Monsters**:
  - **VOLT-LYNX** (Player): agile cyber-beast with pearl-cyan armor, electric-blue ear crests, plasma claws, and articulated tail.
  - **MAGMA-REX** (AI): heavy armored brute with coral-titanium plating, golden-amber horns, furnace chest vents, and crusher gauntlets.
- **3-Round Telegraph-and-Punish Combat**:
  - HP, Stamina, Special Meter (fills on hits & timed parries), 3-hit light combo chain, guard-breaking heavy slams with unmistakable wind-up glow, dash i-frames, hit-stop freeze frames, knockback, and KO slow-motion.
  - AI scales decision speed, block chance, combo length, punish frequency, and heavy wind-up speed across Rounds 1–3.
- **Spatial Web Audio**: Synthesized punch, slam, block, parry, guard-break, dash, roar, bell, and KO effects routed through pooled `THREE.PositionalAudio` HRTF nodes on both monsters and the arena.
- **Back-Edge Floating AR HUD**: Translucent holographic health bars (with damage trail), stamina/special bars, round win diamonds, countdown timer, dynamic combo counter, and status banners anchored cleanly above the back rim of the ring.

## Local Development & Testing

```bash
cd xr-monster-fighter
npm install
npm run dev
```

Vite serves over HTTPS automatically using `@vitejs/plugin-basic-ssl` on port `5173` (bound to all network interfaces via `host: true`).

### Testing on XREAL AURA (Android XR)

- **Option A — USB-C (`adb reverse`)**:
  ```bash
  adb reverse tcp:5173 tcp:5173
  ```
  Open `https://localhost:5173` in Chrome on the connected device, accept the local self-signed SSL prompt, and tap **Enter AR**.
- **Option B — Local Wi-Fi**:
  Open the `https://<your-lan-ip>:5173` URL printed by Vite in the device's Chrome browser, accept the self-signed certificate warning, and tap **Enter AR**.

### Desktop 3D Fallback

Open the app in any desktop browser and click **Play Desktop 3D**. Drag to orbit and scroll to zoom around the holographic battle ring.

## Controls

| Action | Bluetooth Gamepad | Keyboard |
| --- | --- | --- |
| Move / Strafe | Left Stick (0.15 deadzone) / D-Pad | `WASD` / Arrow Keys |
| Light Attack (×3 Combo) | `A` / South | `J` |
| Heavy Attack (Guard Break) | `X` / West | `K` |
| Dash / Dodge (i-frames) | `B` / East | `Space` |
| Block / Timed Parry | `L1` / `LB` | `L` |
| Special Attack (Nova Burst) | `R1` / `RB` or `Y` / North | `U` |
| Recenter Arena / Restart | `Select` (recenter) · `Start` (tap: recenter, hold: restart) | `R` (recenter) · `Enter` (rematch) |
| Toggle Audio / Controls | — | `M` (mute) · `?` (controls) |

## Verification Scripts

```bash
npx tsc --noEmit   # TypeScript type-check
npm test           # Vitest combat & input unit tests
npm run build      # Production build (tsc && vite build)
```
