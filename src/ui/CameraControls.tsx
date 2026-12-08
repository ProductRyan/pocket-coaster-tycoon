import {
  Crosshair,
  RotateCcw,
  RotateCw,
  Ruler,
  TrainFront,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useGameStore } from '@store/useGameStore';

export function CameraControls() {
  const { isFollowing, showHeightMarks } = useGameStore(
    useShallow((s) => ({
      isFollowing: Boolean(s.cameraState.followCoasterId),
      showHeightMarks: s.cameraState.showHeightMarkers,
    })),
  );
  const rotateCameraCW = useGameStore((s) => s.rotateCameraCW);
  const rotateCameraCCW = useGameStore((s) => s.rotateCameraCCW);
  const zoomCameraIn = useGameStore((s) => s.zoomCameraIn);
  const zoomCameraOut = useGameStore((s) => s.zoomCameraOut);
  const centerCameraOnSelected = useGameStore((s) => s.centerCameraOnSelected);
  const toggleFollowTrain = useGameStore((s) => s.toggleFollowTrain);
  const toggleHeightMarkers = useGameStore((s) => s.toggleHeightMarkers);

  const pillClass =
    'hit-target flex h-11 w-11 items-center justify-center rounded-full border border-slate-600/80 bg-slate-900/90 text-slate-100 shadow-lg active:scale-95';

  return (
    <div className="pointer-events-none relative z-10 flex flex-1 items-center justify-between px-2">
      {/* Left Edge Cluster */}
      <div
        className="cam-cluster-left pointer-events-auto"
        role="group"
        aria-label="Camera Orientation and Tracking"
      >
        <button
          type="button"
          data-testid="cam-rotate-ccw"
          aria-label="Rotate camera counter-clockwise 90 degrees"
          onClick={rotateCameraCCW}
          className={pillClass}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="cam-rotate-cw"
          aria-label="Rotate camera clockwise 90 degrees"
          onClick={rotateCameraCW}
          className={pillClass}
        >
          <RotateCw className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="cam-center"
          aria-label="Center camera on coaster"
          onClick={centerCameraOnSelected}
          className={pillClass}
        >
          <Crosshair className="h-4 w-4 text-sky-300" aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="cam-follow-train"
          aria-label="Follow coaster train"
          aria-pressed={isFollowing}
          onClick={toggleFollowTrain}
          className={`hit-target flex h-11 w-11 items-center justify-center rounded-full border shadow-lg active:scale-95 ${
            isFollowing
              ? 'border-amber-400 bg-amber-500/30 text-amber-200'
              : 'border-slate-600/80 bg-slate-900/90 text-slate-100'
          }`}
        >
          <TrainFront className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Right Edge Cluster */}
      <div
        className="cam-cluster-right pointer-events-auto"
        role="group"
        aria-label="Camera Zoom and Elevation Markers"
      >
        <button
          type="button"
          data-testid="cam-zoom-in"
          aria-label="Zoom camera in"
          onClick={zoomCameraIn}
          className={pillClass}
        >
          <ZoomIn className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="cam-zoom-out"
          aria-label="Zoom camera out"
          onClick={zoomCameraOut}
          className={pillClass}
        >
          <ZoomOut className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          data-testid="cam-height-marks"
          aria-label="Toggle elevation height markers"
          aria-pressed={showHeightMarks}
          onClick={toggleHeightMarkers}
          className={`hit-target flex h-11 w-11 items-center justify-center rounded-full border shadow-lg active:scale-95 ${
            showHeightMarks
              ? 'border-emerald-400 bg-emerald-500/30 text-emerald-200'
              : 'border-slate-600/80 bg-slate-900/90 text-slate-100'
          }`}
        >
          <Ruler className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
