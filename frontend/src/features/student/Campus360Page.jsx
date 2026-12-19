import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Camera, MapPin, Navigation2 } from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { PhotoSphereViewer360 } from '../../components/PhotoSphereViewer360';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { formatCoords } from '../../utils/formatters';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';

export function Campus360Page() {
  const [panoramas, setPanoramas] = useState([]);
  const [panoramaPaths, setPanoramaPaths] = useState([]);
  const [hazards, setHazards] = useState([]);
  const [activePano, setActivePano] = useState(null);
  const [navHistory, setNavHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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

  return (
    <div className="space-y-5 animate-cw-fade">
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
              key={activePano.panoId}
              src={activePano.imageUrl}
              title={activePano.title}
              subtitle={activePano.description || formatCoords(activePano.latitude, activePano.longitude)}
              headingOffsetDeg={activePano.headingDeg || 0}
              initialYaw={activePano.initialYaw ?? 0}
              initialPitch={activePano.initialPitch ?? 0}
              hotspots={activePano.hotspots || []}
              neighbors={activePano.neighbors || []}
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
