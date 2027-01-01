import * as THREE from 'three';

export const MAX_ARENA_RIPPLES = 4;

export interface ArenaRippleState {
  x: number;
  z: number;
  age: number;
  maxRadius: number;
  color: THREE.Color;
  active: boolean;
}

export function createInitialArenaRipples(): ArenaRippleState[] {
  return Array.from({ length: MAX_ARENA_RIPPLES }, () => ({
    x: 0,
    z: 0,
    age: 99,
    maxRadius: 0.5,
    color: new THREE.Color(0x00f5ff),
    active: false,
  }));
}

export function pushArenaRipple(
  ripples: ArenaRippleState[],
  cursor: number,
  x: number,
  z: number,
  colorHex: number,
  maxRadius: number = 0.56,
): number {
  const count = Math.min(MAX_ARENA_RIPPLES, ripples.length);
  if (count === 0) return 0;
  const idx = cursor % count;
  const r = ripples[idx];
  r.x = x;
  r.z = z;
  r.age = 0;
  r.maxRadius = Math.max(0.18, maxRadius);
  r.color.setHex(colorHex);
  r.active = true;
  return (idx + 1) % count;
}

let dummyWhiteTexture: THREE.DataTexture | null = null;

export function getDummyWhiteTexture(): THREE.DataTexture {
  if (dummyWhiteTexture) return dummyWhiteTexture;
  const data = new Uint8Array([255, 255, 255, 255]);
  dummyWhiteTexture = new THREE.DataTexture(data, 1, 1);
  dummyWhiteTexture.needsUpdate = true;
  return dummyWhiteTexture;
}

