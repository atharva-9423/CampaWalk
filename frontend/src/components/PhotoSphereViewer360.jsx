import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import * as THREE from 'three';
import gsap from 'gsap';
import {
  ChevronUp,
  Compass,
  Crosshair,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { auth } from '../services/firebase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const MIN_FOV = 30;
const MAX_FOV = 100;
const DEFAULT_FOV = 75;
const MAX_IMAGE_CACHE = 24;

// Shared decoded-image cache across sphere switches so jumps are direct and instant
const _imageCache = new Map(); // src -> { img?, blobUrl?, ownsBlob?, width?, height?, promise? }

function evictImageCacheIfNeeded() {
  while (_imageCache.size > MAX_IMAGE_CACHE) {
    const oldestKey = _imageCache.keys().next().value;
    const entry = _imageCache.get(oldestKey);
    if (entry?.ownsBlob && entry.blobUrl) {
      URL.revokeObjectURL(entry.blobUrl);
    }
    _imageCache.delete(oldestKey);
  }
}

async function fetchAndDecodeSphere(src) {
  if (!src) throw new Error('Missing panorama source.');

  const existing = _imageCache.get(src);
  if (existing?.img) {
    // Refresh LRU order
    _imageCache.delete(src);
    _imageCache.set(src, existing);
    return existing;
  }
  if (existing?.promise) {
    return existing.promise;
  }

  const entry = {};
  entry.promise = (async () => {
    let imageUrl = src;
    let ownsBlob = false;

    if (src.startsWith('/api/')) {
      const headers = {};
      if (auth?.currentUser) {
        const token = await auth.currentUser.getIdToken();
        headers.Authorization = `Bearer ${token}`;
      }
      const resp = await fetch(`${API_BASE}${src}`, { headers });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      imageUrl = URL.createObjectURL(blob);
      ownsBlob = true;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode 360° photo sphere image.'));
      img.src = imageUrl;
    });

    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        // Fallback: image is already loaded and usable by WebGL
      }
    }

    entry.img = img;
    entry.blobUrl = ownsBlob ? imageUrl : '';
    entry.ownsBlob = ownsBlob;
    entry.width = img.naturalWidth || img.width || 0;
    entry.height = img.naturalHeight || img.height || 0;
    delete entry.promise;
    return entry;
  })();

  entry.promise.catch(() => {
    _imageCache.delete(src);
  });

  _imageCache.set(src, entry);
  evictImageCacheIfNeeded();
  return entry;
}

/**
 * Prefetch and decode a photo sphere image in the background so switching to it is instant.
 */
export function preloadPhotoSphere(src) {
  if (!src) return;
  if (_imageCache.get(src)?.img || _imageCache.get(src)?.promise) return;
  fetchAndDecodeSphere(src).catch(() => {
    // Silent background prefetch
  });
}

function degToCompass(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const norm = ((deg % 360) + 360) % 360;
  return dirs[Math.round(norm / 45) % 8];
}

function normYaw(deg) {
  return ((Number(deg) % 360) + 360) % 360;
}

function clampPitch(deg) {
  return Math.max(-85, Math.min(85, Number(deg) || 0));
}

function clampFov(fov) {
  return Math.max(MIN_FOV, Math.min(MAX_FOV, Number(fov) || DEFAULT_FOV));
}

function round1(val) {
  return Math.round(val * 10) / 10;
}

function shortestAngleDelta(target, current) {
  return ((target - current + 540) % 360) - 180;
}

/**
 * Request iOS 13+ DeviceOrientation permission inside a user gesture handler.
 * Returns 'granted' | 'denied' | 'unsupported'.
 */
export async function requestGyroPermission() {
  if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
    return 'unsupported';
  }
  const DOE = window.DeviceOrientationEvent;
  if (typeof DOE.requestPermission === 'function') {
    try {
      const result = await DOE.requestPermission();
      return result === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }
  return 'granted';
}

function getScreenOrientationDeg() {
  if (typeof window === 'undefined') return 0;
  if (window.screen?.orientation && typeof window.screen.orientation.angle === 'number') {
    return window.screen.orientation.angle;
  }
  if (typeof window.orientation === 'number') {
    return window.orientation;
  }
  return 0;
}

const GYRO_Q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const GYRO_Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * Convert raw W3C DeviceOrientation angles (degrees) into viewer spherical (yaw, pitch).
 */
