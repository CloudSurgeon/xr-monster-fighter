import * as THREE from 'three';
import { ARENA_DEFAULT_DISTANCE, ARENA_DEFAULT_HEIGHT, ARENA_RADIUS } from '../game/types';
import { clampArenaScale } from './Arena';
import type { Arena } from './Arena';

interface AnchorCapableHitResult extends XRHitTestResult {
  createAnchor?: () => Promise<XRAnchor>;
}

export interface PlacementStatus {
  active: boolean;
  hitTestAvailable: boolean;
  hasValidHit: boolean;
  hasAnchor: boolean;
  scale: number;
}

export class PlacementController {
  public readonly reticle = new THREE.Group();
  private readonly outerRingMat: THREE.MeshBasicMaterial;
  private readonly ghostRingMat: THREE.MeshBasicMaterial;
  private readonly ghostRing: THREE.Mesh;

  private active = false;
  private hitTestAvailable = false;
  private hasValidHit = false;
  private hitTestSource: XRHitTestSource | null = null;
  private latestHitResult: AnchorCapableHitResult | null = null;
  private activeAnchor: XRAnchor | null = null;

  private previewScale = 1.0;
  private previewYaw = 0;
  private elapsed = 0;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.reticle.visible = false;

    // Bright cyan placement reticle flush on target surface
    const innerGeo = new THREE.RingGeometry(0.08, 0.11, 36);
    innerGeo.rotateX(-Math.PI / 2);
    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: 0x00f5ff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerRing = new THREE.Mesh(innerGeo, this.outerRingMat);
    innerRing.position.y = 0.012;
    this.reticle.add(innerRing);

    // 4 directional alignment brackets
    const tickGeo = new THREE.BoxGeometry(0.025, 0.008, 0.09);
    for (let i = 0; i < 4; i += 1) {
      const ang = (i * Math.PI) / 2;
      const tick = new THREE.Mesh(tickGeo, this.outerRingMat);
      tick.position.set(Math.sin(ang) * 0.17, 0.015, Math.cos(ang) * 0.17);
      tick.rotation.y = ang;
      this.reticle.add(tick);
    }