const FLOOR_VERT = /* glsl */ `
  varying vec2 vLocalXZ;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    // CircleGeometry rotated -PI/2 around X puts world/local XZ directly on (position.x, position.z)
    vLocalXZ = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FLOOR_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uThemeId;
  uniform float uOpacity;
  uniform vec3 uPrimaryColor;
  uniform vec3 uSecondaryColor;
  uniform vec3 uTintColor;
  uniform vec2 uPlayerPos;
  uniform vec3 uPlayerColor;
  uniform vec2 uAiPos;
  uniform vec3 uAiColor;
  uniform vec4 uRipplePosAge[4];
  uniform vec3 uRippleColor[4];
  uniform sampler2D uCustomTex;
  uniform float uUseCustomTex;

  varying vec2 vLocalXZ;
  varying vec2 vUv;

  // Crisp analytic hex lattice distance
  float hexEdge(vec2 p) {
    p = abs(p);
    float c = dot(p, normalize(vec2(1.0, 1.7320508)));
    return max(c, p.x);
  }

  float hexGrid(vec2 p, float scale) {
    p *= scale;
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(p, r) - h;
    vec2 b = mod(p - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    float d = 0.5 - hexEdge(gv);
    return 1.0 - smoothstep(0.025, 0.085, d);
  }

  void main() {
    float radius = 0.60;
    float rNorm = length(vLocalXZ) / radius;
    if (rNorm > 1.0) discard;

    float ang = atan(vLocalXZ.y, vLocalXZ.x);

    // Subtle radial luminous floor wash (never black so Micro-OLED stays see-through)
    float wash = mix(0.24, 0.09, smoothstep(0.0, 0.72, rNorm)) + smoothstep(0.76, 0.96, rNorm) * 0.24;
    vec3 col = mix(uTintColor, uPrimaryColor, 0.45) * wash;

    // Analytic crisp hex lattice
    float hex = hexGrid(vLocalXZ, 10.5);
    float hexMask = 1.0 - smoothstep(0.86, 0.96, rNorm);
    col += mix(uPrimaryColor, uTintColor, 0.35) * hex * 0.28 * hexMask;

    // Optional drop-in Gemini seamless floor texture overlay
    if (uUseCustomTex > 0.5) {
      vec3 customSample = texture2D(uCustomTex, vLocalXZ * 1.45 + 0.5 + vec2(uTime * 0.015, 0.0)).rgb;
      col += customSample * uTintColor * 0.52 * hexMask;
    }

    // Concentric precision range rings + center octagon duel crest
    float ring1 = 1.0 - smoothstep(0.004, 0.014, abs(rNorm - 0.32));
    float ring2 = 1.0 - smoothstep(0.004, 0.014, abs(rNorm - 0.62));
    float ring3 = 1.0 - smoothstep(0.004, 0.014, abs(rNorm - 0.84));
    float outerRing = 1.0 - smoothstep(0.008, 0.024, abs(rNorm - 0.94));
    col += vec3(0.82, 0.98, 1.0) * ring1 * 0.48;
    col += uPrimaryColor * ring2 * 0.42;
    col += mix(uPrimaryColor, uSecondaryColor, 0.5) * ring3 * 0.38;
    col += mix(uPrimaryColor, vec3(1.0), 0.32) * outerRing * 0.92;

    // Player (left) & Opponent (right) side duel arcs
    float arcBand = 1.0 - smoothstep(0.012, 0.032, abs(rNorm - 0.895));
    float leftArc = smoothstep(0.18, 0.42, -cos(ang));
    float rightArc = smoothstep(0.18, 0.42, cos(ang));
    col += uPlayerColor * arcBand * leftArc * 0.68;
    col += uAiColor * arcBand * rightArc * 0.68;

    // Radial alignment ticks around outer ring
    float tickAng = abs(sin(ang * 24.0));
    float tickMask = smoothstep(0.92, 0.99, tickAng) * smoothstep(0.85, 0.88, rNorm) * (1.0 - smoothstep(0.92, 0.94, rNorm));
    col += vec3(0.88, 0.98, 1.0) * tickMask * 0.55;

    // Center duel split line (dashed)
    float splitLine = (1.0 - smoothstep(0.003, 0.01, abs(vLocalXZ.x))) * step(0.18, abs(vLocalXZ.y)) * step(abs(vLocalXZ.y), 0.49);
    float dashes = step(0.45, fract(vLocalXZ.y * 10.0));
    col += vec3(0.88, 0.98, 1.0) * splitLine * dashes * 0.36;

    // Center glowing core octagon dot
    float coreDot = (1.0 - smoothstep(0.025, 0.085, rNorm)) * (0.75 + 0.25 * sin(uTime * 3.0));
    col += mix(uPrimaryColor, vec3(1.0), 0.5) * coreDot * 0.48;

    // Animated theme signatures
    if (uThemeId < 0.5) {
      // AURA Deck: subtle rotating radar sweep beam
      float sweep = pow(max(0.0, cos(ang - uTime * 0.85)), 18.0);
      col += uPrimaryColor * sweep * 0.22 * hexMask;
    } else if (uThemeId < 1.5) {
      // Storm Deck: crackling high-voltage electric arc filaments
      float arcNoise = abs(sin(vLocalXZ.x * 24.0 + uTime * 5.2 + sin(vLocalXZ.y * 18.0 - uTime * 4.0)));
      float bolt = smoothstep(0.955, 0.995, arcNoise) * (0.65 + 0.35 * sin(uTime * 19.0));
      col += mix(vec3(0.45, 0.82, 1.0), vec3(1.0, 0.94, 0.42), 0.45) * bolt * 0.72 * hexMask;
    } else if (uThemeId < 2.5) {
      // Magma Caldera: flowing molten fissures pulsing beneath the grid
      float vein = sin(vLocalXZ.x * 13.0 + sin(vLocalXZ.y * 11.0 + uTime * 0.9)) * cos(vLocalXZ.y * 14.0 - uTime * 0.65);
      float lava = smoothstep(0.72, 0.98, abs(vein));
      col += mix(vec3(1.0, 0.32, 0.08), vec3(1.0, 0.85, 0.22), lava) * lava * 0.58 * hexMask;
    } else {
      // Prism Nexus: iridescent crystalline caustics
      float caust1 = sin(vLocalXZ.x * 16.0 + uTime * 1.4) + cos(vLocalXZ.y * 15.0 - uTime * 1.2);
      float caust2 = sin((vLocalXZ.x + vLocalXZ.y) * 14.0 - uTime * 1.7);
      float shimmer = smoothstep(1.25, 2.1, abs(caust1 * 0.65 + caust2 * 0.55));
      vec3 irid = mix(vec3(0.16, 1.0, 0.64), vec3(0.90, 0.35, 1.0), 0.5 + 0.5 * sin(uTime * 1.2 + rNorm * 5.0));
      col += irid * shimmer * 0.52 * hexMask;
    }

    // Dynamic contact glow pools grounding both fighters on the tabletop
    float dP = length(vLocalXZ - uPlayerPos);
    float dA = length(vLocalXZ - uAiPos);
    float pPool = exp(-dP * dP * 38.0);
    float aPool = exp(-dA * dA * 38.0);
    col += uPlayerColor * pPool * (0.65 + hex * 0.85);
    col += uAiColor * aPool * (0.65 + hex * 0.85);

    // 4 real-time expanding impact shockwave ripples (constant unrolled loop for WebGL1/2)
    for (int i = 0; i < 4; i++) {
      vec4 rp = uRipplePosAge[i];
      float age = rp.z;
      float maxR = max(0.12, rp.w);
      if (age >= 0.0 && age < 0.72) {
        float t = age / 0.72;
        float waveR = t * maxR;
        float dist = length(vLocalXZ - rp.xy);
        float ring = 1.0 - smoothstep(0.0, 0.055, abs(dist - waveR));
        float fade = (1.0 - t) * (1.0 - t);
        col += uRippleColor[i] * ring * fade * (1.15 + hex * 0.9);
      }
    }

    float edgeFade = 1.0 - smoothstep(0.94, 1.0, rNorm);
    float alpha = clamp(max(max(col.r, col.g), col.b) * uOpacity * 1.35, 0.0, 0.95) * edgeFade;
    gl_FragColor = vec4(col * edgeFade, alpha);
  }
`;

