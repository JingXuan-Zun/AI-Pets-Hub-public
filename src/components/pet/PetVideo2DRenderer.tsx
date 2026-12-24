import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { arePetVisualBoundsEqual, type PetVisualBounds } from './petVisualBounds';
import { type PetAction, type PetVideoEmotionFolderAliases } from '../../types';
import { useVideo2DPlaybackQueue } from '../../pet-runtime/video2d/useVideo2DPlaybackQueue';
import { describeVideoMediaError } from '../../pet-runtime/video2d/video2dPlaybackPlan';
import { resolveVideo2DVisualBounds } from './video2dVisualBounds';
import {
  areVideoContentBoxesEqual,
  measureVideoContentBox,
  unionVideoContentBoxes,
  videoFeetOriginFraction,
  type VideoContentBox,
} from './video2dContentBox';

/** Sample a new clip's frames this often, for this long, to cover its whole motion. */
const CONTENT_SAMPLE_INTERVAL_MS = 400;
const CONTENT_SAMPLE_COUNT = 8;

interface PetVideo2DRendererProps {
  emotionAction?: PetAction | null;
  isDragging?: boolean;
  enableItemInteractions?: boolean;
  modelUrl: string;
  randomVideoPlaybackEnabled?: boolean;
  videoEmotionFolderAliases?: PetVideoEmotionFolderAliases | null;
  videoLibraryRootPath?: string | null;
  onVisualBoundsChange?: (bounds: PetVisualBounds) => void;
  pointerLookTarget?: { x: number; y: number } | null;
  scale: number;
}

