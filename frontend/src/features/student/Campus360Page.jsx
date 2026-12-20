import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Compass,
  MapPin,
  Navigation2,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import {
  PhotoSphereViewer360,
  preloadPhotoSphere,
  requestGyroPermission,
} from '../../components/PhotoSphereViewer360';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { findSafestCampusPath } from '../../utils/campusGraph';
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
  const [searchParams, setSearchParams] = useSearchParams();
  const searchInputRef = useRef(null);

  const [panoramas, setPanoramas] = useState([]);
  const [panoramaPaths, setPanoramaPaths] = useState([]);
  const [hazards, setHazards] = useState([]);
  const [activePano, setActivePano] = useState(null);
  const [navHistory, setNavHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [gyroNote, setGyroNote] = useState('');

  // Dynamic Island expandable search + safest/easiest arrow guidance state
  const [islandOpen, setIslandOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [guidedDestId, setGuidedDestId] = useState(null);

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

  const goToPano = useCallback((target, { pushHistory = true } = {}) => {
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
  }, []);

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

  // Support deep-link from voice assistant: /student/360?dest=<panoId>
  useEffect(() => {
    const destParam = searchParams.get('dest');
    if (destParam && panoramas.some((p) => p.panoId === destParam)) {
      setGuidedDestId(destParam);
      const next = new URLSearchParams(searchParams);
      next.delete('dest');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, panoramas, setSearchParams]);

  // Focus search input when Dynamic Island expands
  useEffect(() => {
    if (islandOpen) {
      const t = window.setTimeout(() => searchInputRef.current?.focus(), 140);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [islandOpen]);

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

  const filteredPanoramas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return panoramas;
    return panoramas.filter(
      (p) =>
        (p.title || '').toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
    );
  }, [panoramas, searchQuery]);

  const guidedDestPano = useMemo(
    () => panoramas.find((p) => p.panoId === guidedDestId) || null,
    [panoramas, guidedDestId]
  );

  const guidedPath = useMemo(() => {
    if (!activePano || !guidedDestId) return null;
    return findSafestCampusPath(panoramas, hazards, activePano.panoId, guidedDestId);
  }, [panoramas, hazards, activePano, guidedDestId]);

  const startGuidanceTo = useCallback((pano) => {
    if (!pano) return;
    setGuidedDestId(pano.panoId);
    setSearchQuery('');
    setIslandOpen(false);
  }, []);

  const clearGuidance = useCallback(() => {
    setGuidedDestId(null);
    setSearchQuery('');
  }, []);

  const guidanceSummaryBadge = guidedDestPano && guidedPath ? (
    guidedPath.arrived ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#C7DE74] text-[#1A1A1A] px-2.5 py-0.5 text-[10px] font-bold">
        <CheckCircle2 className="w-3 h-3" />
        Arrived
      </span>
    ) : !guidedPath.found ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#D05B50] text-white px-2.5 py-0.5 text-[10px] font-bold">
        No linked path
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F7D15C] text-[#1A1A1A] px-2.5 py-0.5 text-[10px] font-bold shrink-0">
        {guidedPath.hops} {guidedPath.hops === 1 ? 'step' : 'steps'}
      </span>
    )
  ) : null;

  // Mobile (< lg): Pure edge-to-edge full-screen 360° view with expandable Dynamic Island + Gyro capsule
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
          guidedTargetPanoId={guidedPath?.found && !guidedPath.arrived ? guidedPath.nextHopId : null}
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

        {/* Backdrop to collapse Dynamic Island when tapping outside */}
        {islandOpen && (
          <button
            type="button"
            aria-label="Close campus search"
            onClick={() => setIslandOpen(false)}
            className="fixed inset-0 z-20 bg-black/35"
          />
        )}

        {/* Expandable Dynamic Island Capsule (Top-Center) */}
        <div
          className={`absolute top-[max(0.9rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-30 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            islandOpen ? 'w-[92vw] max-w-md' : 'max-w-[90vw]'
          }`}
        >
          {!islandOpen ? (
            <button
              type="button"
              onClick={() => setIslandOpen(true)}
              className="inline-flex items-center gap-2 rounded-full bg-[#1A1A1A]/95 border border-white/20 text-[#F2F1E8] pl-3 pr-3.5 py-2 shadow-lg max-w-full"
              aria-expanded="false"
              aria-label="Search locations inside 360° campus view"
            >
              {navHistory.length > 0 && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    goBack();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation();
                      goBack();
                    }
                  }}
                  className="w-6 h-6 -ml-1 rounded-full bg-white/15 text-white flex items-center justify-center shrink-0"
                  aria-label="Go back to previous view"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </span>
              )}
              <MapPin className="w-3.5 h-3.5 text-[#F7D15C] shrink-0" />
              <span className="text-xs font-bold tracking-tight truncate max-w-[48vw]">
                {guidedDestPano && guidedPath && !guidedPath.arrived
                  ? `${activePano.title} → ${guidedDestPano.title}`
                  : activePano.title}
              </span>
              {guidanceSummaryBadge}
              <Search className="w-3.5 h-3.5 text-[#F2F1E8]/75 shrink-0" />
            </button>
          ) : (
            <div className="rounded-[1.75rem] bg-[#1A1A1A]/96 backdrop-blur-md border border-white/20 text-[#F2F1E8] p-3.5 shadow-2xl space-y-3">
              {/* Top row: current location + close */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-[#F7D15C] shrink-0" />
                  <p className="text-xs font-bold truncate">
                    Now at: <span className="text-[#F7D15C]">{activePano.title}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIslandOpen(false)}
                  className="w-7 h-7 rounded-full bg-white/15 flex items-center justify-center shrink-0"
                  aria-label="Collapse search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Search input */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#B5B1A3] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search inside 360° campus..."
                  className="w-full rounded-full bg-white/10 border border-white/15 pl-10 pr-4 py-2.5 text-xs font-semibold text-white placeholder:text-white/50 focus:outline-none focus:border-[#F7D15C]"
                />
              </div>

              {/* Active Guidance Summary */}
              {guidedDestPano && guidedPath && (
                <div className="rounded-2xl bg-white/10 border border-white/10 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-bold text-[#C7DE74] flex items-center gap-1.5 truncate">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      {guidedPath.arrived
                        ? `Arrived at ${guidedDestPano.title}`
                        : guidedPath.found
                        ? `Safest & easiest route to ${guidedDestPano.title}`
                        : `No linked 360° path to ${guidedDestPano.title}`}
                    </p>
                    <button
                      type="button"
                      onClick={clearGuidance}
                      className="text-[10px] font-bold text-[#F7D15C] shrink-0"
                    >
                      Clear
                    </button>
                  </div>
                  {guidedPath.found && !guidedPath.arrived && (
                    <>
                      <p className="text-[11px] text-white/80 leading-snug">
                        {guidedPath.pathNodes.map((n) => n.title).join(' → ')}
                      </p>
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                        <span className="rounded-full bg-[#F7D15C] text-[#1A1A1A] px-2 py-0.5">
                          {guidedPath.hops} {guidedPath.hops === 1 ? 'hop' : 'hops'}
                          {guidedPath.totalDistanceMeters != null
                            ? ` · ${guidedPath.totalDistanceMeters} m`
                            : ''}
                        </span>
                        {guidedPath.hazardsAvoided > 0 && (
                          <span className="rounded-full bg-[#C7DE74] text-[#1A1A1A] px-2 py-0.5">
                            Avoided {guidedPath.hazardsAvoided} verified hazard
                            {guidedPath.hazardsAvoided > 1 ? 's' : ''}
                          </span>
                        )}
                        {guidedPath.hazardsOnPath.length > 0 && (
                          <span className="rounded-full bg-[#D05B50] text-white px-2 py-0.5 inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            {guidedPath.hazardsOnPath.length} hazard nearby
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Filtered 360° Campus Locations List */}
              <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5">
                {filteredPanoramas.length === 0 ? (
                  <p className="text-xs text-white/60 text-center py-4">
                    No matching 360° location found.
                  </p>
                ) : (
                  filteredPanoramas.map((p) => {
                    const isHere = p.panoId === activePano.panoId;
                    const isTarget = p.panoId === guidedDestId;
                    return (
                      <button
                        key={p.panoId}
                        type="button"
                        onClick={() => (isHere ? setIslandOpen(false) : startGuidanceTo(p))}
                        className={`w-full text-left rounded-2xl px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                          isTarget
                            ? 'bg-[#C7DE74] text-[#1A1A1A]'
                            : isHere
                            ? 'bg-white/15 text-[#F7D15C]'
                            : 'bg-white/5 hover:bg-white/15 text-white'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold truncate">{p.title}</p>
                          {p.description && (
                            <p
                              className={`text-[10px] truncate ${
                                isTarget ? 'text-[#1A1A1A]/75' : 'text-white/55'
                              }`}
                            >
                              {p.description}
                            </p>
                          )}
                        </div>
                        <span className="text-[10px] font-bold shrink-0">
                          {isHere ? 'Here' : isTarget ? 'Guiding' : 'Guide →'}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Active Safest-Arrow Guidance Hint Bar right below collapsed Dynamic Island */}
        {!islandOpen && guidedDestPano && guidedPath && (
          <div className="absolute top-[calc(max(0.9rem,env(safe-area-inset-top))+2.9rem)] left-1/2 -translate-x-1/2 z-20 max-w-[90vw]">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#C7DE74]/95 border border-[#1A1A1A] px-3.5 py-1 text-[11px] font-bold text-[#1A1A1A]">
              {guidedPath.arrived ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Arrived at {guidedDestPano.title}</span>
                </>
              ) : guidedPath.found ? (
                <>
                  <Navigation2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Follow green arrow →{' '}
                    {panoramas.find((p) => p.panoId === guidedPath.nextHopId)?.title || 'next'}
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-[#872E26]" />
                  <span>No connected arrow path</span>
                </>
              )}
              <button
                type="button"
                onClick={clearGuidance}
                className="w-4 h-4 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center shrink-0"
                aria-label="Stop 360 guidance"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        )}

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

  // Desktop (>= lg): Full interactive 360° tour with search & safest/easiest arrow guidance + 2D campus map
  return (
    <div className="space-y-5 animate-cw-fade">
      <div className="flex items-start justify-between gap-4">
        <div>
          <span className="cw-tag bg-teal-soft text-teal-deep mb-2">Interactive Street View</span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            360° Campus Navigation
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            Search any indoor or campus location — arrows highlight the easiest and safest connected
            path avoiding verified hazards.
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
            {/* Desktop Search + Dynamic Safest-Route Banner */}
            <div className="cw-card p-3.5 space-y-3">
              <div className="relative">
                <Search className="w-4 h-4 text-[#66635A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search inside 360° campus to highlight easiest & safest arrows..."
                  className="cw-input pl-10 py-2.5 text-sm bg-[#F2F1E8]"
                />
              </div>

              {searchQuery.trim() && (
                <div className="flex flex-wrap gap-1.5">
                  {filteredPanoramas.length === 0 ? (
                    <span className="text-xs font-medium text-[#66635A] px-2">
                      No matching 360° location found.
                    </span>
                  ) : (
                    filteredPanoramas.slice(0, 8).map((p) => (
                      <button
                        key={p.panoId}
                        type="button"
                        onClick={() => startGuidanceTo(p)}
                        className="rounded-full bg-[#1A1A1A] text-white hover:bg-[#6E46F4] px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Navigation2 className="w-3 h-3 text-[#F7D15C]" />
                        {p.title}
                      </button>
                    ))
                  )}
                </div>
              )}

              {guidedDestPano && guidedPath && (
                <div className="rounded-2xl bg-[#C7DE74] text-[#1A1A1A] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      {guidedPath.arrived
                        ? `Arrived at ${guidedDestPano.title}!`
                        : guidedPath.found
                        ? `Guiding to ${guidedDestPano.title}: ${guidedPath.pathNodes.map((n) => n.title).join(' → ')}`
                        : `No connected 360° path found to ${guidedDestPano.title}`}
                    </p>
                    {guidedPath.found && !guidedPath.arrived && (
                      <p className="text-[11px] font-semibold opacity-80">
                        {guidedPath.hops} {guidedPath.hops === 1 ? 'step' : 'steps'}
                        {guidedPath.totalDistanceMeters != null
                          ? ` · ${guidedPath.totalDistanceMeters} m`
                          : ''}
                        {guidedPath.hazardsAvoided > 0
                          ? ` · Avoided ${guidedPath.hazardsAvoided} verified hazard(s)`
                          : guidedPath.hazardsOnPath.length > 0
                          ? ` · ${guidedPath.hazardsOnPath.length} hazard(s) on path`
                          : ' · Clear of verified hazards'}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={clearGuidance}
                    className="rounded-full bg-[#1A1A1A] text-white px-3 py-1 text-[11px] font-bold"
                  >
                    Clear Guide
                  </button>
                </div>
              )}
            </div>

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
              guidedTargetPanoId={guidedPath?.found && !guidedPath.arrived ? guidedPath.nextHopId : null}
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
                      className={`cw-pill-btn py-2 px-4 text-xs ${
                        guidedPath?.nextHopId === n.panoId
                          ? 'bg-[#C7DE74] text-[#1A1A1A] border border-[#1A1A1A]'
                          : 'bg-gold-soft text-bordeaux hover:bg-gold'
                      }`}
                    >
                      <Navigation2 className="w-3.5 h-3.5 text-cherry" />
                      {guidedPath?.nextHopId === n.panoId ? `NEXT · ${n.title}` : n.title}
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
                    <div
                      key={p.panoId}
                      className={`w-full rounded-2xl border border-greige px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                        isActive ? 'bg-gold-soft shadow-nb-sm' : 'bg-oat-light hover:bg-vanilla-light'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => goToPano(p)}
                        className="text-left min-w-0 flex-1"
                      >
                        <p className="text-xs font-extrabold text-bordeaux truncate">{p.title}</p>
                        <p className="text-[11px] font-semibold text-greige-dark truncate">
                          {(p.hotspots || []).length || (p.neighbors || []).length} connected path(s)
                        </p>
                      </button>
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => startGuidanceTo(p)}
                          className="rounded-full bg-[#1A1A1A] text-white px-2.5 py-1 text-[10px] font-bold shrink-0"
                        >
                          Guide
                        </button>
                      )}
                    </div>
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
