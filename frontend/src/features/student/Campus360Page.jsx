import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Camera, Compass, MapPin, Navigation2 } from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { PhotoSphereViewer360, preloadPhotoSphere, requestGyroPermission } from '../../components/PhotoSphereViewer360';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { formatCoords } from '../../utils/formatters';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export function Campus360Page() {
  const isDesktop = useIsDesktop();
  const [panoramas, setPanoramas] = useState([]);
  const [panoramaPaths, setPanoramaPaths] = useState([]);
  const [hazards, setHazards] = useState([]);
  const [activePano, setActivePano] = useState(null);
  const [navHistory, setNavHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [gyroNote, setGyroNote] = useState('');

  const handleToggleGyro = useCallback(async () => {
    if (gyroEnabled) {
      setGyroEnabled(false);
      setGyroNote('');
      return;
    }
    const perm = await requestGyroPermission();
    if (perm === 'unsupported') {
      setGyroNote('Gyroscope is not supported on this device or browser.');
      return;
    }
    if (perm === 'denied') {
      setGyroNote('Motion sensor permission denied. Enable it in browser settings.');
      return;
    }
    setGyroNote('');
    setGyroEnabled(true);
  }, [gyroEnabled]);

  const goToPano = useCallback(
    (target, { pushHistory = true } = {}) => {
      if (!target) return;
      setActivePano((prev) => {
        if (pushHistory && prev && prev.panoId !== target.panoId) {
          setNavHistory((hist) => {
            const trimmed = hist[hist.length - 1] === prev.panoId ? hist : [...hist, prev.panoId];
            return trimmed.slice(-12);
          });
        }
        return target;
      });
    },
    []
  );

  const goBack = useCallback(() => {
    setNavHistory((hist) => {
      if (hist.length === 0) return hist;
      const prevId = hist[hist.length - 1];
      const found = panoramas.find((p) => p.panoId === prevId);
      if (found) setActivePano(found);
      return hist.slice(0, -1);
    });
  }, [panoramas]);

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const [panoRes, hazRes] = await Promise.allSettled([
        api.getPanoramas(),
        api.getNearbyHazards(),
      ]);
      if (panoRes.status === 'fulfilled') {
        const list = panoRes.value?.panoramas || [];
        setPanoramas(list);
        setPanoramaPaths(panoRes.value?.paths || []);
        setActivePano((prev) => {
          if (!prev) return list[0] || null;
          return list.find((p) => p.panoId === prev.panoId) || list[0] || null;
        });
      } else if (!silent) {
        setError(panoRes.reason?.message || 'Unable to load 360° campus views.');
      }
      if (hazRes.status === 'fulfilled') {
        setHazards(hazRes.value?.hazards || []);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useLiveRefresh(() => loadData({ silent: true }), { intervalMs: 10000 });

  // Preload connected neighbor spheres first, then remaining campus views for instant 0ms jumps
  useEffect(() => {
    if (!activePano || panoramas.length === 0) return undefined;
    const connectedIds = new Set([
      ...(activePano.hotspots || []).map((h) => h.targetPanoId).filter(Boolean),
      ...(activePano.neighbors || []).map((n) => n.panoId).filter(Boolean),
    ]);
    panoramas.forEach((p) => {
      if (connectedIds.has(p.panoId) && p.imageUrl) {
        preloadPhotoSphere(p.imageUrl);
      }
    });
    const timer = window.setTimeout(() => {
      panoramas.forEach((p) => {
        if (p.panoId !== activePano.panoId && !connectedIds.has(p.panoId) && p.imageUrl) {
          preloadPhotoSphere(p.imageUrl);
        }
      });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [activePano, panoramas]);

  // Mobile (< lg): Pure edge-to-edge full-screen 360° view with top place capsule + Gyro capsule
  if (!isDesktop) {
    if (loading || error || panoramas.length === 0 || !activePano) {
      return (
        <div className="min-h-dvh bg-[#F2F1E8] px-4 pt-8 pb-28 flex flex-col justify-center">
          {loading && <LoadingState message="Loading 360° campus view..." />}
          {!loading && error && <ErrorState message={error} onRetry={loadData} />}
          {!loading && !error && panoramas.length === 0 && (
            <EmptyState
              icon={Camera}
              title="No 360° campus views yet"
              description="Your institution administrator can upload photo spheres from the Campus 360° editor."
            />
          )}
        </div>
      );
    }

    return (
      <div className="fixed inset-0 z-10 h-dvh w-full bg-[#1A1A1A] overflow-hidden">
        <PhotoSphereViewer360
          src={activePano.imageUrl}
          title={activePano.title}
          headingOffsetDeg={activePano.headingDeg || 0}
          initialYaw={activePano.initialYaw ?? 0}
          initialPitch={activePano.initialPitch ?? 0}
          hotspots={activePano.hotspots || []}
          neighbors={activePano.neighbors || []}
          onNavigateNeighbor={(nid) => {
            const target = panoramas.find((p) => p.panoId === nid);
            if (target) goToPano(target);
          }}
          gyroEnabled={gyroEnabled}
          onGyroStatus={setGyroNote}
          studioMode
          hideOverlayTitle
          hideCompass
          hideBottomControls
          className="w-full h-full"
        />

        {/* Top-center capsule showing current place name */}
        <div className="absolute top-[max(1rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-30 max-w-[88vw]">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#F2F1E8]/95 border border-[#D7D4C5] pl-3.5 pr-4 py-2 text-[#1A1A1A] max-w-full">
            {navHistory.length > 0 && (
              <button
                type="button"
                onClick={goBack}
                className="w-6 h-6 -ml-1.5 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center shrink-0"
                aria-label="Go back to previous view"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            )}
            <MapPin className="w-3.5 h-3.5 text-[#6E46F4] shrink-0" />
            <span className="text-xs font-bold tracking-tight truncate">{activePano.title}</span>
          </div>
        </div>

        {/* Optional sensor notice toast right above Gyro capsule */}
        {gyroNote && (
          <div className="absolute bottom-[calc(8.75rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-30 max-w-[86vw]">
            <p className="rounded-full bg-[#1A1A1A]/95 border border-[#D05B50] px-3.5 py-1.5 text-[11px] font-semibold text-white text-center whitespace-normal leading-tight">
              {gyroNote}
            </p>
          </div>
        )}

        {/* Gyro capsule button positioned just above the floating bottom navigation */}
        <div className="absolute bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-30">
          <button
            type="button"
            onClick={handleToggleGyro}
            aria-pressed={gyroEnabled}
            className={`inline-flex items-center gap-2 rounded-full border px-5 py-2.5 text-xs font-bold tracking-wide transition-colors ${
              gyroEnabled
                ? 'bg-[#1A1A1A] text-[#F7D15C] border-[#F7D15C]'
                : 'bg-[#F2F1E8]/95 text-[#1A1A1A] border-[#D7D4C5]'
            }`}
          >
            <Compass className={`w-4 h-4 ${gyroEnabled ? 'text-[#F7D15C]' : 'text-[#6E46F4]'}`} />
            <span>Gyro</span>
            <span
              className={`w-2 h-2 rounded-full ${gyroEnabled ? 'bg-[#C7DE74]' : 'bg-[#B5B1A3]'}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>
    );
  }

  // Desktop (>= lg): Full interactive 360° tour with 2D campus map and directory
  return (
    <div className="space-y-5 animate-cw-fade">
      <div className="flex items-start justify-between gap-4">
        <div>
          <span className="cw-tag bg-teal-soft text-teal-deep mb-2">Interactive Street View</span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            360° Campus Navigation
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            Explore campus pathways in 360°. Drag to look around, click floating arrows to move
            between views, and spot verified road hazards on the map.
          </p>
        </div>
        {!loading && !error && activePano && (
          <button
            type="button"
            onClick={handleToggleGyro}
            aria-pressed={gyroEnabled}
            className={`shrink-0 inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold transition-colors ${
              gyroEnabled
                ? 'bg-[#1A1A1A] text-[#F7D15C] border-[#1A1A1A]'
                : 'bg-white text-[#1A1A1A] border-[#D7D4C5] hover:bg-[#F2F1E8]'
            }`}
          >
            <Compass className={`w-4 h-4 ${gyroEnabled ? 'text-[#F7D15C]' : 'text-[#6E46F4]'}`} />
            <span>Gyro</span>
            <span
              className={`w-2 h-2 rounded-full ${gyroEnabled ? 'bg-[#C7DE74]' : 'bg-[#B5B1A3]'}`}
              aria-hidden="true"
            />
          </button>
        )}
      </div>

      {gyroNote && (
        <div className="rounded-2xl bg-[#1A1A1A] text-white border border-[#D05B50] px-4 py-2 text-xs font-semibold">
          {gyroNote}
        </div>
      )}

      {loading && <LoadingState message="Loading 360° campus tour..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadData} />}

      {!loading && !error && panoramas.length === 0 && (
        <EmptyState
          icon={Camera}
          title="No 360° campus views uploaded yet"
          description="Your institution administrator can add real equirectangular photo spheres from the Campus 360° admin panel."
        />
      )}

      {!loading && !error && panoramas.length > 0 && activePano && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Primary 360° Viewer */}
          <div className="xl:col-span-8 space-y-4">
            {navHistory.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-oat-light border border-greige px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={goBack}
                  className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux py-1.5 px-3.5 text-xs"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Path Back
                </button>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-charcoal-light">
                  {navHistory.slice(-4).map((hid, idx) => {
                    const node = panoramas.find((p) => p.panoId === hid);
                    if (!node) return null;
                    return (
                      <button
                        key={`${hid}-${idx}`}
                        type="button"
                        onClick={() => {
                          setActivePano(node);
                          setNavHistory((prev) => prev.slice(0, prev.lastIndexOf(hid)));
                        }}
                        className="rounded-full bg-vanilla-light border border-greige px-2.5 py-1 hover:bg-gold-soft text-bordeaux"
                      >
                        {node.title} →
                      </button>
                    );
                  })}
                  <span className="rounded-full bg-gold-soft border border-greige px-2.5 py-1 text-bordeaux font-black">
                    {activePano.title}
                  </span>
                </div>
              </div>
            )}

            <PhotoSphereViewer360
              src={activePano.imageUrl}
              title={activePano.title}
              subtitle={activePano.description || formatCoords(activePano.latitude, activePano.longitude)}
              headingOffsetDeg={activePano.headingDeg || 0}
              initialYaw={activePano.initialYaw ?? 0}
              initialPitch={activePano.initialPitch ?? 0}
              hotspots={activePano.hotspots || []}
              neighbors={activePano.neighbors || []}
              gyroEnabled={gyroEnabled}
              onGyroStatus={setGyroNote}
              onNavigateNeighbor={(nid) => {
                const target = panoramas.find((p) => p.panoId === nid);
                if (target) goToPano(target);
              }}
              className="h-[400px] sm:h-[500px] xl:h-[560px]"
            />

            {/* Quick Jump Chips (uses exact placed marks when configured) */}
            {((activePano.hotspots || []).length > 0 || (activePano.neighbors || []).length > 0) && (
              <div className="cw-card p-4 space-y-2">
                <p className="cw-label mb-0 flex items-center gap-1.5">
                  <Navigation2 className="w-3.5 h-3.5 text-teal" />
                  Walk to Connected View
                </p>
                <div className="flex flex-wrap gap-2">
                  {((activePano.hotspots || []).length > 0
                    ? activePano.hotspots.map((hs) => ({
                        key: hs.hotspotId,
                        panoId: hs.targetPanoId,
                        title: hs.label || hs.targetTitle,
                        distanceMeters: hs.distanceMeters,
                      }))
                    : (activePano.neighbors || []).map((n) => ({
                        key: n.panoId,
                        panoId: n.panoId,
                        title: n.title,
                        distanceMeters: n.distanceMeters,
                      }))
                  ).map((n) => (
                    <button
                      key={n.key}
                      type="button"
                      onClick={() => {
                        const target = panoramas.find((p) => p.panoId === n.panoId);
                        if (target) goToPano(target);
                      }}
                      className="cw-pill-btn bg-gold-soft text-bordeaux hover:bg-gold py-2 px-4 text-xs"
                    >
                      <Navigation2 className="w-3.5 h-3.5 text-cherry" />
                      {n.title}
                      {n.distanceMeters != null && (
                        <span className="opacity-75">· {Math.round(n.distanceMeters)} m</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Campus Map + View Directory */}
          <div className="xl:col-span-4 space-y-4">
            <div className="cw-card p-4 space-y-2.5">
              <p className="cw-label mb-0 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-teal" />
                Campus Map (360° Pins + Verified Hazards)
              </p>
              <LeafletMapView
                panoramas={panoramas}
                panoramaPaths={panoramaPaths}
                activePanoramaId={activePano.panoId}
                hazards={hazards}
                onSelectPanorama={(p) => goToPano(p)}
                className="h-[280px] sm:h-[320px]"
              />
            </div>

            <div className="cw-card p-4 space-y-2">
              <p className="cw-label mb-0">All Campus Views ({panoramas.length})</p>
              <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-1">
                {panoramas.map((p) => {
                  const isActive = p.panoId === activePano.panoId;
                  return (
                    <button
                      key={p.panoId}
                      type="button"
                      onClick={() => goToPano(p)}
                      className={`w-full text-left rounded-2xl border border-greige px-3.5 py-2.5 transition-colors ${
                        isActive ? 'bg-gold-soft shadow-nb-sm' : 'bg-oat-light hover:bg-vanilla-light'
                      }`}
                    >
                      <p className="text-xs font-extrabold text-bordeaux truncate">{p.title}</p>
                      <p className="text-[11px] font-semibold text-greige-dark truncate">
                        {(p.neighbors || []).length} connected path(s)
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
