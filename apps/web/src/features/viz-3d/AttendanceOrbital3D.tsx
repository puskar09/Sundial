import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import * as THREE from 'three';
import type { StudentSubjectAttendanceItem } from '../../lib/types';
import { useEffectiveReducedMotion } from '../motion-3d/springs';
import './viz-3d.css';

export interface AttendanceOrbital3DProps {
  subjects: StudentSubjectAttendanceItem[];
  threshold: number;
  enabled: boolean;
  reducedMotion?: boolean;
  selectedSubjectId?: string | null;
  onSelectSubject?: (subjectId: string) => void;
  theme: 'light' | 'dark';
}

const MAX_PILLAR_HEIGHT = 2.55;
const MIN_PILLAR_HEIGHT = 0.22;

function normalizeThresholdPct(threshold: number): number {
  if (!Number.isFinite(threshold)) return 75;
  const pct = threshold <= 1 ? threshold * 100 : threshold;
  return Math.min(99, Math.max(1, pct));
}

function bandHex(band: StudentSubjectAttendanceItem['risk_band'], theme: 'light' | 'dark'): number {
  if (band === 'Safe') return theme === 'dark' ? 0x4bc99a : 0x2f9b76;
  if (band === 'Borderline') return theme === 'dark' ? 0xe8b24c : 0xd08926;
  return theme === 'dark' ? 0xe87368 : 0xc95248;
}

function bandEmissiveHex(band: StudentSubjectAttendanceItem['risk_band'], theme: 'light' | 'dark'): number {
  if (band === 'Safe') return theme === 'dark' ? 0x164a38 : 0x0e3b2b;
  if (band === 'Borderline') return theme === 'dark' ? 0x54380c : 0x452d0a;
  return theme === 'dark' ? 0x561b18 : 0x441613;
}

interface PillarEntry {
  subjectId: string;
  angle: number;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
}

