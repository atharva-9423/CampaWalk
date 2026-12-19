import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  Compass,
  Crosshair,
  Link2,
  Loader2,
  LocateFixed,
  MapPin,
  RotateCcw,
  Route,
  Save,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { PhotoSphereViewer360 } from '../../components/PhotoSphereViewer360';
import { SheetModal } from '../../components/SheetModal';
import { EmptyState, ErrorState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { formatCoords } from '../../utils/formatters';
import { emitDataUpdated, useLiveRefresh } from '../../hooks/useLiveRefresh';
import { requestFastLocation } from '../../utils/geolocation';

export function Campus360AdminPage() {
  const navigate = useNavigate();
  const [panoramas, setPanoramas] = useState([]);
  const [panoramaPaths, setPanoramaPaths] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Hybrid 2D Connected Path Editor state
  const [selectedEdge, setSelectedEdge] = useState(null); // { edgeKey, fromPanoId, toPanoId }
  const [drawWaypointsMode, setDrawWaypointsMode] = useState(false);
  const [draftWaypoints, setDraftWaypoints] = useState([]);
  const [savingPath, setSavingPath] = useState(false);

  // Currently selected node for 360° inspection / editing
  const [activePano, setActivePano] = useState(null);
  const [editLinks, setEditLinks] = useState([]);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editHeading, setEditHeading] = useState(0);
  const [savingEdit, setSavingEdit] = useState(false);

  // Add-new modal state
  const [addOpen, setAddOpen] = useState(false);
  const [pickedCoords, setPickedCoords] = useState(null);
  const [locatingPin, setLocatingPin] = useState(false);
  const [newFile, setNewFile] = useState(null);
  const [newPreviewUrl, setNewPreviewUrl] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newHeading, setNewHeading] = useState(0);
  const [newLinks, setNewLinks] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [stageText, setStageText] = useState('');
  const [formError, setFormError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const loadPanoramas = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getInstitutePanoramas();
      const list = res.panoramas || [];
      setPanoramas(list);
      setPanoramaPaths(res.paths || []);
      setActivePano((prev) => {
        if (!prev) return list[0] || null;
        return list.find((p) => p.panoId === prev.panoId) || list[0] || null;
      });
    } catch (err) {
      if (!silent) setError(err.message || 'Could not load 360° campus photo spheres.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPanoramas();
  }, [loadPanoramas]);

  useLiveRefresh(() => loadPanoramas({ silent: true }), { intervalMs: 10000 });

  useEffect(() => {
    if (activePano) {
      setEditTitle(activePano.title || '');
      setEditDesc(activePano.description || '');
      setEditHeading(Number(activePano.headingDeg) || 0);
      setEditLinks(activePano.connectedTo || []);
    }
  }, [activePano]);

  const handleFilePick = (e) => {
    setFormError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setFormError('Only JPEG, PNG, or WebP equirectangular images are allowed.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setFormError('File exceeds the 30 MB limit.');
      return;
    }
    if (newPreviewUrl) URL.revokeObjectURL(newPreviewUrl);
    setNewFile(file);
    setNewPreviewUrl(URL.createObjectURL(file));
  };

  const resetAddForm = () => {
    if (newPreviewUrl) URL.revokeObjectURL(newPreviewUrl);
    setNewFile(null);
    setNewPreviewUrl('');
    setNewTitle('');
    setNewDesc('');
    setNewHeading(0);
    setNewLinks([]);
    setFormError('');
    setStageText('');
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!pickedCoords) {
      setFormError('Click anywhere on the map first to place the 360° pin coordinates.');
      return;
    }
    if (!newFile) {
      setFormError('Please attach an equirectangular 360° photo sphere image.');
      return;
    }
    if (newTitle.trim().length < 2) {
      setFormError('Enter a clear spot title (e.g., Main Gate Entrance).');
      return;
    }

    setSubmitting(true);
    try {
      setStageText('Uploading original full-resolution 360° photo sphere chunks...');
      const upload = await api.uploadPanoramaImage(newFile);

      setStageText('Saving map node & linking neighbors...');
      const created = await api.createPanorama({
        image_id: upload.image_id,
        chunk_count: upload.chunk_count,
        content_type: upload.content_type,
        size_bytes: upload.size_bytes,
        width: upload.width,
        height: upload.height,
        title: newTitle.trim(),
        description: newDesc.trim(),
        latitude: pickedCoords.lat,
        longitude: pickedCoords.lng,
        heading_deg: Number(newHeading) || 0,
        connected_to: newLinks,
      });

      setAddOpen(false);
      resetAddForm();
      setPickedCoords(null);
      setActivePano(created);
      await loadPanoramas({ silent: true });
      emitDataUpdated();
      navigate(`/institute/360/editor/${created.panoId}`);
    } catch (err) {
      setFormError(err.message || 'Failed to add 360° photo sphere.');
    } finally {
      setSubmitting(false);
      setStageText('');
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!activePano) return;
    setSavingEdit(true);
    setSuccessMsg('');
    setError('');
    try {
      const updated = await api.updatePanorama(activePano.panoId, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        heading_deg: Number(editHeading) || 0,
        connected_to: editLinks,
      });
      setActivePano(updated);
      setSuccessMsg('Updated 360° node settings and navigation links.');
      await loadPanoramas({ silent: true });
      emitDataUpdated();
    } catch (err) {
      setError(err.message || 'Could not update 360° node.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteNode = async (pano) => {
    if (
      !window.confirm(
        `Permanently remove 360° node "${pano.title}" (${pano.panoId}) and its image chunks from Firebase?`
      )
    ) {
      return;
    }
    try {
      await api.deletePanorama(pano.panoId);
      setSuccessMsg(`Deleted "${pano.title}" from the campus map.`);
      if (activePano?.panoId === pano.panoId) setActivePano(null);
      await loadPanoramas({ silent: true });
      emitDataUpdated();
    } catch (err) {
      setError(err.message || 'Failed to delete 360° node.');
    }
  };

  const toggleLink = (list, setter, targetId) => {
    setter(list.includes(targetId) ? list.filter((id) => id !== targetId) : [...list, targetId]);
  };

  // Deduplicated undirected connected pairs for Hybrid 2D Path Editing
  const connectedEdges = (() => {
    const byId = new Map(panoramas.map((p) => [p.panoId, p]));
    const pathMap = new Map(panoramaPaths.map((ep) => [ep.edgeKey, ep]));
    const seen = new Set();
    const list = [];
    panoramas.forEach((p) => {
      (p.connectedTo || []).forEach((tid) => {
        const [firstId, secondId] = [p.panoId, tid].sort();
        const edgeKey = `${firstId}__${secondId}`;
        if (seen.has(edgeKey)) return;
        const a = byId.get(firstId);
        const b = byId.get(secondId);
        if (!a || !b) return;
        seen.add(edgeKey);
        const saved = pathMap.get(edgeKey);
        list.push({
          edgeKey,
          fromPanoId: firstId,
          toPanoId: secondId,
          fromTitle: a.title,
          toTitle: b.title,
          mode: saved?.mode || 'straight',
          waypoints: saved?.waypoints || [],
          distanceMeters: saved?.distanceMeters ?? null,
        });
      });
    });
    return list;
  })();

  const activeEdgeObj = selectedEdge
    ? connectedEdges.find((e) => e.edgeKey === selectedEdge.edgeKey) || null
    : null;

  const handleSelectEdge = (edge) => {
    setSelectedEdge({
      edgeKey: edge.edgeKey,
      fromPanoId: edge.fromPanoId,
      toPanoId: edge.toPanoId,
    });
    setDrawWaypointsMode(false);
    setDraftWaypoints(Array.isArray(edge.waypoints) ? edge.waypoints : []);
    setError('');
  };

  const handleSnapPath = async () => {
    if (!activeEdgeObj) return;
    setSavingPath(true);
    setError('');
    setSuccessMsg('');
    try {
      const saved = await api.snapPanoramaPath({
        from_pano_id: activeEdgeObj.fromPanoId,
        to_pano_id: activeEdgeObj.toPanoId,
      });
      setPanoramaPaths((prev) => [
        ...prev.filter((p) => p.edgeKey !== saved.edgeKey),
        saved,
      ]);
      setDrawWaypointsMode(false);
      setDraftWaypoints([]);
      setSuccessMsg(
        `Snapped "${activeEdgeObj.fromTitle} ↔ ${activeEdgeObj.toTitle}" to real OpenStreetMap footpath (${Math.round(saved.distanceMeters)} m).`
      );
      emitDataUpdated();
    } catch (err) {
      setError(err.message || 'Could not snap path to OpenStreetMap footpath.');
    } finally {
      setSavingPath(false);
    }
  };

  const handleSaveManualPath = async () => {
    if (!activeEdgeObj) return;
    setSavingPath(true);
    setError('');
    setSuccessMsg('');
    try {
      const saved = await api.savePanoramaPath({
        from_pano_id: activeEdgeObj.fromPanoId,
        to_pano_id: activeEdgeObj.toPanoId,
        mode: draftWaypoints.length > 0 ? 'manual' : 'straight',
        waypoints: draftWaypoints,
      });
      setPanoramaPaths((prev) => [
        ...prev.filter((p) => p.edgeKey !== saved.edgeKey),
        ...(saved.mode === 'straight' ? [] : [saved]),
      ]);
      setDrawWaypointsMode(false);
      setSuccessMsg(
        saved.mode === 'manual'
          ? `Saved custom 2D path (${draftWaypoints.length} waypoint(s), ${Math.round(saved.distanceMeters)} m).`
          : 'Reset path to straight line.'
      );
      emitDataUpdated();
    } catch (err) {
      setError(err.message || 'Failed to save custom 2D path.');
    } finally {
      setSavingPath(false);
    }
  };

  const handleResetStraight = async () => {
    if (!activeEdgeObj) return;
    setSavingPath(true);
    setError('');
    setSuccessMsg('');
    try {
      await api.savePanoramaPath({
        from_pano_id: activeEdgeObj.fromPanoId,
        to_pano_id: activeEdgeObj.toPanoId,
        mode: 'straight',
        waypoints: [],
      });
      setPanoramaPaths((prev) => prev.filter((p) => p.edgeKey !== activeEdgeObj.edgeKey));
      setDraftWaypoints([]);
      setDrawWaypointsMode(false);
      setSuccessMsg('Reset connection back to a straight line.');
      emitDataUpdated();
    } catch (err) {
      setError(err.message || 'Failed to reset path.');
    } finally {
      setSavingPath(false);
    }
  };

  return (
    <div className="space-y-5 animate-cw-fade">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <span className="cw-tag bg-teal-soft text-teal-deep mb-2">Admin Studio · 360°</span>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-bordeaux">
            Campus 360° Navigation
          </h1>
          <p className="text-sm font-medium text-charcoal-light mt-1">
            Click anywhere on the map to pin a photo sphere, link nearby spots, calibrate compass
            north, or remove outdated views.
          </p>
        </div>
      </div>

      {successMsg && (
        <div className="rounded-2xl bg-sage-soft border-[1.5px] border-sage px-4 py-3 text-sm text-sage-deep font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {successMsg}
        </div>
      )}

      {loading && <LoadingState message="Loading campus 360° photo spheres..." />}
      {!loading && error && <ErrorState message={error} onRetry={loadPanoramas} />}

      {!loading && !error && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Left: Interactive Campus Map */}
          <div className="xl:col-span-5 space-y-4">
            <div className="cw-card p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase tracking-wider text-bordeaux flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-teal" />
                  Pin Map ({panoramas.length})
                </h2>
                <button
                  type="button"
                  disabled={locatingPin}
                  onClick={() => {
                    setError('');
                    setLocatingPin(true);
                    requestFastLocation(
                      ({ lat, lng }) => {
                        setPickedCoords({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
                        setLocatingPin(false);
                        setAddOpen(true);
                      },
                      (msg) => {
                        setLocatingPin(false);
                        setError(msg);
                      }
                    );
                  }}
                  className="rounded-full bg-teal text-vanilla border border-greige px-3 py-1 text-[11px] font-extrabold hover:bg-bordeaux inline-flex items-center gap-1 disabled:opacity-60"
                >
                  {locatingPin ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <LocateFixed className="w-3 h-3" />
                  )}
                  {locatingPin ? 'Locating...' : 'Pin My Location'}
                </button>
              </div>
              {drawWaypointsMode && activeEdgeObj && (
                <div className="rounded-xl bg-gold-soft border-[1.5px] border-cherry px-3 py-2 text-[11px] font-extrabold text-bordeaux">
                  Drawing waypoints for <strong>{activeEdgeObj.fromTitle} ↔ {activeEdgeObj.toTitle}</strong>.
                  Click points along the walkway on the map below, then press <strong>Save Path</strong>.
                </div>
              )}
              <LeafletMapView
                panoramas={panoramas}
                panoramaPaths={panoramaPaths}
                activePanoramaId={activePano?.panoId}
                activeEdgeKey={activeEdgeObj?.edgeKey || null}
                draftWaypoints={drawWaypointsMode ? draftWaypoints : []}
                pickedLocation={drawWaypointsMode ? null : pickedCoords}
                onPickLocation={(pt) => {
                  if (drawWaypointsMode && activeEdgeObj) {
                    setDraftWaypoints((prev) => [
                      ...prev,
                      [Number(pt.lat.toFixed(6)), Number(pt.lng.toFixed(6))],
                    ]);
                  } else {
                    setPickedCoords(pt);
                    setAddOpen(true);
                  }
                }}
                onSelectPanorama={(p) => {
                  if (!drawWaypointsMode) setActivePano(p);
                }}
                onSelectEdge={handleSelectEdge}
                className="h-[340px] sm:h-[400px]"
              />
            </div>

            {/* Hybrid 2D Connected Path Geometry Editor */}
            {connectedEdges.length > 0 && (
              <div className="cw-card p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="cw-label mb-0 flex items-center gap-1.5">
                    <Route className="w-3.5 h-3.5 text-teal" />
                    2D Path Shape ({connectedEdges.length})
                  </h3>
                  <span className="text-[10px] font-bold text-greige-dark">
                    Click line or select below
                  </span>
                </div>

                <div className="space-y-1.5 max-h-[170px] overflow-y-auto pr-1">
                  {connectedEdges.map((edge) => {
                    const isSel = activeEdgeObj?.edgeKey === edge.edgeKey;
                    const modeLabel =
                      edge.mode === 'snapped_footpath'
                        ? 'OSM Footpath'
                        : edge.mode === 'manual'
                        ? `Manual (${edge.waypoints.length} pts)`
                        : 'Straight';
                    return (
                      <button
                        key={edge.edgeKey}
                        type="button"
                        onClick={() => handleSelectEdge(edge)}
                        className={`w-full text-left rounded-xl border border-greige px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                          isSel ? 'bg-gold-soft shadow-nb-sm' : 'bg-oat-light hover:bg-vanilla-light'
                        }`}
                      >
                        <span className="text-xs font-extrabold text-bordeaux truncate">
                          {edge.fromTitle} ↔ {edge.toTitle}
                        </span>
                        <span className="rounded-full bg-vanilla-light border border-greige px-2 py-0.5 text-[10px] font-bold text-teal-deep whitespace-nowrap">
                          {modeLabel}
                          {edge.distanceMeters != null ? ` · ${Math.round(edge.distanceMeters)} m` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {activeEdgeObj && (
                  <div className="rounded-2xl bg-oat-light border border-greige/80 p-3 space-y-2.5">
                    <p className="text-[11px] font-black text-bordeaux truncate">
                      Editing: {activeEdgeObj.fromTitle} ↔ {activeEdgeObj.toTitle}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={savingPath}
                        onClick={handleSnapPath}
                        className="cw-pill-btn bg-teal text-vanilla hover:bg-bordeaux py-1.5 px-3 text-[11px]"
                      >
                        {savingPath ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Route className="w-3 h-3" />
                        )}
                        Snap to Footpath
                      </button>

                      <button
                        type="button"
                        disabled={savingPath}
                        onClick={() => {
                          if (drawWaypointsMode) {
                            setDrawWaypointsMode(false);
                          } else {
                            setDraftWaypoints(activeEdgeObj.waypoints || []);
                            setDrawWaypointsMode(true);
                          }
                        }}
                        className={`cw-pill-btn py-1.5 px-3 text-[11px] ${
                          drawWaypointsMode
                            ? 'bg-cherry text-vanilla'
                            : 'bg-gold text-bordeaux hover:bg-vanilla'
                        }`}
                      >
                        <MapPin className="w-3 h-3" />
                        {drawWaypointsMode ? 'Stop Drawing' : 'Draw Waypoints'}
                      </button>

                      {activeEdgeObj.mode !== 'straight' && (
                        <button
                          type="button"
                          disabled={savingPath}
                          onClick={handleResetStraight}
                          className="cw-pill-btn bg-vanilla-light text-bordeaux hover:bg-mutedred-soft py-1.5 px-3 text-[11px]"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset
                        </button>
                      )}
                    </div>

                    {drawWaypointsMode && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-greige-light">
                        <span className="text-[11px] font-bold text-charcoal-light mr-1">
                          {draftWaypoints.length} point(s)
                        </span>
                        <button
                          type="button"
                          disabled={draftWaypoints.length === 0}
                          onClick={() => setDraftWaypoints((prev) => prev.slice(0, -1))}
                          className="rounded-full bg-vanilla-light border border-greige px-2.5 py-1 text-[10px] font-bold disabled:opacity-40 inline-flex items-center gap-1"
                        >
                          <Undo2 className="w-3 h-3" />
                          Undo
                        </button>
                        <button
                          type="button"
                          disabled={draftWaypoints.length === 0}
                          onClick={() => setDraftWaypoints([])}
                          className="rounded-full bg-vanilla-light border border-greige px-2.5 py-1 text-[10px] font-bold disabled:opacity-40"
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          disabled={savingPath}
                          onClick={handleSaveManualPath}
                          className="rounded-full bg-cherry text-vanilla border border-greige px-3 py-1 text-[10px] font-extrabold inline-flex items-center gap-1 hover:bg-bordeaux"
                        >
                          <Save className="w-3 h-3" />
                          Save Path
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* List of existing 360° nodes */}
            <div className="cw-card p-4 space-y-2.5">
              <h3 className="cw-label mb-0">Placed Photo Spheres ({panoramas.length})</h3>
              {panoramas.length === 0 ? (
                <EmptyState
                  icon={Camera}
                  title="No 360° photo spheres added yet"
                  description="Click anywhere on the campus map above or press 'Add 360° Photo Sphere' to upload your first St. Vincent Pallotti College panorama."
                />
              ) : (
                <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                  {panoramas.map((p) => {
                    const isActive = activePano?.panoId === p.panoId;
                    return (
                      <div
                        key={p.panoId}
                        className={`rounded-2xl border border-greige p-3 flex items-center justify-between gap-2 transition-colors ${
                          isActive ? 'bg-gold-soft shadow-nb-sm' : 'bg-oat-light hover:bg-vanilla-light'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActivePano(p)}
                          className="min-w-0 text-left flex-1"
                        >
                          <p className="text-sm font-extrabold text-bordeaux truncate">{p.title}</p>
                          <p className="text-[11px] font-semibold text-greige-dark truncate">
                            {p.width && p.height ? `${p.width}×${p.height} px · ` : ''}
                            {(p.hotspots || []).length} mark(s) · {(p.neighbors || []).length}{' '}
                            link(s)
                          </p>
                        </button>
                        <Link
                          to={`/institute/360/editor/${p.panoId}`}
                          className="cw-icon-btn w-8 h-8 bg-gold-soft text-bordeaux hover:bg-gold shrink-0"
                          title={`Open 360° Path Editor for ${p.title}`}
                          aria-label={`Edit marks for ${p.title}`}
                        >
                          <Crosshair className="w-3.5 h-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDeleteNode(p)}
                          className="cw-icon-btn w-8 h-8 bg-mutedred-soft text-mutedred-deep hover:bg-mutedred hover:text-vanilla shrink-0"
                          aria-label={`Delete ${p.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Live 360° Preview & Calibration Panel */}
          <div className="xl:col-span-7 space-y-4">
            {activePano ? (
              <>
                <PhotoSphereViewer360
                  key={activePano.panoId}
                  src={activePano.imageUrl}
                  title={activePano.title}
                  subtitle={activePano.description || formatCoords(activePano.latitude, activePano.longitude)}
                  headingOffsetDeg={editHeading}
                  initialYaw={activePano.initialYaw ?? 0}
                  initialPitch={activePano.initialPitch ?? 0}
                  hotspots={activePano.hotspots || []}
                  neighbors={activePano.neighbors || []}
                  onNavigateNeighbor={(nid) => {
                    const found = panoramas.find((p) => p.panoId === nid);
                    if (found) setActivePano(found);
                  }}
                  className="h-[380px] sm:h-[460px]"
                />

                <form onSubmit={handleSaveEdit} className="cw-card p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-black text-bordeaux flex items-center gap-1.5">
                      <Compass className="w-4 h-4 text-teal" />
                      Edit &amp; Link Navigation — {activePano.panoId}
                    </h3>
                    <button
                      type="button"
                      onClick={() => handleDeleteNode(activePano)}
                      className="cw-pill-btn bg-mutedred text-vanilla hover:bg-bordeaux py-1.5 px-3.5 text-xs"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="cw-label" htmlFor="edit-pano-title">
                        Location title
                      </label>
                      <input
                        id="edit-pano-title"
                        type="text"
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="cw-input"
                      />
                    </div>
                    <div>
                      <label className="cw-label" htmlFor="edit-pano-heading">
                        North Heading Offset ({editHeading}°)
                      </label>
                      <input
                        id="edit-pano-heading"
                        type="range"
                        min={0}
                        max={359}
                        value={editHeading}
                        onChange={(e) => setEditHeading(Number(e.target.value))}
                        className="w-full accent-teal mt-2"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="cw-label" htmlFor="edit-pano-desc">
                      Description
                    </label>
                    <input
                      id="edit-pano-desc"
                      type="text"
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      className="cw-input"
                      placeholder="Short landmark note..."
                    />
                  </div>

                  {panoramas.length > 1 && (
                    <div className="space-y-2">
                      <p className="cw-label mb-0 flex items-center gap-1">
                        <Link2 className="w-3.5 h-3.5" />
                        Connected Neighbor Views (Auto-Bidirectional)
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {panoramas
                          .filter((p) => p.panoId !== activePano.panoId)
                          .map((candidate) => {
                            const checked = editLinks.includes(candidate.panoId);
                            return (
                              <button
                                key={candidate.panoId}
                                type="button"
                                onClick={() => toggleLink(editLinks, setEditLinks, candidate.panoId)}
                                className={`rounded-full border border-greige px-3.5 py-1.5 text-xs font-bold transition-all ${
                                  checked
                                    ? 'bg-teal text-vanilla shadow-nb-sm'
                                    : 'bg-oat-light text-bordeaux hover:bg-gold-soft'
                                }`}
                              >
                                {checked ? '✓ ' : '+ '}
                                {candidate.title}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="cw-pill-btn bg-cherry text-vanilla hover:bg-bordeaux py-2.5 px-5 text-xs"
                  >
                    {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Changes &amp; Links
                  </button>
                </form>
              </>
            ) : (
              <div className="cw-card p-10 text-center space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-teal-soft border border-greige shadow-nb-sm flex items-center justify-center mx-auto text-teal">
                  <Camera className="w-7 h-7" />
                </div>
                <h2 className="text-xl font-black text-bordeaux">
                  Upload Your First Campus 360° Photo Sphere
                </h2>
                <p className="text-sm text-charcoal-light max-w-md mx-auto">
                  Click a point on the map to pin a spot inside St. Vincent Pallotti College, upload
                  an equirectangular photo sphere, and connect spots to build interactive campus
                  Street View navigation.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add 360° Photo Sphere Sheet */}
      <SheetModal
        open={addOpen}
        onClose={() => {
          if (!submitting) setAddOpen(false);
        }}
        title="Add 360° Photo Sphere"
        subtitle={
          pickedCoords
            ? `Pinned at ${formatCoords(pickedCoords.lat, pickedCoords.lng)}`
            : 'Click the map first or enter coordinates below'
        }
        pillLabel="CAMPUS 360°"
        tone="neutral"
      >
        <form onSubmit={handleAddSubmit} className="space-y-3.5">
          {formError && (
            <div className="rounded-2xl bg-mutedred-soft border-[1.5px] border-mutedred px-4 py-2.5 text-xs font-bold text-mutedred-deep">
              {formError}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="cw-label mb-0">2D Map Pin Coordinates *</span>
              <button
                type="button"
                disabled={locatingPin}
                onClick={() => {
                  setFormError('');
                  setLocatingPin(true);
                  requestFastLocation(
                    ({ lat, lng }) => {
                      setPickedCoords({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
                      setLocatingPin(false);
                    },
                    (msg) => {
                      setLocatingPin(false);
                      setFormError(msg);
                    }
                  );
                }}
                className="rounded-full bg-teal text-vanilla border border-greige px-3 py-1 text-[11px] font-extrabold hover:bg-bordeaux inline-flex items-center gap-1 disabled:opacity-60"
              >
                {locatingPin ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <LocateFixed className="w-3 h-3" />
                )}
                {locatingPin ? 'Fetching GPS...' : 'Use Current Location'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="cw-label" htmlFor="new-pano-lat">
                  Latitude *
                </label>
                <input
                  id="new-pano-lat"
                  type="number"
                  step="any"
                  required
                  value={pickedCoords?.lat ?? ''}
                  onChange={(e) =>
                    setPickedCoords((prev) => ({
                      lat: parseFloat(e.target.value),
                      lng: prev?.lng ?? 0,
                    }))
                  }
                  className="cw-input text-xs"
                  placeholder="21.0045"
                />
              </div>
              <div>
                <label className="cw-label" htmlFor="new-pano-lng">
                  Longitude *
                </label>
                <input
                  id="new-pano-lng"
                  type="number"
                  step="any"
                  required
                  value={pickedCoords?.lng ?? ''}
                  onChange={(e) =>
                    setPickedCoords((prev) => ({
                      lat: prev?.lat ?? 0,
                      lng: parseFloat(e.target.value),
                    }))
                  }
                  className="cw-input text-xs"
                  placeholder="79.0478"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="cw-label" htmlFor="new-pano-title">
              Spot Title *
            </label>
            <input
              id="new-pano-title"
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="cw-input"
              placeholder="e.g., Main Gate Entrance"
            />
          </div>

          <div>
            <label className="cw-label" htmlFor="new-pano-desc">
              Description (optional)
            </label>
            <input
              id="new-pano-desc"
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              className="cw-input"
              placeholder="e.g., Facing academic block pathway"
            />
          </div>

          <div>
            <label className="cw-label">Equirectangular 360° Photo (Original Quality, max 30 MB) *</label>
            <label className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border-[1.5px] border-dashed border-bordeaux bg-oat-light hover:bg-gold-soft transition-colors py-4 px-4 cursor-pointer text-center">
              <Upload className="w-5 h-5 text-teal" />
              <span className="text-xs font-extrabold text-bordeaux">
                {newFile ? `${newFile.name} (${(newFile.size / 1024 / 1024).toFixed(2)} MB)` : 'Choose 360° Photo Sphere'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFilePick}
                className="sr-only"
              />
            </label>
          </div>

          {newPreviewUrl && (
            <div className="space-y-2">
              <PhotoSphereViewer360
                src={newPreviewUrl}
                title={newTitle || 'Live 360° Preview'}
                headingOffsetDeg={newHeading}
                className="h-52"
              />
              <div>
                <label className="cw-label" htmlFor="new-pano-heading">
                  North Heading Offset ({newHeading}°)
                </label>
                <input
                  id="new-pano-heading"
                  type="range"
                  min={0}
                  max={359}
                  value={newHeading}
                  onChange={(e) => setNewHeading(Number(e.target.value))}
                  className="w-full accent-teal"
                />
              </div>
            </div>
          )}

          {panoramas.length > 0 && (
            <div className="space-y-1.5">
              <p className="cw-label mb-0">Link to Nearby 360° Spots</p>
              <div className="flex flex-wrap gap-1.5">
                {panoramas.map((candidate) => {
                  const checked = newLinks.includes(candidate.panoId);
                  return (
                    <button
                      key={candidate.panoId}
                      type="button"
                      onClick={() => toggleLink(newLinks, setNewLinks, candidate.panoId)}
                      className={`rounded-full border border-greige px-3 py-1 text-[11px] font-bold ${
                        checked ? 'bg-teal text-vanilla' : 'bg-vanilla-light text-bordeaux'
                      }`}
                    >
                      {checked ? '✓ ' : '+ '}
                      {candidate.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="cw-pill-btn w-full bg-cherry text-vanilla hover:bg-bordeaux py-3"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {submitting ? stageText || 'Uploading...' : 'Save 360° Node to Map'}
          </button>
        </form>
      </SheetModal>
    </div>
  );
}