function deviceOrientationToYawPitch(alphaDeg, betaDeg, gammaDeg, screenAngleDeg) {
  const alpha = THREE.MathUtils.degToRad(alphaDeg || 0);
  const beta = THREE.MathUtils.degToRad(betaDeg || 0);
  const gamma = THREE.MathUtils.degToRad(gammaDeg || 0);
  const orient = THREE.MathUtils.degToRad(screenAngleDeg || 0);

  const euler = new THREE.Euler(beta, alpha, -gamma, 'YXZ');
  const q = new THREE.Quaternion().setFromEuler(euler);
  q.multiply(GYRO_Q1);
  const q0 = new THREE.Quaternion().setFromAxisAngle(GYRO_Z_AXIS, -orient);
  q.multiply(q0);

  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q).normalize();
  const pitch = clampPitch(THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, fwd.y)))));
  const yaw = normYaw(THREE.MathUtils.radToDeg(Math.atan2(fwd.z, fwd.x)));
  return { yaw, pitch };
}

/**
 * Interactive Three.js 360° Equirectangular Photo Sphere Viewer & Editor Canvas.
 *
 * - Keeps ONE persistent WebGL renderer & sphere mesh alive across sphere switches
 * - Preloads/caches decoded textures for direct, instant sphere-to-sphere jumps with NO loading flash
 * - Supports mouse wheel zoom AND smooth two-finger pinch-to-zoom on mobile
 * - Supports real DeviceOrientationEvent gyroscope tracking
 */
