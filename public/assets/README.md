# Drop-In Asset Pipeline (`public/assets/`)

AURA Arena runs at full fidelity out of the box using procedural holographic portraits, sculpted layered 3D monster rigs, GLSL arena shaders, and spatialized Web Audio synths. Any custom assets you generate with **Gemini** (or image-to-3D tools like Meshy/Tripo/Rodin) can be dropped into these folders and registered in `manifest.json` — the game loads them automatically with zero code changes.

## Directory Layout

```text
public/assets/
  manifest.json          # Register only the files you actually add (prevents 404s)
  portraits/             # 1:1 square character portraits (PNG/WebP)
  models/                # Rigged/static GLTF binary models (.glb)
  textures/              # Seamless white/neon textures on pure #000000 black
  audio/                 # Short announcer voice clips (MP3/OGG/WAV)
```

## `manifest.json` Schema & Supported Keys

Only list files that exist on disk. Leave unused sections as `{}`:

```json
{
  "portraits": {
    "volt-lynx": "/assets/portraits/volt-lynx.png",
    "magma-rex": "/assets/portraits/magma-rex.png",
    "aegis-golem": "/assets/portraits/aegis-golem.png",
    "zephyr-mantis": "/assets/portraits/zephyr-mantis.png",
    "chrono-titan": "/assets/portraits/chrono-titan.png"
  },
  "models": {
    "volt-lynx": "/assets/models/volt-lynx.glb",
    "magma-rex": "/assets/models/magma-rex.glb",
    "aegis-golem": "/assets/models/aegis-golem.glb",
    "zephyr-mantis": "/assets/models/zephyr-mantis.glb",
    "chrono-titan": "/assets/models/chrono-titan.glb"
  },
  "textures": {
    "arenaHex": "/assets/textures/arena-hex.png",
    "arenaMagma": "/assets/textures/arena-magma.png",
    "slashArc": "/assets/textures/slash-arc.png",
    "impactCrack": "/assets/textures/impact-crack.png"
  },
  "audio": {
    "round1": "/assets/audio/round1.mp3",
    "round2": "/assets/audio/round2.mp3",
    "finalRound": "/assets/audio/final-round.mp3",
    "fight": "/assets/audio/fight.mp3",
    "parry": "/assets/audio/parry.mp3",
    "guardBreak": "/assets/audio/guard-break.mp3",
    "clash": "/assets/audio/clash.mp3",
    "overdrive": "/assets/audio/overdrive.mp3",
    "ko": "/assets/audio/ko.mp3",
    "victory": "/assets/audio/victory.mp3",
    "bossIntro": "/assets/audio/boss-intro.mp3"
  }
}
```

### Automatic `.glb` Normalization & Animation Mapping
- Models are automatically scaled to tabletop height (`0.30m × fighter scale`), grounded at `y = 0`, centered on X/Z, and brightened with metallic reflections so dark materials never turn transparent on Micro-OLED lenses.
- Animation clips are auto-matched by lowercase keyword: `idle`, `run`/`walk`, `light`/`attack`/`slash`, `heavy`/`slam`, `special`/`cast`, `block`/`guard`, `hit`/`hurt`, `ko`/`death`, `victory`/`win`.

---

## Ready-to-Paste Gemini Prompts

### 1. Fighter Portraits (1:1, Title + VS Splash + Floating 3D AR HUD)
> Create a square 1:1 stylized sci-fi fighting game character portrait of **Volt-Lynx**, an agile cybernetic holographic panther-beast with metallic pearl-silver and electric-cyan armor plates, glowing neon-blue plasma claws, and luminescent visor eyes. High-contrast saturated colors, crisp rim lighting, dramatic bust framing centered on a pure solid black `#000000` background (no text, no border, no dark muddy shadows — optimized for optical see-through AR Micro-OLED display).

Swap character descriptions for the rest of the roster:
- **Magma-Rex**: heavy crimson/molten-orange armored T-Rex tyrant brute with twin volcanic dorsal vents and curved horns.
- **Aegis-Golem**: emerald-green and gold crystalline sentinel with hexagonal floating pauldrons and prism crown.
- **Zephyr-Mantis**: acid-lime and teal cyber-mantis assassin with compound glowing visor eyes and curved plasma scythes.
- **Chrono-Titan**: colossal violet and bright gold crowned kaiju apex boss with floating astrolabe halo rings.

### 2. Turnaround Sheet (Feed into Image-to-3D → `.glb`)
> Create a clean 3D character modeling turnaround sheet (Front view, Side view, Back view, neutral A-pose) of **Volt-Lynx**, a stylized mid-poly cyber-mecha beast fighter with chunky readable silhouette, layered pearl-white and electric-cyan armor shells, glowing energy core in the chest, and plasma blade forearms. Studio lighting on a flat solid medium-gray background, no text, no props, clean anatomy suitable for 3D mesh generation and Mixamo rigging.

### 3. Additive VFX & Floor Textures (Pure `#000000` Black Background)
- **`arenaHex` / `arenaMagma`:**
  > Generate a seamless tileable 1024×1024 sci-fi glowing cyan hexagonal circuit lattice texture (or glowing orange molten lava veins for Magma Caldera) on a pure `#000000` black background. High contrast, razor crisp, no text, suitable for additive blending in Three.js.
