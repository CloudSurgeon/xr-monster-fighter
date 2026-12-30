import * as THREE from 'three';

export interface FresnelMaterialOptions {
  baseHex: number;
  rimHex: number;
  crackHex?: number;
  rimPower?: number;
  rimIntensity?: number;
  emissiveFloor?: number;
}

export interface FresnelUniformValues {
  time: number;
  hitFlash: number;
  damageLevel: number;
  overdrive: number;
  boost: number;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    vLocalPos = position;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uBaseColor;
  uniform vec3 uRimColor;
  uniform vec3 uCrackColor;
  uniform float uRimPower;
  uniform float uRimIntensity;
  uniform float uEmissiveFloor;
  uniform float uTime;
  uniform float uHitFlash;
  uniform float uDamageLevel;
  uniform float uOverdrive;
  uniform float uBoost;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(vViewDir);

    // Bright studio hemisphere lighting with high ambient floor (never dark on Micro-OLED)
    vec3 keyDir = normalize(vec3(0.45, 0.85, 0.65));
    float ndl = clamp(dot(N, keyDir) * 0.5 + 0.5, 0.0, 1.0);
    float lighting = max(uEmissiveFloor, mix(0.62, 1.18, ndl));
    vec3 col = uBaseColor * lighting;

    // Crisp Fresnel silhouette rim glow
    float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), uRimPower);
    float rimMult = uRimIntensity + uBoost * 0.7 + uOverdrive * (0.55 + 0.25 * sin(uTime * 11.0));
    col += uRimColor * fresnel * rimMult;

    // Procedural battle-damage glowing crack network below 40% HP
    if (uDamageLevel > 0.01) {
      vec3 p = vLocalPos * 52.0;
      float w1 = sin(p.x + sin(p.y * 1.45 + p.z * 0.8));
      float w2 = sin(p.y * 1.3 - cos(p.z * 1.6 - p.x * 0.7));
      float ridge = smoothstep(0.90, 0.99, abs(w1 * w2));
      float pulse = 0.75 + 0.25 * sin(uTime * 10.0 + p.y * 0.5);
      col += uCrackColor * ridge * uDamageLevel * pulse * 1.45;
    }

    // Rising Overdrive energy scan wave
    if (uOverdrive > 0.01) {
      float wave = smoothstep(0.65, 1.0, sin(vLocalPos.y * 38.0 - uTime * 14.0));
      col += mix(uRimColor, vec3(1.0, 0.96, 0.72), 0.45) * wave * uOverdrive * 0.62;
    }

    // Telegraph / special energy boost
    col += uRimColor * uBoost * 0.34;

    // Pure-white hit flash override
    col = mix(col, vec3(1.45, 1.45, 1.45), clamp(uHitFlash, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createFresnelArmorMaterial(options: FresnelMaterialOptions): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uBaseColor: { value: new THREE.Color(options.baseHex) },
      uRimColor: { value: new THREE.Color(options.rimHex) },
      uCrackColor: { value: new THREE.Color(options.crackHex ?? options.rimHex) },
      uRimPower: { value: options.rimPower ?? 2.0 },
      uRimIntensity: { value: options.rimIntensity ?? 0.95 },
      uEmissiveFloor: { value: options.emissiveFloor ?? 0.60 },
      uTime: { value: 0 },
      uHitFlash: { value: 0 },
      uDamageLevel: { value: 0 },
      uOverdrive: { value: 0 },
      uBoost: { value: 0 },
    },
  });
}

export function updateFresnelUniforms(
  materials: readonly THREE.ShaderMaterial[],
  values: FresnelUniformValues,
): void {
  for (let i = 0; i < materials.length; i += 1) {
    const u = materials[i].uniforms;
    u.uTime.value = values.time;
    u.uHitFlash.value = values.hitFlash;
    u.uDamageLevel.value = values.damageLevel;
    u.uOverdrive.value = values.overdrive;
    u.uBoost.value = values.boost;
  }
}