export function AttendanceOrbital3D({
  subjects,
  threshold,
  enabled,
  reducedMotion,
  selectedSubjectId,
  onSelectSubject,
  theme,
}: AttendanceOrbital3DProps) {
  const effectiveReduced = useEffectiveReducedMotion(reducedMotion);
  const [webglFailed, setWebglFailed] = useState(false);
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(
    () => subjects[0]?.subject_id ?? null,
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const thresholdPct = normalizeThresholdPct(threshold);
  const activeId = selectedSubjectId ?? internalSelectedId ?? subjects[0]?.subject_id ?? null;
  const activeSubject = useMemo(
    () => subjects.find((s) => s.subject_id === activeId) ?? subjects[0] ?? null,
    [subjects, activeId],
  );

  const selectSubject = useCallback(
    (subjectId: string) => {
      setInternalSelectedId(subjectId);
      onSelectSubject?.(subjectId);
    },
    [onSelectSubject],
  );

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const orbitYawRef = useRef<number>(0.42);
  const targetYawRef = useRef<number | null>(null);
  const velocityRef = useRef<number>(0);
  const draggingRef = useRef<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const pillarsRef = useRef<PillarEntry[]>([]);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const activeIdRef = useRef<string | null>(activeId);
  const hoveredIdRef = useRef<string | null>(hoveredId);
  const selectRef = useRef(selectSubject);

  activeIdRef.current = activeId;
  hoveredIdRef.current = hoveredId;
  selectRef.current = selectSubject;

  const shouldRender3D = enabled && !effectiveReduced && !webglFailed && subjects.length > 0;

  // Gently orbit selected pillar toward the viewer when selected via pill buttons.
  const focusPillarAngle = useCallback((subjectId: string) => {
    const entry = pillarsRef.current.find((p) => p.subjectId === subjectId);
    if (!entry) return;
    // Rotate orbital group so pillar sits in front (+Z axis)
    targetYawRef.current = Math.PI / 2 - entry.angle;
  }, []);

  const rotateBy = useCallback((deltaRad: number) => {
    targetYawRef.current = null;
    orbitYawRef.current += deltaRad;
  }, []);

  const resetOrbit = useCallback(() => {
    targetYawRef.current = 0.42;
    velocityRef.current = 0;
  }, []);

  useEffect(() => {
    if (!shouldRender3D) return;
    const container = viewportRef.current;
    if (!container) return;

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

    const rect = container.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width || 600));
    const height = Math.max(1, Math.floor(rect.height || 350));

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 40);
    camera.position.set(0, 3.25, 6.2);
    camera.lookAt(0, 1.05, 0);
    cameraRef.current = camera;

    // Warm studio lighting
    const hemiLight = new THREE.HemisphereLight(
      theme === 'dark' ? 0xf5eadc : 0xfffaf2,
      theme === 'dark' ? 0x2b2520 : 0xb5a694,
      theme === 'dark' ? 1.15 : 1.35,
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, theme === 'dark' ? 1.35 : 1.15);
    keyLight.position.set(4.5, 7, 5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(theme === 'dark' ? 0x7cb8b0 : 0xe4b882, 0.55);
    rimLight.position.set(-5, 3, -4);
    scene.add(rimLight);

    const orbitalGroup = new THREE.Group();
    orbitalGroup.rotation.y = orbitYawRef.current;
    scene.add(orbitalGroup);

    const disposables: Array<{ dispose: () => void }> = [];
    const orbitRadius = subjects.length <= 4 ? 1.45 : subjects.length <= 6 ? 1.85 : 2.1;

    // Base orbital glass disc & ring
    const baseDiscGeo = new THREE.CircleGeometry(orbitRadius + 0.55, 64);
    const baseDiscMat = new THREE.MeshStandardMaterial({
      color: theme === 'dark' ? 0x2c2724 : 0xe8e0d5,
      transparent: true,
      opacity: theme === 'dark' ? 0.36 : 0.44,
      roughness: 0.55,
      metalness: 0.1,
    });
    const baseDisc = new THREE.Mesh(baseDiscGeo, baseDiscMat);
    baseDisc.rotation.x = -Math.PI / 2;
    baseDisc.position.y = 0;
    orbitalGroup.add(baseDisc);
    disposables.push(baseDiscGeo, baseDiscMat);

    const baseRingGeo = new THREE.TorusGeometry(orbitRadius + 0.55, 0.018, 12, 96);
    const baseRingMat = new THREE.MeshBasicMaterial({
      color: theme === 'dark' ? 0xd8cec0 : 0x6f655a,
      transparent: true,
      opacity: theme === 'dark' ? 0.28 : 0.25,
    });
    const baseRing = new THREE.Mesh(baseRingGeo, baseRingMat);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.01;
    orbitalGroup.add(baseRing);
    disposables.push(baseRingGeo, baseRingMat);

    // Threshold halo ring (75% or configured threshold)
    const thresholdY = (thresholdPct / 100) * MAX_PILLAR_HEIGHT;
    const threshRingGeo = new THREE.TorusGeometry(orbitRadius + 0.42, 0.024, 16, 96);
    const threshRingMat = new THREE.MeshBasicMaterial({
      color: theme === 'dark' ? 0xebb656 : 0xc98322,
      transparent: true,
      opacity: theme === 'dark' ? 0.78 : 0.72,
    });
    const threshRing = new THREE.Mesh(threshRingGeo, threshRingMat);
    threshRing.rotation.x = Math.PI / 2;
    threshRing.position.y = thresholdY;
    orbitalGroup.add(threshRing);
    disposables.push(threshRingGeo, threshRingMat);

    // Subtle translucent threshold plane disc
    const threshPlaneGeo = new THREE.RingGeometry(0.35, orbitRadius + 0.4, 64);
    const threshPlaneMat = new THREE.MeshBasicMaterial({
      color: theme === 'dark' ? 0xebb656 : 0xc98322,
      transparent: true,
      opacity: theme === 'dark' ? 0.08 : 0.07,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const threshPlane = new THREE.Mesh(threshPlaneGeo, threshPlaneMat);
    threshPlane.rotation.x = -Math.PI / 2;
    threshPlane.position.y = thresholdY;
    orbitalGroup.add(threshPlane);
    disposables.push(threshPlaneGeo, threshPlaneMat);

    // Build subject pillars around orbit
    const entries: PillarEntry[] = [];
    const pillarRadius = subjects.length > 7 ? 0.2 : 0.26;
    const sharedHaloGeo = new THREE.TorusGeometry(pillarRadius + 0.11, 0.022, 12, 32);
    disposables.push(sharedHaloGeo);

    subjects.forEach((subject, idx) => {
      const angle = (idx / Math.max(1, subjects.length)) * Math.PI * 2;
      const pct = Math.min(100, Math.max(0, subject.percentage));
      const h = Math.max(MIN_PILLAR_HEIGHT, (pct / 100) * MAX_PILLAR_HEIGHT);

      const x = Math.cos(angle) * orbitRadius;
      const z = Math.sin(angle) * orbitRadius;

      const geo = new THREE.CylinderGeometry(pillarRadius * 0.92, pillarRadius, h, 28, 1, false);
      const mat = new THREE.MeshStandardMaterial({
        color: bandHex(subject.risk_band, theme),
        emissive: bandEmissiveHex(subject.risk_band, theme),
        emissiveIntensity: 0.25,
        roughness: 0.28,
        metalness: 0.18,
        transparent: true,
        opacity: 0.88,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, h / 2 + 0.02, z);
      mesh.userData = { subjectId: subject.subject_id };
      orbitalGroup.add(mesh);
      disposables.push(geo, mat);

      // Base selection beacon ring under each pillar
      const haloMat = new THREE.MeshBasicMaterial({
        color: bandHex(subject.risk_band, theme),
        transparent: true,
        opacity: 0,
      });
      const haloMesh = new THREE.Mesh(sharedHaloGeo, haloMat);
      haloMesh.rotation.x = Math.PI / 2;
      haloMesh.position.set(x, 0.03, z);
      orbitalGroup.add(haloMesh);
      disposables.push(haloMat);

      entries.push({
        subjectId: subject.subject_id,
        angle,
        mesh,
        material: mat,
        haloMesh,
        haloMat,
      });
    });

    pillarsRef.current = entries;

    let rafId = 0;
    let disposed = false;
    let lastTs = performance.now();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (!renderer || disposed) return;
            const r = container.getBoundingClientRect();
            const w = Math.max(1, Math.floor(r.width));
            const h = Math.max(1, Math.floor(r.height));
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
            renderer.setSize(w, h, false);
          })
        : null;
    resizeObserver?.observe(container);

    const tick = (now: number) => {
      if (disposed || document.hidden || !renderer) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (!draggingRef.current) {
        if (targetYawRef.current !== null) {
          // Shortest angular interpolation toward target yaw
          let diff = targetYawRef.current - orbitYawRef.current;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          orbitYawRef.current += diff * Math.min(1, dt * 6);
          if (Math.abs(diff) < 0.004) {
            orbitYawRef.current = targetYawRef.current;
            targetYawRef.current = null;
          }
        } else {
          if (Math.abs(velocityRef.current) > 0.0004) {
            orbitYawRef.current += velocityRef.current;
            velocityRef.current *= Math.pow(0.08, dt);
          } else {
            // Serene ambient studio orbit
            orbitYawRef.current += dt * 0.12;
          }
        }
      }

      orbitalGroup.rotation.y = orbitYawRef.current;

      const selectedNow = activeIdRef.current;
      const hoveredNow = hoveredIdRef.current;
      for (const entry of entries) {
        const isSel = entry.subjectId === selectedNow;
        const isHov = entry.subjectId === hoveredNow;
        const goalScale = isSel ? 1.14 : isHov ? 1.07 : 1.0;
        const nextScale = entry.mesh.scale.x + (goalScale - entry.mesh.scale.x) * Math.min(1, dt * 10);
        entry.mesh.scale.set(nextScale, 1, nextScale);

        const goalEmissive = isSel ? 0.65 : isHov ? 0.45 : 0.2;
        entry.material.emissiveIntensity +=
          (goalEmissive - entry.material.emissiveIntensity) * Math.min(1, dt * 10);
        entry.material.opacity = isSel ? 0.96 : isHov ? 0.92 : 0.84;

        const goalHalo = isSel ? 0.85 : isHov ? 0.45 : 0;
        entry.haloMat.opacity += (goalHalo - entry.haloMat.opacity) * Math.min(1, dt * 10);
      }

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

    document.addEventListener('visibilitychange', handleVisibility);
    if (!document.hidden) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibility);
      resizeObserver?.disconnect();
      pillarsRef.current = [];
      cameraRef.current = null;

      for (const item of disposables) {
        item.dispose();
      }

      if (renderer) {
        const canvas = renderer.domElement;
        try {
          renderer.dispose();
          renderer.forceContextLoss();
        } catch {
          // Ignore already-lost context errors on teardown.
        }
        if (canvas.parentElement === container) {
          container.removeChild(canvas);
        }
      }
    };
  }, [shouldRender3D, subjects, thresholdPct, theme]);

  const raycastSubject = useCallback((clientX: number, clientY: number): string | null => {
    const container = viewportRef.current;
    const camera = cameraRef.current;
    if (!container || !camera || pillarsRef.current.length === 0) return null;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    const hits = raycaster.intersectObjects(
      pillarsRef.current.map((p) => p.mesh),
      false,
    );
    const first = hits[0]?.object;
    const hitId = first?.userData?.subjectId;
    return typeof hitId === 'string' ? hitId : null;
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    targetYawRef.current = null;
    velocityRef.current = 0;
    dragStartRef.current = { x: event.clientX, y: event.clientY, moved: false };
    setDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingRef.current && dragStartRef.current) {
      const dx = event.clientX - dragStartRef.current.x;
      const dy = event.clientY - dragStartRef.current.y;
      if (Math.hypot(dx, dy) > 5) {
        dragStartRef.current.moved = true;
      }
      const delta = dx * 0.008;
      orbitYawRef.current += delta;
      velocityRef.current = delta;
      dragStartRef.current.x = event.clientX;
      dragStartRef.current.y = event.clientY;
      return;
    }

    if (event.pointerType === 'mouse') {
      const hit = raycastSubject(event.clientX, event.clientY);
      setHoveredId((prev) => (prev === hit ? prev : hit));
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    draggingRef.current = false;
    dragStartRef.current = null;
    setDragging(false);

    if (start && !start.moved) {
      const hit = raycastSubject(event.clientX, event.clientY);
      if (hit) {
        selectRef.current(hit);
        focusPillarAngle(hit);
      }
    }
  };

  const handlePointerLeave = () => {
    draggingRef.current = false;
    dragStartRef.current = null;
    setDragging(false);
    setHoveredId(null);
  };

  if (subjects.length === 0) {
    return (
      <div className="v3d-empty" role="status">
        No attendance sessions recorded yet for your subjects.
      </div>
    );
  }

  return (
    <div className="v3d-orbital">
      {shouldRender3D ? (
        <div
          className="v3d-orbital__frame"
          data-attendance-3d="true"
          data-theme={theme}
          aria-label="Interactive 3D Attendance Orbital Health Model"
        >
          <div className="v3d-orbital__top-hud">
            <span className="v3d-orbital__badge">
              <span>{`${Math.round(thresholdPct)}% threshold ring`}</span>
              <span aria-hidden>{'\u00b7'}</span>
              <span>Drag to orbit</span>
            </span>
            <div className="v3d-orbital__controls" role="group" aria-label="3D view controls">
              <button
                type="button"
                className="v3d-orbital__ctrl-btn"
                onClick={() => rotateBy(-0.55)}
                aria-label="Rotate orbital model left"
              >
                {'\u2190'}
              </button>
              <button
                type="button"
                className="v3d-orbital__ctrl-btn"
                onClick={resetOrbit}
                aria-label="Reset 3D view"
              >
                Reset
              </button>
              <button
                type="button"
                className="v3d-orbital__ctrl-btn"
                onClick={() => rotateBy(0.55)}
                aria-label="Rotate orbital model right"
              >
                {'\u2192'}
              </button>
            </div>
          </div>

          <div
            ref={viewportRef}
            className="v3d-orbital__viewport"
            data-dragging={dragging ? 'true' : 'false'}
            data-hovering={hoveredId ? 'true' : 'false'}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerLeave}
            onPointerLeave={handlePointerLeave}
          />

          {activeSubject ? (
            <div className="v3d-orbital__readout" aria-live="polite">
              <div className="v3d-orbital__readout-main">
                <span className="v3d-orbital__readout-code">{activeSubject.subject_code}</span>
                <span className="v3d-orbital__readout-name">{activeSubject.subject_name}</span>
              </div>
              <div className="v3d-orbital__readout-stats">
                <span className="v3d-orbital__pct">{`${Math.round(activeSubject.percentage)}%`}</span>
                <span className="v3d-risk-pill" data-band={activeSubject.risk_band}>
                  {activeSubject.risk_band}
                </span>
                <span className="v3d-orbital__metric">
                  {activeSubject.meets_threshold
                    ? `Safe bunks: ${activeSubject.safe_bunks}`
                    : `Need +${activeSubject.recovery_streak} streak`}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className="v3d-fallback-chart"
          data-attendance-3d-fallback="true"
          data-theme={theme}
          role="region"
          aria-label="Attendance health overview chart"
        >
          <div className="v3d-fallback-chart__head">
            <h3 className="v3d-fallback-chart__title">Attendance Health Overview</h3>
            <span className="v3d-fallback-chart__sub">
              {`Threshold ${Math.round(thresholdPct)}%`}
            </span>
          </div>

          <div className="v3d-fallback-bars">
            <div
              className="v3d-fallback-threshold"
              style={{ bottom: `calc(${thresholdPct * 0.072}rem + 1.85rem)` }}
              aria-hidden="true"
            >
              <span className="v3d-fallback-threshold__tag">{`${Math.round(thresholdPct)}%`}</span>
            </div>

            {subjects.map((subject) => {
              const pct = Math.min(100, Math.max(0, Math.round(subject.percentage)));
              const isSelected = subject.subject_id === activeSubject?.subject_id;
              return (
                <button
                  key={subject.subject_id}
                  type="button"
                  className="v3d-fallback-col"
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={() => selectSubject(subject.subject_id)}
                  aria-pressed={isSelected}
                  aria-label={`${subject.subject_code} ${subject.subject_name}: ${pct}%, ${subject.risk_band}`}
                >
                  <span className="v3d-fallback-col__pct">{`${pct}%`}</span>
                  <span className="v3d-fallback-col__track">
                    <span
                      className="v3d-fallback-col__fill"
                      data-band={subject.risk_band}
                      style={{ height: `${Math.max(8, pct)}%` }}
                    />
                  </span>
                  <span className="v3d-fallback-col__code">{subject.subject_code}</span>
                </button>
              );
            })}
          </div>

          {activeSubject ? (
            <div className="v3d-orbital__readout-stats" aria-live="polite">
              <span className="v3d-orbital__readout-name">{activeSubject.subject_name}</span>
              <span className="v3d-risk-pill" data-band={activeSubject.risk_band}>
                {activeSubject.risk_band}
              </span>
              <span className="v3d-orbital__metric">
                {activeSubject.meets_threshold
                  ? `Safe bunks: ${activeSubject.safe_bunks}`
                  : `Need +${activeSubject.recovery_streak} streak`}
              </span>
            </div>
          ) : null}
        </div>
      )}

      <div className="v3d-orbital__pills" role="tablist" aria-label="Select subject in attendance model">
        {subjects.map((subject) => {
          const isSelected = subject.subject_id === activeSubject?.subject_id;
          return (
            <button
              key={subject.subject_id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className="v3d-orbital__pill"
              data-selected={isSelected ? 'true' : 'false'}
              onClick={() => {
                selectSubject(subject.subject_id);
                if (shouldRender3D) focusPillarAngle(subject.subject_id);
              }}
            >
              <span className="v3d-orbital__pill-dot" data-band={subject.risk_band} aria-hidden="true" />
              <span>{subject.subject_code}</span>
              <span className="v3d-orbital__pill-pct">{`${Math.round(subject.percentage)}%`}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default AttendanceOrbital3D;