const PetVideo2DRenderer = memo(function PetVideo2DRenderer({
  emotionAction = null,
  isDragging = false,
  enableItemInteractions = false,
  modelUrl,
  randomVideoPlaybackEnabled = false,
  videoEmotionFolderAliases = null,
  videoLibraryRootPath = null,
  onVisualBoundsChange,
  pointerLookTarget,
  scale,
}: PetVideo2DRendererProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const reportedBoundsRef = useRef<PetVisualBounds | null>(null);
  // Where the character is inside the current clip's frames (union over samples).
  const contentBoxRef = useRef<VideoContentBox | null>(null);
  const faceDirectionRef = useRef(1);
  const shellRef = useRef<HTMLDivElement | null>(null);
  // Scale from the character's feet, not the shell's bottom edge (see videoFeetOriginFraction).
  const [feetOrigin, setFeetOrigin] = useState<number | null>(null);
  const updateFeetOrigin = useCallback(() => {
    const shell = shellRef.current;
    const video = videoRef.current;
    if (!shell || !video) return;
    const next = videoFeetOriginFraction({ box: contentBoxRef.current, shellHeight: shell.offsetHeight, shellWidth: shell.offsetWidth, sourceHeight: video.videoHeight, sourceWidth: video.videoWidth });
    if (next === null) return;
    const rounded = Math.round(next * 1000) / 1000;
    setFeetOrigin((current) => (current === rounded ? current : rounded));
  }, []);
  const {
    activeVideo,
    handleEnded,
    handlePlaybackFailure,
    shouldLoopBase,
  } = useVideo2DPlaybackQueue({
    emotionAction,
    emotionFolderAliases: videoEmotionFolderAliases,
    enableItemInteractions,
    libraryRootPath: videoLibraryRootPath,
    modelUrl,
    randomPlaybackEnabled: randomVideoPlaybackEnabled,
  });

  useEffect(() => {
    reportedBoundsRef.current = null;
  }, [modelUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    void video.play().catch((error) => {
      // A clip swap remounts the element and aborts the old play() promise.
      if (error instanceof DOMException && error.name === 'AbortError') return;
      handlePlaybackFailure(String(error));
    });
  }, [activeVideo, handlePlaybackFailure, modelUrl]);

  const translateX = pointerLookTarget ? Math.max(-8, Math.min(8, pointerLookTarget.x * 0.04)) : 0;
  const translateY = pointerLookTarget ? Math.max(-5, Math.min(5, pointerLookTarget.y * 0.025)) : 0;
  const faceDirection = pointerLookTarget?.x && Math.abs(pointerLookTarget.x) >= 0.25
    ? (pointerLookTarget.x < 0 ? -1 : 1)
    : 1;
  faceDirectionRef.current = faceDirection;

  const reportVisibleVideoBounds = useCallback(() => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    const contentBox = contentBoxRef.current;
    const bounds = resolveVideo2DVisualBounds({
      containerRect: container.getBoundingClientRect(),
      // A flipped (facing left) video mirrors where the character sits in the frame.
      contentBox: contentBox && faceDirectionRef.current < 0
        ? { ...contentBox, left: 1 - contentBox.right, right: 1 - contentBox.left }
        : contentBox,
      sourceHeight: video.videoHeight,
      sourceWidth: video.videoWidth,
      videoRect: video.getBoundingClientRect(),
    });
    if (!bounds || arePetVisualBoundsEqual(reportedBoundsRef.current, bounds)) return;

    reportedBoundsRef.current = bounds;
    onVisualBoundsChange?.(bounds);
  }, [onVisualBoundsChange]);

  useEffect(() => {
    const video = videoRef.current;
    const container = containerRef.current;
    if (!video || !container) return undefined;

    let frameId = 0;
    const scheduleMeasurement = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(reportVisibleVideoBounds);
    };
    const resizeObserver = new ResizeObserver(scheduleMeasurement);
    resizeObserver.observe(container);
    video.addEventListener('loadeddata', scheduleMeasurement);
    video.addEventListener('loadedmetadata', scheduleMeasurement);
    video.addEventListener('canplay', scheduleMeasurement);
    scheduleMeasurement();
    // Scale changes animate (and ResizeObserver ignores transforms), so the first measurement
    // can still see the old size. Measure again once the scale transition has settled so
    // things anchored under the feet (mic / screen-watch pills) follow the new size.
    const settleTimers = [260, 600].map((delay) => window.setTimeout(scheduleMeasurement, delay));

    return () => {
      cancelAnimationFrame(frameId);
      settleTimers.forEach((timer) => window.clearTimeout(timer));
      resizeObserver.disconnect();
      video.removeEventListener('loadeddata', scheduleMeasurement);
      video.removeEventListener('loadedmetadata', scheduleMeasurement);
      video.removeEventListener('canplay', scheduleMeasurement);
    };
  }, [activeVideo?.requestId, modelUrl, reportVisibleVideoBounds, scale, translateX, translateY]);

  // Learn where the character is in each new clip: sample a few frames and keep the union,
  // so the bounds cover the whole motion without jittering frame to frame.
  useEffect(() => {
    // Keep the previous clip's box until this clip's first sample, so the bounds never
    // fall back to the whole (wide, mostly transparent) frame in between.
    let clipBox: VideoContentBox | null = null;
    let samplesLeft = CONTENT_SAMPLE_COUNT;
    const sample = () => {
      const video = videoRef.current;
      const measured = video ? measureVideoContentBox(video) : null;
      if (!measured) return;
      samplesLeft -= 1;
      clipBox = unionVideoContentBoxes(clipBox, measured);
      if (areVideoContentBoxesEqual(contentBoxRef.current, clipBox)) return;
      contentBoxRef.current = clipBox;
      updateFeetOrigin();
      requestAnimationFrame(reportVisibleVideoBounds);
    };
    const timer = window.setInterval(() => {
      if (samplesLeft <= 0) {
        window.clearInterval(timer);
        return;
      }
      sample();
    }, CONTENT_SAMPLE_INTERVAL_MS);
    const video = videoRef.current;
    video?.addEventListener('loadeddata', sample);
    return () => {
      window.clearInterval(timer);
      video?.removeEventListener('loadeddata', sample);
    };
  }, [activeVideo?.requestId, modelUrl, reportVisibleVideoBounds, updateFeetOrigin]);

  // The origin moves the drawing: measure the bounds again once it is applied.
  useEffect(() => {
    const frame = requestAnimationFrame(reportVisibleVideoBounds);
    return () => cancelAnimationFrame(frame);
  }, [feetOrigin, reportVisibleVideoBounds]);

  return (
    <div ref={containerRef} className="flex h-full w-full items-center justify-center overflow-visible">
      <div
        ref={shellRef}
        className={`pet-anim-shell flex h-full w-full items-center justify-center ${isDragging ? 'pet-anim-dragging' : ''}`}
        style={{
          transform: `translate3d(${translateX}px, ${translateY}px, 0) scale(${faceDirection * scale}, ${scale})`,
          ...(feetOrigin !== null ? { transformOrigin: `50% ${(feetOrigin * 100).toFixed(1)}%` } : {}),
        }}
      >
        <video
          ref={videoRef}
          key={activeVideo?.requestId ?? modelUrl}
          src={activeVideo?.url ?? modelUrl}
          className="pointer-events-none h-full w-full object-contain"
          // Loaded as CORS so its pixels can be read: where the character sits in the frame
          // (video2dContentBox.ts) sets the bounds the area edge and collisions use.
          crossOrigin="anonymous"
          muted
          playsInline
          autoPlay
          loop={shouldLoopBase}
          preload="auto"
          onEnded={handleEnded}
          onError={(event) => handlePlaybackFailure(describeVideoMediaError(event.currentTarget.error))}
          aria-label="2D 视频桌宠"
        />
      </div>
    </div>
  );
});

PetVideo2DRenderer.displayName = 'PetVideo2DRenderer';

export default PetVideo2DRenderer;
