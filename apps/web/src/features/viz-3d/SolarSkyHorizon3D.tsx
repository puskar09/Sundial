import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { useEffectiveReducedMotion } from '../motion-3d/springs';
import './viz-3d.css';

export type SolarMood = 'morning' | 'midday' | 'dusk' | 'night';

export interface SolarSkyHorizon3DProps {
  timeHHMM: string;
  theme: 'light' | 'dark';
  enabled: boolean;
  reducedMotion?: boolean;
}

interface MoodPalette {
  orbCore: string;
  orbRim: string;
  ribbonPrimary: string;
  ribbonSecondary: string;
  alphaLight: number;
  alphaDark: number;
}

const MOOD_PALETTES: Record<SolarMood, MoodPalette> = {
  morning: {
    orbCore: '#f6c373',
    orbRim: '#e58e4c',
    ribbonPrimary: '#e9b27a',
    ribbonSecondary: '#d78c62',
    alphaLight: 0.36,
    alphaDark: 0.54,
  },
  midday: {
    orbCore: '#f4dfaa',
    orbRim: '#78b9b2',
    ribbonPrimary: '#86bfb8',
    ribbonSecondary: '#dec995',
    alphaLight: 0.3,
    alphaDark: 0.48,
  },
  dusk: {
    orbCore: '#ec9c64',
    orbRim: '#c86049',
    ribbonPrimary: '#d77858',
    ribbonSecondary: '#b8685c',
    alphaLight: 0.36,
    alphaDark: 0.56,
  },
  night: {
    orbCore: '#cbd7f6',
    orbRim: '#6d7fc2',
    ribbonPrimary: '#5869a6',
    ribbonSecondary: '#3f5080',
    alphaLight: 0.24,
    alphaDark: 0.52,
  },
};

function parseMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 10 * 60 + 42;
  return ((h % 24) + 24) % 24 * 60 + Math.min(59, Math.max(0, m));
}

/**
 * Resolves campus time-of-day mood:
 * - 06:00-11:29 morning (sunrise amber)
 * - 11:30-15:29 midday (sunlit ivory-teal)
 * - 15:30-18:59 dusk (terracotta dusk)
 * - 19:00-05:59 night (calm obsidian-indigo)
 */
export function resolveSolarMood(timeHHMM: string): SolarMood {
  const mins = parseMinutes(timeHHMM);
  if (mins >= 360 && mins <= 689) return 'morning';
  if (mins >= 690 && mins <= 929) return 'midday';
  if (mins >= 930 && mins <= 1139) return 'dusk';
  return 'night';
}

function resolveOrbTargetPosition(timeHHMM: string): { x: number; y: number } {
  const mins = parseMinutes(timeHHMM);
  // Daytime arc 06:00..19:00 sweeps smoothly left-to-right across the upper horizon; night rests softly top-right.
  if (mins >= 360 && mins <= 1140) {
    const t = (mins - 360) / (1140 - 360);
    const x = -3.4 + t * 6.8;
    const y = 1.05 + Math.sin(t * Math.PI) * 1.15;
    return { x, y };
  }
  return { x: 2.5, y: 1.8 };
}

const ORB_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ORB_FRAG = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uRim;
  uniform float uAlpha;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 1.8);
    vec3 col = mix(uCore, uRim, fresnel * 0.85);
    float edgeSoft = smoothstep(0.02, 0.58, ndotv);
    gl_FragColor = vec4(col, edgeSoft * uAlpha);
  }
`;

const HALO_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const HALO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  varying vec2 vUv;
  void main() {
    float d = length(vUv - vec2(0.5)) * 2.0;
    float glow = pow(clamp(1.0 - d, 0.0, 1.0), 2.3);
    gl_FragColor = vec4(uColor, glow * uAlpha);
  }
`;