    // Floating arena footprint preview ring scaled to previewScale
    const ghostGeo = new THREE.TorusGeometry(ARENA_RADIUS, 0.012, 12, 72);
    ghostGeo.rotateX(Math.PI / 2);
    this.ghostRingMat = new THREE.MeshBasicMaterial({
      color: 0x56ffc0,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ghostRing = new THREE.Mesh(ghostGeo, this.ghostRingMat);
    this.ghostRing.position.y = 0.016;
    this.reticle.add(this.ghostRing);

    // Subtle forward indicator chevron so user sees HUD facing side (-Z)
    const backArrowGeo = new THREE.ConeGeometry(0.04, 0.09, 3);
    backArrowGeo.rotateX(-Math.PI / 2);
    const backArrow = new THREE.Mesh(backArrowGeo, this.ghostRingMat);
    backArrow.position.set(0, 0.025, -(ARENA_RADIUS + 0.07));
    this.ghostRing.add(backArrow);

    scene.add(this.reticle);
  }

  public isActive(): boolean {
    return this.active;
  }

  public getStatus(): PlacementStatus {
    return {
      active: this.active,
      hitTestAvailable: this.hitTestAvailable,
      hasValidHit: this.hasValidHit,
      hasAnchor: this.activeAnchor !== null,
      scale: this.previewScale,
    };
  }

  public async onXRSessionStart(session: XRSession): Promise<void> {
    this.hitTestAvailable = false;
    this.latestHitResult = null;
    this.clearAnchor();

    if (typeof session.requestHitTestSource !== 'function') {
      return;
    }

    try {
      const viewerSpace = await session.requestReferenceSpace('viewer');
      const source = await session.requestHitTestSource({ space: viewerSpace });
      if (source) {
        this.hitTestSource = source;
        this.hitTestAvailable = true;
      }
    } catch {
      this.hitTestSource = null;
      this.hitTestAvailable = false;
    }
  }

  public onXRSessionEnd(): void {
    try {
      this.hitTestSource?.cancel();
    } catch {
      // Safe cleanup if session already closed
    }
    this.hitTestSource = null;
    this.hitTestAvailable = false;
    this.latestHitResult = null;
    this.hasValidHit = false;
    this.active = false;
    this.reticle.visible = false;
    this.clearAnchor();
  }

  public clearAnchor(): void {
    if (this.activeAnchor) {
      try {
        this.activeAnchor.delete();
      } catch {
        // Ignore if anchor already invalidated
      }
      this.activeAnchor = null;
    }
  }

  public enterPlacement(arena: Arena): void {
    this.active = true;
    this.previewScale = arena.getScale();
    this.previewYaw = arena.getTotalYaw();
    this.reticle.visible = true;
    this.reticle.position.copy(arena.group.position);
    this.ghostRing.scale.setScalar(this.previewScale);
    this.ghostRing.rotation.y = this.previewYaw;
  }

  public cancelPlacement(): void {
    this.active = false;
    this.reticle.visible = false;
    this.latestHitResult = null;
  }

  public adjustPreviewScale(delta: number): number {
    this.previewScale = clampArenaScale(this.previewScale + delta);
    this.ghostRing.scale.setScalar(this.previewScale);
    return this.previewScale;
  }

  public setPreviewScale(scale: number): number {
    this.previewScale = clampArenaScale(scale);
    this.ghostRing.scale.setScalar(this.previewScale);
    return this.previewScale;
  }

  public rotatePreviewYaw(deltaRad: number): void {
    this.previewYaw += deltaRad;
    this.ghostRing.rotation.y = this.previewYaw;
  }

  /**
   * Called each animation frame.
   * When active: updates reticle pose from XR hit-test (or desktop fallback ahead of camera).
   * When inactive with an active XRAnchor: keeps arena locked to real-world anchor pose.
   */
  public update(
    xrFrame: XRFrame | undefined,
    refSpace: XRReferenceSpace | null,
    camera: THREE.Camera,
    arena: Arena,
    isXR: boolean,
    dt: number,
  ): void {
    this.elapsed += dt;

    if (this.active) {
      const pulse = 0.65 + Math.sin(this.elapsed * 9) * 0.25;
      this.ghostRingMat.opacity = 0.45 + pulse * 0.3;
      this.ghostRing.scale.setScalar(this.previewScale);
      this.ghostRing.rotation.y = this.previewYaw;

      if (isXR && xrFrame && refSpace && this.hitTestSource) {
        try {
          const results = xrFrame.getHitTestResults(this.hitTestSource);
          if (results.length > 0) {
            const first = results[0] as AnchorCapableHitResult;
            const pose = first.getPose(refSpace);
            if (pose) {
              this.reticle.position.set(
                pose.transform.position.x,
                pose.transform.position.y,
                pose.transform.position.z,
              );
              this.latestHitResult = first;
              this.hasValidHit = true;
              this.outerRingMat.color.setHex(0x28ff9c);
              this.ghostRingMat.color.setHex(0x56ffc0);
              return;
            }
          }
        } catch {
          // Fall through to head-relative hover reticle
        }
      }

      // Desktop or no surface detected yet: float preview ring smoothly at tabletop height ahead of camera
      this.hasValidHit = false;
      this.latestHitResult = null;
      this.outerRingMat.color.setHex(0x00f5ff);
      this.ghostRingMat.color.setHex(0x4cfaff);

      camera.updateMatrixWorld(true);
      camera.getWorldPosition(this.tmpPos);
      camera.getWorldDirection(this.tmpForward);
      this.tmpForward.y = 0;
      if (this.tmpForward.lengthSq() < 1e-4) {
        this.tmpForward.set(0, 0, -1);
      } else {
        this.tmpForward.normalize();
      }

      if (isXR) {
        const y = Math.max(0.45, Math.min(1.25, this.tmpPos.y - 0.52));
        this.reticle.position.set(
          this.tmpPos.x + this.tmpForward.x * ARENA_DEFAULT_DISTANCE,
          y,
          this.tmpPos.z + this.tmpForward.z * ARENA_DEFAULT_DISTANCE,
        );
      } else {
        // Keep desktop preview centered on tabletop area so user can inspect scale & yaw clearly
        this.reticle.position.set(0, ARENA_DEFAULT_HEIGHT, -ARENA_DEFAULT_DISTANCE);
      }
      return;
    }

    // Outside placement mode: track locked XRAnchor if available
    if (isXR && xrFrame && refSpace && this.activeAnchor) {
      try {
        const pose = xrFrame.getPose(this.activeAnchor.anchorSpace, refSpace);
        if (pose) {
          this.tmpPos.set(
            pose.transform.position.x,
            pose.transform.position.y,
            pose.transform.position.z,
          );
          arena.setAnchorPose(this.tmpPos);
        }
      } catch {
        // Anchor invalidated by tracking loss
      }
    }
  }

  public confirmPlacement(arena: Arena): boolean {
    const lockedToSurface = this.hasValidHit;
    arena.setScale(this.previewScale);
    arena.setAnchorPose(this.reticle.position, this.previewYaw);
    arena.triggerCalibrationPulse();

    const hitToAnchor = this.latestHitResult;
    this.active = false;
    this.reticle.visible = false;
    this.latestHitResult = null;

    if (hitToAnchor && typeof hitToAnchor.createAnchor === 'function') {
      this.clearAnchor();
      void hitToAnchor
        .createAnchor()
        .then((anchor) => {
          this.activeAnchor = anchor;
        })
        .catch(() => {
          // Graceful fallback: arena stays locked at last reticle world pose
        });
    }

    return lockedToSurface;
  }
}
