import { useEffect, useRef } from 'react';
import { IsoCanvasController } from '@render/IsoCanvasController';
import { useGameStore } from '@store/useGameStore';
import { BottomBuildDock } from '@ui/BottomBuildDock';
import { CameraControls } from '@ui/CameraControls';
import { ChallengeHubModal } from '@ui/ChallengeHubModal';
import { CoasterInspectorDrawer } from '@ui/CoasterInspectorDrawer';
import { CoasterPickerModal } from '@ui/CoasterPickerModal';
import { FinanceModal } from '@ui/FinanceModal';
import { OnboardingToast } from '@ui/OnboardingToast';
import { StartHereModal } from '@ui/StartHereModal';
import { UndoDemolishToast } from '@ui/UndoDemolishToast';
import { TopHudBar } from '@ui/TopHudBar';

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const store = useGameStore.getState();
    const unbindPersistence = store.bindLifecyclePersistence();
    void store.hydrateFromIdb();
    return () => {
      unbindPersistence();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const initialSettings = useGameStore.getState().profile.settings;
    const controller = new IsoCanvasController({
      canvas,
      getSnapshot: () => useGameStore.getState().getRenderSnapshot(),
      onTileTap: (x, y, z) => {
        useGameStore.getState().onCanvasTileTap(x, y, z);
      },
      onTrackTap: (coasterId, pieceIndex) => {
        useGameStore.getState().onCanvasTrackTap(coasterId, pieceIndex);
      },
      onCameraChange: (cameraState) => {
        useGameStore.getState().onCameraStateChange(cameraState);
      },
      initialCamera: {
        showHeightMarkers: initialSettings.heightMarkersVisible,
        showGForceOverlay: initialSettings.showGForceOverlay,
      },
      units: initialSettings.preferredUnits,
    });

    useGameStore.getState().attachCanvasController(controller);

    return () => {
      useGameStore.getState().attachCanvasController(null);
      controller.destroy();
    };
  }, []);

  useEffect(() => {
    let rafId = 0;
    let lastTimeMs = performance.now();

    const tick = (nowMs: number) => {
      const wallDtSec = Math.min(0.25, Math.max(0, (nowMs - lastTimeMs) / 1000));
      lastTimeMs = nowMs;
      if (wallDtSec > 0) {
        useGameStore.getState().stepSimulation(wallDtSec);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <div
      data-testid="app-shell"
      className="fixed inset-0 h-full w-full overflow-hidden bg-[#12263a] text-slate-100"
    >
      {/* Full-Bleed Isometric 2.5D Canvas */}
      <canvas
        ref={canvasRef}
        data-testid="iso-canvas"
        aria-label="Isometric Coaster Park Canvas"
        className="touch-canvas absolute inset-0 block h-full w-full"
      />

      {/* Pointer-transparent HUD Overlay Shell */}
      <div className="pointer-events-none relative z-10 flex h-full w-full flex-col justify-between">
        <TopHudBar />
        <CameraControls />
        <div className="pointer-events-none flex w-full flex-col">
          <UndoDemolishToast />
          <OnboardingToast />
          <BottomBuildDock />
        </div>
      </div>

      {/* Drawers & Modals */}
      <CoasterInspectorDrawer />
      <CoasterPickerModal />
      <StartHereModal />
      <ChallengeHubModal />
      <FinanceModal />
    </div>
  );
}