export function createArenaFloorMaterial(): THREE.ShaderMaterial {
  const dummyTex = getDummyWhiteTexture();
  return new THREE.ShaderMaterial({
    vertexShader: FLOOR_VERT,
    fragmentShader: FLOOR_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uThemeId: { value: 0 },
      uOpacity: { value: 0.78 },
      uPrimaryColor: { value: new THREE.Color(0x00f5ff) },
      uSecondaryColor: { value: new THREE.Color(0xff4b66) },
      uTintColor: { value: new THREE.Color(0xffffff) },
      uPlayerPos: { value: new THREE.Vector2(-0.32, 0) },
      uPlayerColor: { value: new THREE.Color(0x00f5ff) },
      uAiPos: { value: new THREE.Vector2(0.32, 0) },
      uAiColor: { value: new THREE.Color(0xff4b66) },
      uRipplePosAge: {
        value: [
          new THREE.Vector4(0, 0, 99, 0.5),
          new THREE.Vector4(0, 0, 99, 0.5),
          new THREE.Vector4(0, 0, 99, 0.5),
          new THREE.Vector4(0, 0, 99, 0.5),
        ],
      },
      uRippleColor: {
        value: [
          new THREE.Color(0x00f5ff),
          new THREE.Color(0x00f5ff),
          new THREE.Color(0x00f5ff),
          new THREE.Color(0x00f5ff),
        ],
      },
      uCustomTex: { value: dummyTex },
      uUseCustomTex: { value: 0 },
    },
  });
}

const CONE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CONE_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    float vertical = smoothstep(0.0, 0.85, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y) * 0.45);
    float scan = 0.7 + 0.3 * sin(vUv.y * 42.0 - uTime * 3.6);
    float streak = 0.65 + 0.35 * sin(vUv.x * 37.699 + uTime * 0.6);
    float alpha = vertical * scan * streak * 0.20;
    gl_FragColor = vec4(uColor * (0.9 + scan * 0.35), alpha);
  }
`;

export function createProjectorConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CONE_VERT,
    fragmentShader: CONE_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x00f5ff) },
    },
  });
}