export const PhotoSphereViewer360 = forwardRef(function PhotoSphereViewer360(
  {
    src,
    title = '360° Campus View',
    subtitle = '',
    headingOffsetDeg = 0,
    initialYaw = 0,
    initialPitch = 0,
    hotspots: customHotspots = [],
    neighbors = [],
    onNavigateNeighbor = null,
    // Studio Editor props
    editorMode = false,
    placeMode = false,
    selectedHotspotId = null,
    onSphereClick = null,
    onSelectHotspot = null,
    onCameraChange = null,
    onTextureInfo = null,
    hideOverlayTitle = false,
    hideCompass = false,
    hideBottomControls = false,
    gyroEnabled = false,
    onGyroStatus = null,
    guidedTargetPanoId = null,
    studioMode = false,
    className = 'h-[420px] sm:h-[520px]',
  },
  ref
) {
  const wrapperRef = useRef(null);
  const canvasHostRef = useRef(null);
  const engineRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [autoRotate, setAutoRotate] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [viewDeg, setViewDeg] = useState(0);
  const [liveYawPitch, setLiveYawPitch] = useState({ yaw: 0, pitch: 0 });
  const [projectedMarks, setProjectedMarks] = useState([]);

  const stateRef = useRef({
    lon: normYaw(initialYaw),
    lat: clampPitch(initialPitch),
    fov: DEFAULT_FOV,
    isDragging: false,
    isPinching: false,
    movedDistance: 0,
    pointerX: 0,
    pointerY: 0,
    startLon: 0,
    startLat: 0,
    pinchStartDist: 0,
    pinchStartFov: DEFAULT_FOV,
    autoRotate: false,
    headingOffsetDeg: 0,
    customHotspots: [],
    neighbors: [],
    editorMode: false,
    placeMode: false,
    gyroEnabled: false,
    gyroActive: false,
    gyroNeedsRebase: true,
    gyroBaseLon: 0,
    gyroBaseLat: 0,
    gyroBaseSensorYaw: 0,
    gyroBaseSensorPitch: 0,
    gyroLastSensorYaw: 0,
    gyroAccumYawDelta: 0,
    gyroTargetLon: normYaw(initialYaw),
    gyroTargetLat: clampPitch(initialPitch),
  });

  const callbacksRef = useRef({
    onSphereClick,
    onSelectHotspot,
    onCameraChange,
    onNavigateNeighbor,
    onTextureInfo,
    onGyroStatus,
  });

  useEffect(() => {
    callbacksRef.current = {
      onSphereClick,
      onSelectHotspot,
      onCameraChange,
      onNavigateNeighbor,
      onTextureInfo,
      onGyroStatus,
    };
  }, [onSphereClick, onSelectHotspot, onCameraChange, onNavigateNeighbor, onTextureInfo, onGyroStatus]);

  useEffect(() => {
    stateRef.current.autoRotate = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    stateRef.current.headingOffsetDeg = Number(headingOffsetDeg) || 0;
  }, [headingOffsetDeg]);

  useEffect(() => {
    stateRef.current.customHotspots = Array.isArray(customHotspots) ? customHotspots : [];
  }, [customHotspots]);

  useEffect(() => {
    stateRef.current.neighbors = Array.isArray(neighbors) ? neighbors : [];
  }, [neighbors]);

  useEffect(() => {
    stateRef.current.editorMode = editorMode;
    stateRef.current.placeMode = placeMode;
    if (placeMode) {
      stateRef.current.autoRotate = false;
      setAutoRotate(false);
    }
  }, [editorMode, placeMode]);

  // Gyroscope orientation tracking (real DeviceOrientationEvent data only)
  useEffect(() => {
    const st = stateRef.current;
    st.gyroEnabled = Boolean(gyroEnabled);
    st.gyroActive = false;
    st.gyroNeedsRebase = true;

    if (!gyroEnabled) {
      callbacksRef.current.onGyroStatus?.('');
      return undefined;
    }

    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      callbacksRef.current.onGyroStatus?.('Gyroscope is not supported on this device or browser.');
      return undefined;
    }

    setAutoRotate(false);
    st.autoRotate = false;
    let receivedValidSample = false;

    const noSensorTimer = window.setTimeout(() => {
      if (!receivedValidSample) {
        callbacksRef.current.onGyroStatus?.('No gyroscope sensor detected on this device.');
      }
    }, 1400);

    const onOrientation = (e) => {
      if (e.alpha == null && e.beta == null && e.gamma == null) return;
      if (!receivedValidSample) {
        receivedValidSample = true;
        window.clearTimeout(noSensorTimer);
        callbacksRef.current.onGyroStatus?.('');
      }

      const { yaw, pitch } = deviceOrientationToYawPitch(
        e.alpha,
        e.beta,
        e.gamma,
        getScreenOrientationDeg()
      );

      if (st.isDragging || st.isPinching) {
        st.gyroNeedsRebase = true;
        return;
      }

      if (st.gyroNeedsRebase || !st.gyroActive) {
        st.gyroNeedsRebase = false;
        st.gyroActive = true;
        st.gyroBaseLon = st.lon;
        st.gyroBaseLat = st.lat;
        st.gyroBaseSensorYaw = yaw;
        st.gyroBaseSensorPitch = pitch;
        st.gyroLastSensorYaw = yaw;
        st.gyroAccumYawDelta = 0;
        st.gyroTargetLon = st.lon;
        st.gyroTargetLat = st.lat;
        return;
      }

      const stepYaw = shortestAngleDelta(yaw, st.gyroLastSensorYaw);
      st.gyroLastSensorYaw = yaw;
      st.gyroAccumYawDelta += stepYaw;

      const deltaPitch = pitch - st.gyroBaseSensorPitch;
      st.gyroTargetLon = st.gyroBaseLon + st.gyroAccumYawDelta;
      st.gyroTargetLat = clampPitch(st.gyroBaseLat + deltaPitch);
    };

    const eventName = 'ondeviceorientation' in window ? 'deviceorientation' : 'deviceorientationabsolute';
    window.addEventListener(eventName, onOrientation, true);

    return () => {
      window.clearTimeout(noSensorTimer);
      window.removeEventListener(eventName, onOrientation, true);
      st.gyroActive = false;
      st.gyroNeedsRebase = true;
    };
  }, [gyroEnabled]);

  useImperativeHandle(ref, () => ({
    getCameraView: () => ({
      yaw: round1(normYaw(stateRef.current.lon)),
      pitch: round1(clampPitch(stateRef.current.lat)),
      fov: round1(stateRef.current.fov),
    }),
    lookAt: (yaw, pitch, fov) => {
      const currentLon = stateRef.current.lon;
      const targetNorm = normYaw(yaw);
      const delta = shortestAngleDelta(targetNorm, normYaw(currentLon));
      const targetLon = currentLon + delta;
      const targetLat = clampPitch(pitch);
      const targetFov =
        typeof fov === 'number' && Number.isFinite(fov)
          ? clampFov(fov)
          : stateRef.current.fov;

      gsap.killTweensOf(stateRef.current);
      gsap.to(stateRef.current, {
        lon: targetLon,
        lat: targetLat,
        fov: targetFov,
        duration: 0.6,
        ease: 'power3.out',
      });
      setAutoRotate(false);
    },
  }));

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement === wrapperRef.current));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // 1) Persistent WebGL Renderer + Multi-Touch Pinch-to-Zoom & Pan
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return undefined;

    let disposed = false;
    let animId = 0;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      DEFAULT_FOV,
      Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight),
      0.1,
      1100
    );
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 3));
    renderer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const geometry = new THREE.SphereGeometry(500, 96, 64);
    geometry.scale(-1, 1, 1);
    const material = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
    const sphere = new THREE.Mesh(geometry, material);
    scene.add(sphere);

    const engine = {
      scene,
      camera,
      renderer,
      geometry,
      material,
      gpuTextures: new Map(), // src -> THREE.Texture
      hasTexture: false,
      loadSeq: 0,
      applyCameraImmediate: (yaw, pitch, fov = DEFAULT_FOV) => {
        const startYaw = normYaw(yaw);
        const startPitch = clampPitch(pitch);
        const nextFov = clampFov(fov);
        gsap.killTweensOf(stateRef.current);
        stateRef.current.lon = startYaw;
        stateRef.current.lat = startPitch;
        stateRef.current.fov = nextFov;
        stateRef.current.gyroTargetLon = startYaw;
        stateRef.current.gyroTargetLat = startPitch;
        stateRef.current.gyroNeedsRebase = true;
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
        const initPhi = THREE.MathUtils.degToRad(90 - startPitch);
        const initTheta = THREE.MathUtils.degToRad(startYaw);
        camera.lookAt(
          500 * Math.sin(initPhi) * Math.cos(initTheta),
          500 * Math.cos(initPhi),
          500 * Math.sin(initPhi) * Math.sin(initTheta)
        );
        setLiveYawPitch({ yaw: round1(startYaw), pitch: round1(startPitch) });
      },
      buildGpuTexture: (srcKey, entry) => {
        const cached = engine.gpuTextures.get(srcKey);
        if (cached) return cached;
        const tex = new THREE.Texture(entry.img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = Math.max(1, renderer.capabilities.getMaxAnisotropy() || 1);
        tex.needsUpdate = true;
        // Keep bounded GPU cache to stay mobile-RAM friendly
        if (engine.gpuTextures.size >= MAX_IMAGE_CACHE) {
          const oldestKey = engine.gpuTextures.keys().next().value;
          const oldTex = engine.gpuTextures.get(oldestKey);
          if (oldTex && oldTex !== material.map) {
            oldTex.dispose();
            engine.gpuTextures.delete(oldestKey);
          }
        }
        engine.gpuTextures.set(srcKey, tex);
        return tex;
      },
    };
    engineRef.current = engine;
    engine.applyCameraImmediate(stateRef.current.lon, stateRef.current.lat, stateRef.current.fov);

    const dom = renderer.domElement;
    dom.style.touchAction = 'none';
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    // Multi-touch pointer tracking (1 finger = pan, 2 fingers = pinch zoom)
    const activePointers = new Map();
    const getPinchDistance = () => {
      const pts = Array.from(activePointers.values());
      if (pts.length < 2) return 0;
      return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    };

    const onPointerDown = (e) => {
      if (e.pointerType === 'mouse' && e.button !== undefined && e.button !== 0) return;
      gsap.killTweensOf(stateRef.current);
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (dom.setPointerCapture) {
        try {
          dom.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }

      if (activePointers.size === 1) {
        stateRef.current.isPinching = false;
        stateRef.current.isDragging = true;
        stateRef.current.movedDistance = 0;
        stateRef.current.pointerX = e.clientX;
        stateRef.current.pointerY = e.clientY;
        stateRef.current.startLon = stateRef.current.lon;
        stateRef.current.startLat = stateRef.current.lat;
      } else if (activePointers.size >= 2) {
        stateRef.current.isDragging = false;
        stateRef.current.isPinching = true;
        stateRef.current.movedDistance = 999; // Never trigger editor click after pinch
        stateRef.current.pinchStartDist = getPinchDistance();
        stateRef.current.pinchStartFov = stateRef.current.fov;
      }
    };

    const onPointerMove = (e) => {
      if (!activePointers.has(e.pointerId)) return;
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (stateRef.current.isPinching && activePointers.size >= 2) {
        const dist = getPinchDistance();
        if (stateRef.current.pinchStartDist > 8 && dist > 8) {
          const ratio = stateRef.current.pinchStartDist / dist;
          stateRef.current.fov = clampFov(stateRef.current.pinchStartFov * ratio);
          camera.fov = stateRef.current.fov;
          camera.updateProjectionMatrix();
        }
        return;
      }

      if (!stateRef.current.isDragging || activePointers.size !== 1) return;
      const dx = e.clientX - stateRef.current.pointerX;
      const dy = e.clientY - stateRef.current.pointerY;
      stateRef.current.movedDistance = Math.max(
        stateRef.current.movedDistance,
        Math.hypot(dx, dy)
      );
      const sensitivity = stateRef.current.fov / 420;
      stateRef.current.lon = (stateRef.current.pointerX - e.clientX) * sensitivity + stateRef.current.startLon;
      stateRef.current.lat = clampPitch(
        (e.clientY - stateRef.current.pointerY) * sensitivity + stateRef.current.startLat
      );
    };

    const finishPointer = (e, allowClick) => {
      if (!activePointers.has(e.pointerId)) return;
      const wasPinching = stateRef.current.isPinching;
      const moved = stateRef.current.movedDistance;
      activePointers.delete(e.pointerId);

      if (dom.releasePointerCapture && e.pointerId !== undefined) {
        try {
          dom.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }

      if (activePointers.size === 1) {
        // Transition smoothly from pinch back to 1-finger pan without jumping
        const remaining = Array.from(activePointers.values())[0];
        stateRef.current.isPinching = false;
        stateRef.current.isDragging = true;
        stateRef.current.movedDistance = 999;
        stateRef.current.pointerX = remaining.x;
        stateRef.current.pointerY = remaining.y;
        stateRef.current.startLon = stateRef.current.lon;
        stateRef.current.startLat = stateRef.current.lat;
        return;
      }

      if (activePointers.size === 0) {
        stateRef.current.isDragging = false;
        stateRef.current.isPinching = false;
        stateRef.current.gyroNeedsRebase = true;

        if (
          allowClick &&
          !wasPinching &&
          moved <= 10 &&
          stateRef.current.placeMode &&
          callbacksRef.current.onSphereClick
        ) {
          const rect = dom.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(ndc, camera);
            const dir = raycaster.ray.direction.clone().normalize();
            const pitch = round1(clampPitch(THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, dir.y))))));
            const yaw = round1(normYaw(THREE.MathUtils.radToDeg(Math.atan2(dir.z, dir.x))));
            callbacksRef.current.onSphereClick({ yaw, pitch });
          }
        }
      }
    };

    const onPointerUp = (e) => finishPointer(e, true);
    const onPointerCancel = (e) => finishPointer(e, false);

    const onWheel = (e) => {
      e.preventDefault();
      stateRef.current.fov = clampFov(stateRef.current.fov + e.deltaY * 0.04);
      camera.fov = stateRef.current.fov;
      camera.updateProjectionMatrix();
    };

    // Prevent browser page-zoom / gesture interception on iOS Safari while pinching the 360° canvas
    const preventSafariGesture = (e) => e.preventDefault();

    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    dom.addEventListener('gesturechange', preventSafariGesture, { passive: false });

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !host) return;
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(host);

    const lookTarget = new THREE.Vector3();
    const tmpVec = new THREE.Vector3();
    let lastUiUpdate = 0;
    let lastCamReport = 0;

    const animate = (ts) => {
      if (disposed) return;
      animId = requestAnimationFrame(animate);

      if (
        stateRef.current.gyroEnabled &&
        stateRef.current.gyroActive &&
        !stateRef.current.isDragging &&
        !stateRef.current.isPinching
      ) {
        const damp = 0.2;
        stateRef.current.lon += (stateRef.current.gyroTargetLon - stateRef.current.lon) * damp;
        stateRef.current.lat = clampPitch(
          stateRef.current.lat + (stateRef.current.gyroTargetLat - stateRef.current.lat) * damp
        );
      } else if (
        stateRef.current.autoRotate &&
        !stateRef.current.isDragging &&
        !stateRef.current.isPinching
      ) {
        stateRef.current.lon += 0.08;
      }

      const phi = THREE.MathUtils.degToRad(90 - stateRef.current.lat);
      const theta = THREE.MathUtils.degToRad(stateRef.current.lon);
      lookTarget.set(
        500 * Math.sin(phi) * Math.cos(theta),
        500 * Math.cos(phi),
        500 * Math.sin(phi) * Math.sin(theta)
      );
      camera.lookAt(lookTarget);
      if (Math.abs(camera.fov - stateRef.current.fov) > 0.1) {
        camera.fov = stateRef.current.fov;
        camera.updateProjectionMatrix();
      }

      renderer.render(scene, camera);

      if (ts - lastUiUpdate > 40) {
        lastUiUpdate = ts;
        const currYaw = round1(normYaw(stateRef.current.lon));
        const currPitch = round1(clampPitch(stateRef.current.lat));
        const compassHeading =
          ((stateRef.current.lon + stateRef.current.headingOffsetDeg) % 360 + 360) % 360;
        setViewDeg(Math.round(compassHeading));
        setLiveYawPitch({ yaw: currYaw, pitch: currPitch });

        if (callbacksRef.current.onCameraChange && ts - lastCamReport > 120) {
          lastCamReport = ts;
          callbacksRef.current.onCameraChange({
            yaw: currYaw,
            pitch: currPitch,
            fov: round1(stateRef.current.fov),
          });
        }

        const width = host.clientWidth || 1;
        const height = host.clientHeight || 1;
        const projected = [];

        const manual = stateRef.current.customHotspots;
        const useManual = manual.length > 0 || stateRef.current.editorMode;

        if (useManual) {
          manual.forEach((hs) => {
            const hTheta = THREE.MathUtils.degToRad(Number(hs.yaw) || 0);
            const hPhi = THREE.MathUtils.degToRad(90 - clampPitch(hs.pitch));
            tmpVec.set(
              420 * Math.sin(hPhi) * Math.cos(hTheta),
              420 * Math.cos(hPhi),
              420 * Math.sin(hPhi) * Math.sin(hTheta)
            );
            if (tmpVec.dot(lookTarget) <= 0) return;
            tmpVec.project(camera);
            const x = (tmpVec.x * 0.5 + 0.5) * width;
            const y = (-tmpVec.y * 0.5 + 0.5) * height;
            if (x < -80 || x > width + 80 || y < -80 || y > height + 80) return;
            projected.push({
              kind: 'manual',
              key: hs.hotspotId || `${hs.targetPanoId}-${hs.yaw}-${hs.pitch}`,
              hotspot: hs,
              label: hs.label || hs.targetTitle || 'Path',
              targetPanoId: hs.targetPanoId,
              distanceMeters: hs.distanceMeters,
              x,
              y,
            });
          });
        } else {
          const list = stateRef.current.neighbors || [];
          list.forEach((n, idx) => {
            const bearing =
              n.bearingDeg != null ? Number(n.bearingDeg) : (idx * 360) / Math.max(1, list.length);
            const worldAngleDeg = bearing - stateRef.current.headingOffsetDeg;
            const nTheta = THREE.MathUtils.degToRad(worldAngleDeg);
            const nPhi = THREE.MathUtils.degToRad(96);
            tmpVec.set(
              420 * Math.sin(nPhi) * Math.cos(nTheta),
              420 * Math.cos(nPhi),
              420 * Math.sin(nPhi) * Math.sin(nTheta)
            );
            if (tmpVec.dot(lookTarget) <= 0) return;
            tmpVec.project(camera);
            const x = (tmpVec.x * 0.5 + 0.5) * width;
            const y = (-tmpVec.y * 0.5 + 0.5) * height;
            if (x < -80 || x > width + 80 || y < -80 || y > height + 80) return;
            projected.push({
              kind: 'bearing',
              key: `nb-${n.panoId}`,
              label: n.title,
              targetPanoId: n.panoId,
              distanceMeters: n.distanceMeters,
              x,
              y,
            });
          });
        }

        setProjectedMarks(projected);
      }
    };

    animId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(animId);
      gsap.killTweensOf(stateRef.current);
      resizeObserver.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('gesturestart', preventSafariGesture);
      dom.removeEventListener('gesturechange', preventSafariGesture);
      engine.gpuTextures.forEach((tex) => tex.dispose());
      engine.gpuTextures.clear();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      engineRef.current = null;
    };
  }, []);

  // 2) Instant Texture Swap on `src` change — NEVER flashes loading screen after first view
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !src) return;

    const seq = ++engine.loadSeq;
    const startYaw = normYaw(initialYaw);
    const startPitch = clampPitch(initialPitch);

    const applyTexture = (tex, imgInfo) => {
      engine.material.map = tex;
      engine.material.color.setHex(0xffffff);
      engine.material.needsUpdate = true;
      engine.hasTexture = true;
      engine.applyCameraImmediate(startYaw, startPitch, DEFAULT_FOV);
      if (callbacksRef.current.onTextureInfo && imgInfo) {
        callbacksRef.current.onTextureInfo({
          width: imgInfo.width || 0,
          height: imgInfo.height || 0,
          maxTextureSize: engine.renderer.capabilities.maxTextureSize || 0,
        });
      }
      setLoadError('');
      setLoading(false);
    };

    // Fast path 1: Already uploaded on GPU -> 0 ms instant cut
    const gpuTex = engine.gpuTextures.get(src);
    if (gpuTex) {
      const cachedImg = _imageCache.get(src);
      applyTexture(gpuTex, cachedImg);
      return;
    }

    // Fast path 2: Already fetched & decoded in shared cache -> synchronous upload, zero spinner
    const imgEntry = _imageCache.get(src);
    if (imgEntry?.img) {
      const tex = engine.buildGpuTexture(src, imgEntry);
      applyTexture(tex, imgEntry);
      return;
    }

    // Slow path (uncached sphere): show loader ONLY on the very first load ever.
    // When switching from another sphere, keep the current sphere visible cleanly until swapped!
    if (!engine.hasTexture) {
      setLoading(true);
      setLoadError('');
    }

    fetchAndDecodeSphere(src)
      .then((entry) => {
        if (!engineRef.current || seq !== engineRef.current.loadSeq) return;
        const tex = engine.buildGpuTexture(src, entry);
        applyTexture(tex, entry);
      })
      .catch((err) => {
        if (!engineRef.current || seq !== engineRef.current.loadSeq) return;
        if (!engine.hasTexture) {
          setLoadError(err?.message || 'Failed to load 360° photo sphere from server.');
          setLoading(false);
        }
      });
  }, [src]);

  const handleZoom = (delta) => {
    stateRef.current.fov = clampFov(stateRef.current.fov + delta);
  };

  const handleReset = () => {
    stateRef.current.lon = normYaw(initialYaw);
    stateRef.current.lat = clampPitch(initialPitch);
    stateRef.current.fov = DEFAULT_FOV;
    stateRef.current.gyroNeedsRebase = true;
  };

  const handleToggleFullscreen = async () => {
    if (!wrapperRef.current) return;
    try {
      if (document.fullscreenElement === wrapperRef.current) {
        await document.exitFullscreen();
      } else {
        await wrapperRef.current.requestFullscreen();
      }
    } catch {
      // ignore unsupported fullscreen API
    }
  };

  const cursorClass = placeMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing';

  return (
    <div
      ref={wrapperRef}
      className={`relative w-full overflow-hidden select-none ${
        studioMode
          ? 'h-full rounded-none border-0 bg-[#1A1A1A]'
          : `rounded-[1.25rem] border border-greige shadow-nb bg-oat ${
              isFullscreen ? 'h-dvh rounded-none border-0' : className
            }`
      }`}
    >
      <div ref={canvasHostRef} className={`w-full h-full touch-none ${cursorClass}`} />

      {/* Center aim reticle when placing marks in Studio Editor */}
      {placeMode && !loading && !loadError && (
        <>
          <div
            className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-20 rounded-full bg-[#1A1A1A] text-white border border-white/25 px-4 py-1.5 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap ${
              studioMode ? 'top-24' : 'top-3'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5 text-[#F7D15C]" />
            Click anywhere on the 360° image to drop a path mark
          </div>
          <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full border-2 border-[#F7D15C] bg-[#1A1A1A]/25 flex items-center justify-center">
            <div className="w-2 h-2 rounded-full bg-[#F7D15C]" />
          </div>
        </>
      )}

      {/* Top Overlay: Title + Compass (compact in studioMode) */}
      {!studioMode && (!hideOverlayTitle || !hideCompass) && (
        <div className="pointer-events-none absolute top-3 left-3 right-3 flex items-start justify-between gap-2 z-20">
          {!hideOverlayTitle ? (
            <div className="rounded-xl bg-white/95 border border-greige px-3.5 py-2 text-[#1A1A1A] max-w-[65%]">
              <p className="text-[10px] font-bold uppercase tracking-widest text-[#6E46F4]">
                {editorMode ? '360° Studio Editor' : '360° Photo Sphere'}
              </p>
              <p className="text-sm font-bold truncate">{title}</p>
              {subtitle && <p className="text-[11px] text-charcoal-light truncate">{subtitle}</p>}
            </div>
          ) : (
            <div />
          )}

          {!hideCompass && (
            <div className="flex flex-col items-end gap-1.5">
              <div className="rounded-full bg-white border border-greige px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#1A1A1A]">
                <Compass className="w-4 h-4 text-[#6E46F4]" />
                <span>{degToCompass(viewDeg)}</span>
                <span className="text-greige-dark font-semibold">{viewDeg}°</span>
              </div>
              {editorMode && (
                <div className="rounded-full bg-[#1A1A1A] px-2.5 py-1 text-[10px] font-bold text-[#F7D15C]">
                  Yaw {liveYawPitch.yaw}° · Pitch {liveYawPitch.pitch}°
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom-left live compass chip inside full-screen studioMode */}
      {studioMode && !hideCompass && (
        <div className="pointer-events-none absolute bottom-16 left-4 z-20 flex items-center gap-2">
          <div className="rounded-full bg-white border border-[#D7D4C5] px-3 py-1 inline-flex items-center gap-1.5 text-[11px] font-bold text-[#1A1A1A]">
            <Compass className="w-3.5 h-3.5 text-[#6E46F4]" />
            <span>{degToCompass(viewDeg)} {viewDeg}°</span>
          </div>
          {editorMode && (
            <div className="rounded-full bg-[#1A1A1A] px-2.5 py-1 text-[10px] font-bold text-[#F7D15C]">
              Yaw {liveYawPitch.yaw}° · Pitch {liveYawPitch.pitch}°
            </div>
          )}
        </div>
      )}

      {/* Projected Exact 3D Path Marks */}
      {!loading &&
        !loadError &&
        projectedMarks.map((mark) => {
          const isUnlinked = mark.kind === 'manual' && !mark.targetPanoId;
          const isGuidedNext =
            Boolean(guidedTargetPanoId) &&
            mark.targetPanoId &&
            mark.targetPanoId === guidedTargetPanoId;
          const isDimmedByGuide = Boolean(guidedTargetPanoId) && !isGuidedNext && !editorMode;
          const isSelected =
            editorMode &&
            mark.kind === 'manual' &&
            selectedHotspotId &&
            mark.hotspot?.hotspotId === selectedHotspotId;

          const handleClick = (e) => {
            e.stopPropagation();
            if (editorMode && mark.kind === 'manual' && onSelectHotspot) {
              onSelectHotspot(mark.hotspot);
            } else if (onNavigateNeighbor && mark.targetPanoId) {
              onNavigateNeighbor(mark.targetPanoId);
            }
          };

          return (
            <button
              key={mark.key}
              type="button"
              onClick={handleClick}
              style={{
                left: `${mark.x}px`,
                top: `${mark.y}px`,
                transform: 'translate(-50%, -24px)',
              }}
              className={`group absolute flex flex-col items-center gap-1 focus:outline-none transition-opacity duration-150 ${
                isGuidedNext ? 'z-30 opacity-100' : isDimmedByGuide ? 'z-20 opacity-55' : 'z-20 opacity-100'
              }`}
              title={
                editorMode
                  ? `Edit mark "${mark.label}" (${mark.hotspot?.yaw}°, ${mark.hotspot?.pitch}°)`
                  : isGuidedNext
                  ? `Recommended safest & easiest step: ${mark.label}`
                  : `Move to ${mark.label}`
              }
            >
              <span
                className={`rounded-full border-2 flex items-center justify-center transition-colors duration-150 ${
                  isGuidedNext
                    ? 'w-14 h-14 bg-[#C7DE74] text-[#1A1A1A] border-[#1A1A1A]'
                    : isSelected
                    ? 'w-12 h-12 bg-[#1A1A1A] text-[#F7D15C] border-white'
                    : isUnlinked
                    ? 'w-12 h-12 bg-white text-[#D05B50] border-dashed border-[#D05B50]'
                    : mark.kind === 'manual'
                    ? 'w-12 h-12 bg-[#F7D15C] text-[#1A1A1A] border-[#1A1A1A] group-hover:bg-[#1A1A1A] group-hover:text-white'
                    : 'w-12 h-12 bg-[#6E46F4] text-white border-white group-hover:bg-[#1A1A1A]'
                }`}
              >
                <ChevronUp className={`${isGuidedNext ? 'w-8 h-8' : 'w-7 h-7'} stroke-[3] -mt-0.5`} />
              </span>

              <span
                className={`max-w-[180px] truncate rounded-full border px-3 py-0.5 text-[11px] font-bold leading-tight whitespace-nowrap transition-colors duration-150 ${
                  isGuidedNext
                    ? 'bg-[#1A1A1A] text-[#C7DE74] border-[#C7DE74]'
                    : isSelected
                    ? 'bg-[#1A1A1A] text-white border-white'
                    : isUnlinked
                    ? 'bg-white text-[#872E26] border-dashed border-[#D05B50]'
                    : 'bg-white text-[#1A1A1A] border-[#1A1A1A]/15 group-hover:bg-[#1A1A1A] group-hover:text-white'
                }`}
              >
                {isGuidedNext ? `NEXT · ${mark.label}` : mark.label}
                {isUnlinked
                  ? ' · Unlinked'
                  : mark.distanceMeters != null
                  ? ` · ${Math.round(mark.distanceMeters)} m`
                  : ''}
              </span>
            </button>
          );
        })}

      {/* Bottom Controls Bar */}
      {!hideBottomControls && (
        <div className={`absolute bottom-4 left-4 flex items-center gap-2 z-20 pointer-events-none ${studioMode ? '' : 'right-3 justify-between'}`}>
          <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-vanilla-light/95 border border-greige shadow-nb-sm p-1">
            <button
              type="button"
              onClick={() => handleZoom(-10)}
              className="w-8 h-8 rounded-full hover:bg-gold flex items-center justify-center text-bordeaux"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(10)}
              className="w-8 h-8 rounded-full hover:bg-gold flex items-center justify-center text-bordeaux"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setAutoRotate((v) => !v)}
              className={`w-8 h-8 rounded-full flex items-center justify-center ${
                autoRotate ? 'bg-teal text-vanilla' : 'hover:bg-gold text-bordeaux'
              }`}
              aria-label={autoRotate ? 'Pause auto-rotate' : 'Start auto-rotate'}
            >
              {autoRotate ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="w-8 h-8 rounded-full hover:bg-gold flex items-center justify-center text-bordeaux"
              aria-label="Reset to starting direction"
              title="Reset to starting facing direction"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-vanilla-light/95 border border-greige shadow-nb-sm px-3.5 py-2 text-xs font-extrabold text-bordeaux hover:bg-gold"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {isFullscreen ? 'Exit' : 'Fullscreen'}
          </button>
        </div>
      )}

      {/* Initial-load-only overlay (never shown when jumping between spheres) */}
      {loading && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#1A1A1A]/95 text-[#F2F1E8] gap-2">
          <Loader2 className="w-7 h-7 animate-spin text-[#F7D15C]" />
          <p className="text-xs font-bold">Loading 360° photo sphere...</p>
        </div>
      )}

      {loadError && !loading && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#1A1A1A]/95 text-[#F2F1E8] px-6 text-center gap-2">
          <p className="text-sm font-black text-[#F7D15C]">360° Viewer Error</p>
          <p className="text-xs text-[#F2F1E8]/85">{loadError}</p>
        </div>
      )}
    </div>
  );
});