const RIBBON_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uAmp;
  varying vec2 vUv;
  varying float vWave;
  void main() {
    vUv = uv;
    vec3 pos = position;
    float w1 = sin(pos.x * 0.42 + uTime * uSpeed) * uAmp;
    float w2 = cos(pos.x * 0.25 - uTime * (uSpeed * 0.7) + pos.y * 0.5) * (uAmp * 0.65);
    pos.y += w1 + w2;
    pos.z += sin(pos.x * 0.3 + uTime * (uSpeed * 0.6)) * 0.25;
    vWave = (w1 + w2);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const RIBBON_FRAG = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uAlpha;
  varying vec2 vUv;
  varying float vWave;
  void main() {
    float horizFade = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
    float vertFade = sin(vUv.y * 3.14159265);
    vertFade = pow(clamp(vertFade, 0.0, 1.0), 1.6);
    vec3 col = mix(uColorA, uColorB, clamp(vUv.x * 0.8 + vWave * 0.45, 0.0, 1.0));
    gl_FragColor = vec4(col, horizFade * vertFade * uAlpha);
  }
`;

interface LiveTargets {
  mood: SolarMood;
  theme: 'light' | 'dark';
  orbX: number;
  orbY: number;
}

export function SolarSkyHorizon3D({ timeHHMM, theme, enabled, reducedMotion }: SolarSkyHorizon3DProps) {
  const effectiveReduced = useEffectiveReducedMotion(reducedMotion);
  const [webglFailed, setWebglFailed] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);

  const mood = resolveSolarMood(timeHHMM);
  const orbTarget = resolveOrbTargetPosition(timeHHMM);

  const targetsRef = useRef<LiveTargets>({
    mood,
    theme,
    orbX: orbTarget.x,
    orbY: orbTarget.y,
  });
  targetsRef.current = { mood, theme, orbX: orbTarget.x, orbY: orbTarget.y };

  const shouldRenderWebGL = enabled && !effectiveReduced && !webglFailed;

  useEffect(() => {
    if (!shouldRenderWebGL) return;
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
      });
      if (!renderer.getContext()) {
        renderer.dispose();
        setWebglFailed(true);
        return;
      }
    } catch {
      setWebglFailed(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.domElement.className = 'v3d-solar-canvas';
    renderer.domElement.setAttribute('aria-hidden', 'true');
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 40);
    camera.position.set(0, 0, 8.2);

    const initialPalette = MOOD_PALETTES[targetsRef.current.mood];
    const currentCore = new THREE.Color(initialPalette.orbCore);
    const currentRim = new THREE.Color(initialPalette.orbRim);
    const currentRibA = new THREE.Color(initialPalette.ribbonPrimary);
    const currentRibB = new THREE.Color(initialPalette.ribbonSecondary);

    const goalCore = currentCore.clone();
    const goalRim = currentRim.clone();
    const goalRibA = currentRibA.clone();
    const goalRibB = currentRibB.clone();

    const initialAlpha =
      targetsRef.current.theme === 'dark' ? initialPalette.alphaDark : initialPalette.alphaLight;

    // Glowing solar/lunar orb
    const orbGeo = new THREE.SphereGeometry(0.92, 32, 32);
    const orbMat = new THREE.ShaderMaterial({
      vertexShader: ORB_VERT,
      fragmentShader: ORB_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uCore: { value: currentCore.clone() },
        uRim: { value: currentRim.clone() },
        uAlpha: { value: initialAlpha * 0.92 },
      },
    });
    const orbMesh = new THREE.Mesh(orbGeo, orbMat);
    orbMesh.position.set(targetsRef.current.orbX, targetsRef.current.orbY, -1.2);
    scene.add(orbMesh);

    // Soft atmospheric halo behind orb
    const haloGeo = new THREE.PlaneGeometry(6.2, 6.2);
    const haloMat = new THREE.ShaderMaterial({
      vertexShader: HALO_VERT,
      fragmentShader: HALO_FRAG,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColor: { value: currentRim.clone() },
        uAlpha: { value: initialAlpha * 0.72 },
      },
    });
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    haloMesh.position.set(targetsRef.current.orbX, targetsRef.current.orbY, -1.6);
    scene.add(haloMesh);

    // Primary drifting horizon atmospheric ribbon
    const ribbonGeoA = new THREE.PlaneGeometry(18, 4.6, 48, 12);
    const ribbonMatA = new THREE.ShaderMaterial({
      vertexShader: RIBBON_VERT,
      fragmentShader: RIBBON_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uSpeed: { value: 0.24 },
        uAmp: { value: 0.42 },
        uColorA: { value: currentRibA.clone() },
        uColorB: { value: currentRibB.clone() },
        uAlpha: { value: initialAlpha * 0.62 },
      },
    });
    const ribbonMeshA = new THREE.Mesh(ribbonGeoA, ribbonMatA);
    ribbonMeshA.position.set(0, -1.75, -2.4);
    ribbonMeshA.rotation.x = -0.18;
    scene.add(ribbonMeshA);

    // Secondary distant veil for subtle depth parallax
    const ribbonGeoB = new THREE.PlaneGeometry(21, 3.8, 36, 10);
    const ribbonMatB = new THREE.ShaderMaterial({
      vertexShader: RIBBON_VERT,
      fragmentShader: RIBBON_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 2.1 },
        uSpeed: { value: 0.16 },
        uAmp: { value: 0.34 },
        uColorA: { value: currentRibB.clone() },
        uColorB: { value: currentCore.clone() },
        uAlpha: { value: initialAlpha * 0.42 },
      },
    });
    const ribbonMeshB = new THREE.Mesh(ribbonGeoB, ribbonMatB);
    ribbonMeshB.position.set(0, -0.5, -3.6);
    ribbonMeshB.rotation.x = -0.08;
    scene.add(ribbonMeshB);

    let rafId = 0;
    let disposed = false;
    let lastTs = performance.now();
    let elapsed = 0;

    const handleResize = () => {
      if (!renderer || disposed) return;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
    };

    const tick = (now: number) => {
      if (disposed || document.hidden || !renderer) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      elapsed += dt;

      const t = targetsRef.current;
      const pal = MOOD_PALETTES[t.mood];
      const lerpAlpha = Math.min(1, dt * 2.4);

      goalCore.set(pal.orbCore);
      goalRim.set(pal.orbRim);
      goalRibA.set(pal.ribbonPrimary);
      goalRibB.set(pal.ribbonSecondary);

      currentCore.lerp(goalCore, lerpAlpha);
      currentRim.lerp(goalRim, lerpAlpha);
      currentRibA.lerp(goalRibA, lerpAlpha);
      currentRibB.lerp(goalRibB, lerpAlpha);

      const targetBaseAlpha = t.theme === 'dark' ? pal.alphaDark : pal.alphaLight;

      orbMesh.position.x += (t.orbX - orbMesh.position.x) * lerpAlpha;
      orbMesh.position.y += (t.orbY + Math.sin(elapsed * 0.45) * 0.08 - orbMesh.position.y) * lerpAlpha;
      haloMesh.position.x = orbMesh.position.x;
      haloMesh.position.y = orbMesh.position.y;

      const breath = 1 + Math.sin(elapsed * 0.55) * 0.03;
      haloMesh.scale.set(breath, breath, 1);

      const orbUniforms = orbMat.uniforms as {
        uCore: { value: THREE.Color };
        uRim: { value: THREE.Color };
        uAlpha: { value: number };
      };
      orbUniforms.uCore.value.copy(currentCore);
      orbUniforms.uRim.value.copy(currentRim);
      orbUniforms.uAlpha.value += (targetBaseAlpha * 0.92 - orbUniforms.uAlpha.value) * lerpAlpha;

      const haloUniforms = haloMat.uniforms as {
        uColor: { value: THREE.Color };
        uAlpha: { value: number };
      };
      haloUniforms.uColor.value.copy(currentRim);
      haloUniforms.uAlpha.value += (targetBaseAlpha * 0.72 - haloUniforms.uAlpha.value) * lerpAlpha;

      const ribAUniforms = ribbonMatA.uniforms as {
        uTime: { value: number };
        uColorA: { value: THREE.Color };
        uColorB: { value: THREE.Color };
        uAlpha: { value: number };
      };
      ribAUniforms.uTime.value = elapsed;
      ribAUniforms.uColorA.value.copy(currentRibA);
      ribAUniforms.uColorB.value.copy(currentRibB);
      ribAUniforms.uAlpha.value += (targetBaseAlpha * 0.62 - ribAUniforms.uAlpha.value) * lerpAlpha;

      const ribBUniforms = ribbonMatB.uniforms as {
        uTime: { value: number };
        uColorA: { value: THREE.Color };
        uColorB: { value: THREE.Color };
        uAlpha: { value: number };
      };
      ribBUniforms.uTime.value = elapsed + 2.1;
      ribBUniforms.uColorA.value.copy(currentRibB);
      ribBUniforms.uColorB.value.copy(currentCore);
      ribBUniforms.uAlpha.value += (targetBaseAlpha * 0.42 - ribBUniforms.uAlpha.value) * lerpAlpha;

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (disposed) return;
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        lastTs = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    window.addEventListener('resize', handleResize, { passive: true });
    document.addEventListener('visibilitychange', handleVisibility);

    if (!document.hidden) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibility);

      orbGeo.dispose();
      orbMat.dispose();
      haloGeo.dispose();
      haloMat.dispose();
      ribbonGeoA.dispose();
      ribbonMatA.dispose();
      ribbonGeoB.dispose();
      ribbonMatB.dispose();

      if (renderer) {
        const canvas = renderer.domElement;
        try {
          renderer.dispose();
          renderer.forceContextLoss();
        } catch {
          // Ignore teardown errors when context was already lost.
        }
        if (canvas.parentElement === host) {
          host.removeChild(canvas);
        }
      }
    };
  }, [shouldRenderWebGL]);

  if (!shouldRenderWebGL) {
    return (
      <div
        className="v3d-solar-fallback"
        data-solar-fallback="true"
        data-solar-mood={mood}
        data-theme={theme}
        aria-hidden="true"
      />
    );
  }

  return (
    <div
      ref={hostRef}
      className="v3d-solar-layer"
      data-solar-3d="true"
      data-solar-mood={mood}
      data-theme={theme}
      aria-hidden="true"
    />
  );
}

export default SolarSkyHorizon3D;