- **`slashArc`:**
  > Generate a 1024×1024 game VFX texture of a fierce curved electric-white and cyan anime plasma slash arc with jagged trailing sparks, isolated on a pure `#000000` black background with soft feathered edges suitable for additive shader blending in Three.js. No text, no watermark.
- **`impactCrack`:**
  > Generate a 512×512 radial glowing white shattered energy crack impact decal centered on a pure `#000000` black background, crisp jagged fractures fading outward, no text.

### 4. Arcade Announcer Voice Clips (Gemini Speech / Google AI Studio TTS)

Generate crisp, dry announcer lines with zero background music or heavy reverb so AURA Arena's adaptive synth soundtrack and spatialized Web Audio mix cleanly:

> Act as a high-energy, booming sci-fi arcade fighting-game ring announcer (think classic futuristic cyber-arena tournament). Deliver **dry, crisp studio vocal audio only** — no background music, no crowd noise, no heavy reverb or echo, and zero filler words before or after each line. Keep every callout punchy (under 1.5 seconds each), confident, and crystal clear with strong consonant projection.
>
> Record the following 11 lines as separate clean clips (or in a single take with at least 1.5 seconds of pure silence between lines so I can slice them cleanly):
> 1. `round1.mp3` — "Round One!"
> 2. `round2.mp3` — "Round Two!"
> 3. `final-round.mp3` — "Final Round!"
> 4. `fight.mp3` — "Fight!"
> 5. `parry.mp3` — "Perfect Parry!"
> 6. `guard-break.mp3` — "Guard Break!"
> 7. `clash.mp3` — "Spark Clash!"
> 8. `overdrive.mp3` — "Overdrive!"
> 9. `ko.mp3` — "K.O.!"
> 10. `victory.mp3` — "Victory!"
> 11. `boss-intro.mp3` — "Warning! Chrono-Titan!"

**Tip:** Save clips as `.mp3`, `.ogg`, or `.wav` inside `public/assets/audio/` and register the ones you add under `"audio"` in `public/assets/manifest.json` using the exact keys (`round1`, `round2`, `finalRound`, `fight`, `parry`, `guardBreak`, `clash`, `overdrive`, `ko`, `victory`, `bossIntro`). If a single clip has 1.5s pauses, slice it in Audacity or `ffmpeg` before registering.

### 5. Fighter Lore, Rival Intros & Victory Quotes

Paste this prompt into Gemini to generate cohesive codex bios, fighting-style blurbs, rival matchup intros, boss taunts, and victory lines grounded in AURA Arena's exact 5 fighters and 4 AR stages:

> You are the lead narrative designer for **AURA Arena**, a mixed-reality holographic monster fighting game projected onto tabletops and living-room floors through optical see-through AR glasses (**XREAL AURA**). Write punchy, stylized sci-fi arcade lore for the complete roster and arena stages.
>
> **Roster (use exact names, titles, and signature specials):**
> 1. **VOLT-LYNX** — *Cyber-Beast* (Electric Cyan / Blue, fast agile striker, Special: `PLASMA BLINK BARRAGE`)
> 2. **MAGMA-REX** — *Armored Brute* (Crimson / Molten Orange, heavy powerhouse, Special: `MAGMA GEYSER WAVE`)
> 3. **AEGIS-GOLEM** — *Crystal Titan* (Emerald / Gold, wide-parry crystalline tank, Special: `PRISM CITADEL NOVA`)
> 4. **ZEPHYR-MANTIS** — *Cyber-Mantis* (Acid-Lime / Teal, long-reach high-mobility duelist, Special: `CYCLONE VORTEX`)
> 5. **CHRONO-TITAN** — *Kaiju Apex Boss* (Violet / Bright Gold, towering 2-phase armored boss with Phase 2 Enrage & shrinking ring, Special: `CHRONO NOVA PULSE`)
>
> **AR Stages (use exact names & mechanics):**
> - **AURA Deck** — Classic holographic duel ring (wall-splat pylons)
> - **Storm Deck** — High-voltage perimeter pylons (shock stun)
> - **Magma Caldera** — Volcanic vent ring (erupting floor vents)
> - **Prism Nexus** — Crystal energy core (spawned HP shield & special orbs)
>
> **For each of the 5 fighters, output:**
> - **Codex Bio** (2–3 vivid sentences suited to a sleek AR hologram card)
> - **Fighting Style Tagline** (≤ 8 words)
> - **Pre-Fight Intro Quote** (1 punchy sentence)
> - **Rival Intro Callouts** (1 line each for 2 key rivalries, plus a special line when facing **CHRONO-TITAN** — and for **CHRONO-TITAN**, include a **Phase 2 Enrage** line)
> - **Victory Quote** (1 sharp arcade line)
>
> **Also output:** a 1-sentence lore blurb for each of the 4 AR stages.
>
> **Format:** Provide both (a) a clean readable Markdown codex and (b) a single valid JSON block keyed by `fighters` (`volt-lynx`, `magma-rex`, `aegis-golem`, `zephyr-mantis`, `chrono-titan`) and `stages` (`cyber-deck`, `storm-deck`, `magma-caldera`, `prism-nexus`) so it can drop directly into the game later.
