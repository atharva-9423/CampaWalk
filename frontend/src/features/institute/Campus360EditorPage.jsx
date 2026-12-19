import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  Compass,
  Crosshair,
  Eye,
  Loader2,
  LocateFixed,
  MapPin,
  Menu,
  Move,
  Navigation2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Save,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { PhotoSphereViewer360, preloadPhotoSphere } from '../../components/PhotoSphereViewer360';
import { SheetModal } from '../../components/SheetModal';
import { EmptyState, LoadingState } from '../../components/StateViews';
import { api } from '../../services/api';
import { formatCoords } from '../../utils/formatters';
import { emitDataUpdated } from '../../hooks/useLiveRefresh';
import { requestFastLocation } from '../../utils/geolocation';

function genHotspotId() {
  return `hs-${Math.random().toString(36).slice(2, 10)}`;
}

export function Campus360EditorPage() {
  const { panoId: routePanoId } = useParams();
  const navigate = useNavigate();
  const outletCtx = useOutletContext() || {};
  const { toggleSidebar, sidebarHidden } = outletCtx;
  const viewerRef = useRef(null);

  const [panoramas, setPanoramas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Floating right inspector panel (starts open on desktop, toggleable anytime)
  const [rightPanelOpen, setRightPanelOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  // Editable draft state for the active photo sphere
  const [draftPanoId, setDraftPanoId] = useState(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [editLat, setEditLat] = useState('');
  const [editLng, setEditLng] = useState('');
  const [locatingEdit, setLocatingEdit] = useState(false);
  const [headingDeg, setHeadingDeg] = useState(0);
  const [initialYaw, setInitialYaw] = useState(0);
  const [initialPitch, setInitialPitch] = useState(0);
  const [hotspots, setHotspots] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState('saved'); // 'saved' | 'saving' | 'unsaved' | 'unlinked' | 'error'
  const [undoStack, setUndoStack] = useState([]);
  const autoSaveTimerRef = useRef(null);
  const saveReqIdRef = useRef(0);

  // Interactive studio controls
  const [placeMode, setPlaceMode] = useState(false);
  const [repositionHotspotId, setRepositionHotspotId] = useState(null);
  const [selectedHotspotId, setSelectedHotspotId] = useState(null);
  const [previewAsStudent, setPreviewAsStudent] = useState(false);
  const [navHistory, setNavHistory] = useState([]);
  const [pendingReturnTargetId, setPendingReturnTargetId] = useState('');
  const [renderedTexInfo, setRenderedTexInfo] = useState(null);

  // Quick Add Photo Sphere Modal directly inside the editor
  const [addOpen, setAddOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newLat, setNewLat] = useState('21.0056');
  const [newLng, setNewLng] = useState('79.0478');
  const [locatingNew, setLocatingNew] = useState(false);
  const [newFile, setNewFile] = useState(null);
  const [newPreviewUrl, setNewPreviewUrl] = useState('');
  const [submittingNew, setSubmittingNew] = useState(false);
  const [addError, setAddError] = useState('');

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.getInstitutePanoramas();
      const list = res.panoramas || [];
      setPanoramas(list);
      return list;
    } catch (err) {
      if (!silent) setError(err.message || 'Could not load 360° photo spheres.');
      return [];
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activePano = useMemo(() => {
    if (!panoramas.length) return null;
    if (routePanoId) {
      return panoramas.find((p) => p.panoId === routePanoId) || panoramas[0];
    }
    return panoramas[0];
  }, [panoramas, routePanoId]);

  const otherPanoramas = useMemo(
    () => panoramas.filter((p) => p.panoId !== activePano?.panoId),
    [panoramas, activePano]
  );

  // Preload connected spheres first, then remaining spheres for instant editor jumps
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

  // Sync URL if user landed on `/institute/360/editor` without an ID
  useEffect(() => {
    if (!loading && activePano && routePanoId !== activePano.panoId) {
      navigate(`/institute/360/editor/${activePano.panoId}`, { replace: true });
    }
  }, [loading, activePano, routePanoId, navigate]);

  // Populate draft whenever activePano changes
  useEffect(() => {
    if (!activePano) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setDraftPanoId(activePano.panoId);
    setTitle(activePano.title || '');
    setDescription(activePano.description || '');
    setEditLat(activePano.latitude != null ? String(activePano.latitude) : '');
    setEditLng(activePano.longitude != null ? String(activePano.longitude) : '');
    setHeadingDeg(Number(activePano.headingDeg) || 0);
    setInitialYaw(Number(activePano.initialYaw) || 0);
    setInitialPitch(Number(activePano.initialPitch) || 0);
    setHotspots(
      (activePano.hotspots || []).map((h) => ({
        hotspotId: h.hotspotId || genHotspotId(),
        targetPanoId: h.targetPanoId,
        targetTitle: h.targetTitle || '',
        label: h.label || '',
        yaw: Number(h.yaw) || 0,
        pitch: Number(h.pitch) || 0,
        distanceMeters: h.distanceMeters ?? null,
      }))
    );
    setDirty(false);
    setSaveState('saved');
    setUndoStack([]);
    setSelectedHotspotId(null);
    setRepositionHotspotId(null);
    setPlaceMode(Boolean(pendingReturnTargetId));
  }, [activePano?.panoId]);

  const draftMatchesActive = Boolean(activePano && draftPanoId === activePano.panoId);

  const makeSnapshot = useCallback(
    () => ({
      title,
      description,
      editLat,
      editLng,
      headingDeg,
      initialYaw,
      initialPitch,
      hotspots: hotspots.map((h) => ({ ...h })),
    }),
    [title, description, editLat, editLng, headingDeg, initialYaw, initialPitch, hotspots]
  );

  const pushUndoSnapshot = useCallback(() => {
    const snap = makeSnapshot();
    setUndoStack((prev) => [...prev.slice(-29), snap]);
  }, [makeSnapshot]);

  const persistSnapshot = useCallback(
    async (panoId, snap, { silent = false } = {}) => {
      if (!panoId || !snap) return false;
      const unlinked = (snap.hotspots || []).filter((h) => !h.targetPanoId);
      if (unlinked.length > 0) {
        setSaveState('unlinked');
        if (!silent) {
          setError(`Link all ${unlinked.length} unlinked mark(s) (or delete them) to auto-save.`);
          setSelectedHotspotId(unlinked[0].hotspotId);
          setRightPanelOpen(true);
        }
        return false;
      }

      const reqId = ++saveReqIdRef.current;
      setSaving(true);
      setSaveState('saving');
      if (!silent) setError('');

      try {
        const parsedLat = parseFloat(snap.editLat);
        const parsedLng = parseFloat(snap.editLng);
        const payload = {
          title: (snap.title || '').trim() || activePano?.title || 'Campus View',
          description: (snap.description || '').trim(),
          heading_deg: Number(snap.headingDeg) || 0,
          initial_yaw: Number(snap.initialYaw) || 0,
          initial_pitch: Number(snap.initialPitch) || 0,
          hotspots: (snap.hotspots || []).map((h) => ({
            hotspot_id: h.hotspotId,
            target_pano_id: h.targetPanoId,
            label: (h.label || '').trim(),
            yaw: Number(h.yaw) || 0,
            pitch: Number(h.pitch) || 0,
          })),
        };
        if (Number.isFinite(parsedLat) && parsedLat >= -90 && parsedLat <= 90) {
          payload.latitude = Number(parsedLat.toFixed(6));
        }
        if (Number.isFinite(parsedLng) && parsedLng >= -180 && parsedLng <= 180) {
          payload.longitude = Number(parsedLng.toFixed(6));
        }

        const updated = await api.updatePanorama(panoId, payload);
        setPanoramas((prev) => prev.map((p) => (p.panoId === updated.panoId ? updated : p)));
        if (reqId === saveReqIdRef.current) {
          setDirty(false);
          setSaveState('saved');
          setError('');
        }
        emitDataUpdated();
        return true;
      } catch (err) {
        if (reqId === saveReqIdRef.current) {
          setSaveState('error');
          setError(err.message || 'Auto-save failed.');
        }
        return false;
      } finally {
        if (reqId === saveReqIdRef.current) {
          setSaving(false);
        }
      }
    },
    [activePano?.title]
  );

  // Automatic debounced save (650 ms after any valid edit)
  useEffect(() => {
    if (!dirty || !draftMatchesActive || !activePano) return undefined;
    if (hotspots.some((h) => !h.targetPanoId)) {
      setSaveState('unlinked');
      return undefined;
    }
    setSaveState('unsaved');
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    const snap = makeSnapshot();
    const targetId = activePano.panoId;
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      persistSnapshot(targetId, snap, { silent: true });
    }, 650);
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [dirty, draftMatchesActive, activePano, hotspots, makeSnapshot, persistSnapshot]);

  const handleUndo = useCallback(() => {
    if (!draftMatchesActive || undoStack.length === 0) return;
    const prevSnap = undoStack[undoStack.length - 1];
    setUndoStack((stack) => stack.slice(0, -1));
    setTitle(prevSnap.title);
    setDescription(prevSnap.description);
    setEditLat(prevSnap.editLat);
    setEditLng(prevSnap.editLng);
    setHeadingDeg(prevSnap.headingDeg);
    const yawChanged = prevSnap.initialYaw !== initialYaw || prevSnap.initialPitch !== initialPitch;
    setInitialYaw(prevSnap.initialYaw);
    setInitialPitch(prevSnap.initialPitch);
    setHotspots(prevSnap.hotspots);
    setDirty(true);
    setError('');
    setSuccessMsg('Undid last change (auto-saving...)');
    if (yawChanged) {
      viewerRef.current?.lookAt(prevSnap.initialYaw, prevSnap.initialPitch, 75);
    }
  }, [draftMatchesActive, undoStack, initialYaw, initialPitch]);

  // Ctrl+Z / Cmd+Z keyboard shortcut for Undo inside the Studio Editor
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, undoStack.length]);

  const selectedHotspot = useMemo(
    () => hotspots.find((h) => h.hotspotId === selectedHotspotId) || null,
    [hotspots, selectedHotspotId]
  );

  const switchSphere = async (nextId, { pushHistory = true, prefillReturnTo = '' } = {}) => {
    if (!nextId || nextId === activePano?.panoId) return;
    // Flush any pending valid edits immediately before leaving so starting face & marks are never lost
    if (dirty && draftMatchesActive && activePano && hotspots.every((h) => h.targetPanoId)) {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      await persistSnapshot(activePano.panoId, makeSnapshot(), { silent: true });
    }
    if (pushHistory && activePano?.panoId) {
      setNavHistory((hist) => {
        const trimmed =
          hist[hist.length - 1] === activePano.panoId ? hist : [...hist, activePano.panoId];
        return trimmed.slice(-12);
      });
    }
    setPendingReturnTargetId(prefillReturnTo);
    setRenderedTexInfo(null);
    setSuccessMsg(
      prefillReturnTo ? 'Click anywhere on the image to place the return Path Back mark.' : ''
    );
    setError('');
    navigate(`/institute/360/editor/${nextId}`);
  };

  const handleStepBack = async () => {
    if (navHistory.length === 0) return;
    if (dirty && draftMatchesActive && activePano && hotspots.every((h) => h.targetPanoId)) {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      await persistSnapshot(activePano.panoId, makeSnapshot(), { silent: true });
    }
    const prevId = navHistory[navHistory.length - 1];
    setNavHistory((hist) => hist.slice(0, -1));
    setPendingReturnTargetId('');
    setRenderedTexInfo(null);
    setSuccessMsg('');
    setError('');
    navigate(`/institute/360/editor/${prevId}`);
  };

  const handleSphereClick = ({ yaw, pitch }) => {
    pushUndoSnapshot();
    if (repositionHotspotId) {
      setHotspots((prev) =>
        prev.map((h) => (h.hotspotId === repositionHotspotId ? { ...h, yaw, pitch } : h))
      );
      setSelectedHotspotId(repositionHotspotId);
      setRepositionHotspotId(null);
      setPlaceMode(false);
      setDirty(true);
      setRightPanelOpen(true);
      setSuccessMsg(`Moved mark to (${yaw}°, ${pitch}°). Auto-saving...`);
      return;
    }

    const preferredTarget =
      (pendingReturnTargetId && otherPanoramas.find((p) => p.panoId === pendingReturnTargetId)) ||
      otherPanoramas[0] ||
      null;
    const isReturnMark = Boolean(
      pendingReturnTargetId && preferredTarget?.panoId === pendingReturnTargetId
    );
    const newMark = {
      hotspotId: genHotspotId(),
      targetPanoId: preferredTarget ? preferredTarget.panoId : '',
      targetTitle: preferredTarget ? preferredTarget.title : '',
      label: preferredTarget
        ? isReturnMark
          ? `Back to ${preferredTarget.title}`
          : preferredTarget.title
        : `Path Mark #${hotspots.length + 1}`,
      yaw,
      pitch,
      distanceMeters: null,
    };
    setHotspots((prev) => [...prev, newMark]);
    setSelectedHotspotId(newMark.hotspotId);
    setPendingReturnTargetId('');
    setPlaceMode(false);
    setDirty(true);
    setRightPanelOpen(true);
    setError('');
    if (preferredTarget) {
      setSuccessMsg(
        isReturnMark
          ? `Placed return Path Back mark to "${preferredTarget.title}". Auto-saving...`
          : `Placed mark at (${yaw}°, ${pitch}°). Auto-saving...`
      );
    } else {
      setSuccessMsg(
        `Placed draft mark at (${yaw}°, ${pitch}°). Upload another sphere to connect it.`
      );
    }
  };

  const updateHotspot = (hotspotId, patch) => {
    pushUndoSnapshot();
    setHotspots((prev) =>
      prev.map((h) => {
        if (h.hotspotId !== hotspotId) return h;
        const next = { ...h, ...patch };
        if (patch.targetPanoId) {
          const found = panoramas.find((p) => p.panoId === patch.targetPanoId);
          if (found) {
            next.targetTitle = found.title;
            if (!h.label || h.label === h.targetTitle) {
              next.label = found.title;
            }
          }
        }
        return next;
      })
    );
    setDirty(true);
  };

  const deleteHotspot = (hotspotId) => {
    pushUndoSnapshot();
    setHotspots((prev) => prev.filter((h) => h.hotspotId !== hotspotId));
    if (selectedHotspotId === hotspotId) setSelectedHotspotId(null);
    if (repositionHotspotId === hotspotId) {
      setRepositionHotspotId(null);
      setPlaceMode(false);
    }
    setDirty(true);
  };

  const handleCaptureStartingFace = () => {
    const view = viewerRef.current?.getCameraView();
    if (!view || !activePano) return;
    pushUndoSnapshot();
    setInitialYaw(view.yaw);
    setInitialPitch(view.pitch);
    setDirty(true);
    setError('');
    setSuccessMsg(`Starting face saved (Yaw ${view.yaw}°, Pitch ${view.pitch}°).`);
    // Persist immediately so leaving right away always restores the EXACT view
    if (hotspots.every((h) => h.targetPanoId)) {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      persistSnapshot(
        activePano.panoId,
        { ...makeSnapshot(), initialYaw: view.yaw, initialPitch: view.pitch },
        { silent: false }
      );
    }
  };

  const handleJumpToStartingFace = () => {
    viewerRef.current?.lookAt(initialYaw, initialPitch, 75);
  };

  const handleFocusHotspot = (hs) => {
    setSelectedHotspotId(hs.hotspotId);
    viewerRef.current?.lookAt(hs.yaw, hs.pitch);
  };

  const handleSave = async () => {
    if (!activePano) return;
    const ok = await persistSnapshot(activePano.panoId, makeSnapshot(), { silent: false });
    if (ok) {
      setSuccessMsg('All changes saved.');
    }
  };

  const handleDeleteCurrentNode = async () => {
    if (!activePano) return;
    if (
      !window.confirm(
        `Permanently remove "${activePano.title}" (${activePano.panoId}) and any marks pointing to it?`
      )
    ) {
      return;
    }
    try {
      await api.deletePanorama(activePano.panoId);
      const list = await loadAll({ silent: true });
      emitDataUpdated();
      if (list.length > 0) {
        navigate(`/institute/360/editor/${list[0].panoId}`, { replace: true });
      } else {
        navigate('/institute/360', { replace: true });
      }
    } catch (err) {
      setError(err.message || 'Failed to delete 360° photo sphere.');
    }
  };

  const handleNewFilePick = (e) => {
    setAddError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setAddError('Only JPEG, PNG, or WebP equirectangular images are allowed.');
      return;
    }
    if (file.size > 30 * 1024 * 1024) {
      setAddError('File exceeds the 30 MB limit.');
      return;
    }
    if (newPreviewUrl) URL.revokeObjectURL(newPreviewUrl);
    setNewFile(file);
    setNewPreviewUrl(URL.createObjectURL(file));
  };

  const handleUploadNewInEditor = async (e) => {
    e.preventDefault();
    setAddError('');
    if (!newFile) {
      setAddError('Choose an equirectangular 360° photo sphere image.');
      return;
    }
    const latNum = parseFloat(newLat);
    const lngNum = parseFloat(newLng);
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
      setAddError('Enter valid numeric latitude and longitude.');
      return;
    }
    setSubmittingNew(true);
    try {
      const upload = await api.uploadPanoramaImage(newFile);
      const created = await api.createPanorama({
        image_id: upload.image_id,
        chunk_count: upload.chunk_count,
        content_type: upload.content_type,
        size_bytes: upload.size_bytes,
        width: upload.width,
        height: upload.height,
        title: newTitle.trim(),
        description: newDesc.trim(),
        latitude: latNum,
        longitude: lngNum,
        heading_deg: 0,
        initial_yaw: 0,
        initial_pitch: 0,
        hotspots: [],
        connected_to: [],
      });
      if (newPreviewUrl) URL.revokeObjectURL(newPreviewUrl);
      setNewFile(null);
      setNewPreviewUrl('');
      setNewTitle('');
      setNewDesc('');
      setAddOpen(false);
      await loadAll({ silent: true });
      emitDataUpdated();
      navigate(`/institute/360/editor/${created.panoId}`);
    } catch (err) {
      setAddError(err.message || 'Failed to upload 360° photo sphere.');
    } finally {
      setSubmittingNew(false);
    }
  };

  if (loading) {
    return (
      <div className="h-dvh w-full bg-[#F2F1E8] flex items-center justify-center p-6">
        <LoadingState message="Opening full-screen 360° Studio Editor..." />
      </div>
    );
  }

  if (panoramas.length === 0) {
    return (
      <div className="h-dvh w-full bg-[#F2F1E8] flex flex-col items-center justify-center p-6">
        <div className="max-w-lg w-full space-y-4">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => toggleSidebar && toggleSidebar()}
              className="cw-icon-btn bg-white"
              aria-label="Toggle sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>
            <Link to="/institute/360" className="cw-pill-btn bg-white border border-[#D7D4C5] text-xs">
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Campus Map
            </Link>
          </div>
          <EmptyState
            icon={Camera}
            title="No 360° photo spheres uploaded yet"
            description="Upload your first original-resolution equirectangular photo sphere to open the full-screen 360° Path Editor."
            action={
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="cw-pill-btn bg-[#1A1A1A] text-white"
              >
                <Upload className="w-4 h-4" />
                Upload First Photo Sphere
              </button>
            }
          />
        </div>
        {/* Upload Modal still accessible */}
        <SheetModal
          open={addOpen}
          onClose={() => !submittingNew && setAddOpen(false)}
          title="Add New 360° Photo Sphere"
          subtitle="Upload an original-quality equirectangular image"
          pillLabel="360° STUDIO"
          tone="neutral"
        >
          <form onSubmit={handleUploadNewInEditor} className="space-y-3.5">
            {addError && (
              <div className="rounded-2xl bg-mutedred-soft px-4 py-2.5 text-xs font-bold text-mutedred-deep">
                {addError}
              </div>
            )}
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="cw-input"
              placeholder="Spot title (e.g., Main Gate Entrance)"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                step="any"
                required
                value={newLat}
                onChange={(e) => setNewLat(e.target.value)}
                className="cw-input text-xs"
                placeholder="Latitude"
              />
              <input
                type="number"
                step="any"
                required
                value={newLng}
                onChange={(e) => setNewLng(e.target.value)}
                className="cw-input text-xs"
                placeholder="Longitude"
              />
            </div>
            <label className="flex flex-col items-center gap-1.5 rounded-2xl border border-dashed border-[#1A1A1A] bg-oat-light py-4 cursor-pointer text-xs font-bold">
              <Upload className="w-5 h-5" />
              {newFile ? newFile.name : 'Choose 360° Photo Sphere (max 30 MB)'}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleNewFilePick} className="sr-only" />
            </label>
            <button type="submit" disabled={submittingNew} className="cw-pill-btn w-full bg-[#1A1A1A] text-white py-3">
              {submittingNew ? 'Uploading...' : 'Upload & Open Editor'}
            </button>
          </form>
        </SheetModal>
      </div>
    );
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#1A1A1A]">
      {/* 1. FULL-SCREEN 360° PHOTO SPHERE CANVAS */}
      {activePano && (
        <div className="absolute inset-0">
          <PhotoSphereViewer360
            ref={viewerRef}
            src={activePano.imageUrl}
            title={draftMatchesActive ? title || activePano.title : activePano.title}
            headingOffsetDeg={draftMatchesActive ? headingDeg : Number(activePano.headingDeg) || 0}
            initialYaw={draftMatchesActive ? initialYaw : Number(activePano.initialYaw) || 0}
            initialPitch={draftMatchesActive ? initialPitch : Number(activePano.initialPitch) || 0}
            hotspots={draftMatchesActive ? hotspots : activePano.hotspots || []}
            neighbors={previewAsStudent ? activePano.neighbors || [] : []}
            editorMode={!previewAsStudent}
            placeMode={!previewAsStudent && placeMode}
            selectedHotspotId={selectedHotspotId}
            studioMode
            hideOverlayTitle
            onSphereClick={handleSphereClick}
            onSelectHotspot={(hs) => {
              setSelectedHotspotId(hs.hotspotId);
              setPlaceMode(false);
              setRepositionHotspotId(null);
              setRightPanelOpen(true);
            }}
            onNavigateNeighbor={(targetId) => {
              if (previewAsStudent) switchSphere(targetId);
            }}
            onTextureInfo={setRenderedTexInfo}
          />
        </div>
      )}

      {/* 2. FLOATING TOP STUDIO HEADER BAR WITH ALL EDITOR TOOLS */}
      <header
        className={`absolute top-4 left-4 right-4 z-30 transition-[right] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          rightPanelOpen ? 'lg:right-[372px]' : 'lg:right-4'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[1.35rem] bg-[#F2F1E8]/95 backdrop-blur-md border border-[#D7D4C5] px-2.5 py-2 shadow-nb-md">
          {/* Left group: Sidebar Toggle, Map, Sphere Picker, Path Back */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => toggleSidebar && toggleSidebar()}
              className="w-9 h-9 rounded-full bg-white border border-[#D7D4C5] flex items-center justify-center text-[#1A1A1A] hover:bg-[#F7D15C] transition-colors shrink-0"
              title={sidebarHidden ? 'Show navigation sidebar' : 'Hide navigation sidebar'}
              aria-label="Toggle navigation sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>

            <Link
              to="/institute/360"
              className="h-9 rounded-full bg-white border border-[#D7D4C5] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#1A1A1A] hover:bg-[#EAE8DC] transition-colors shrink-0"
              title="Back to 2D Campus Map"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Map</span>
            </Link>

            {navHistory.length > 0 && (
              <button
                type="button"
                onClick={handleStepBack}
                className="h-9 rounded-full bg-[#D05B50] text-white px-3 inline-flex items-center gap-1 text-xs font-bold hover:bg-[#1A1A1A] transition-colors shrink-0"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Back
              </button>
            )}

            <select
              aria-label="Select photo sphere to edit"
              value={activePano?.panoId || ''}
              onChange={(e) => switchSphere(e.target.value)}
              className="h-9 rounded-full bg-white border border-[#D7D4C5] px-3 text-xs font-bold text-[#1A1A1A] max-w-[180px] sm:max-w-[210px] focus:outline-none focus:border-[#1A1A1A]"
            >
              {panoramas.map((p) => (
                <option key={p.panoId} value={p.panoId}>
                  {p.title} ({(p.hotspots || []).length})
                </option>
              ))}
            </select>
          </div>

          {/* Right group: Studio Tools */}
          <div className="flex flex-wrap items-center gap-1.5">
            {!previewAsStudent && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (placeMode && !repositionHotspotId) {
                      setPlaceMode(false);
                    } else {
                      setRepositionHotspotId(null);
                      setPlaceMode(true);
                    }
                  }}
                  className={`h-9 rounded-full px-3.5 inline-flex items-center gap-1.5 text-xs font-bold transition-colors ${
                    placeMode && !repositionHotspotId
                      ? 'bg-[#D05B50] text-white'
                      : 'bg-[#F7D15C] text-[#1A1A1A] hover:bg-[#1A1A1A] hover:text-white'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  {placeMode && !repositionHotspotId ? 'Cancel' : 'Add Mark'}
                </button>

                <button
                  type="button"
                  onClick={handleCaptureStartingFace}
                  className="h-9 rounded-full bg-white border border-[#D7D4C5] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#1A1A1A] hover:bg-[#6E46F4] hover:text-white hover:border-[#6E46F4] transition-colors"
                  title="Capture current camera direction as the starting view"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Set Start</span>
                </button>

                <button
                  type="button"
                  onClick={handleJumpToStartingFace}
                  className="h-9 rounded-full bg-white border border-[#D7D4C5] px-3 hidden xl:inline-flex items-center text-xs font-bold text-[#1A1A1A] hover:bg-[#EAE8DC] transition-colors"
                >
                  Start View
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                setPreviewAsStudent((v) => !v);
                setPlaceMode(false);
                setRepositionHotspotId(null);
              }}
              className={`h-9 rounded-full px-3 inline-flex items-center gap-1.5 text-xs font-bold transition-colors ${
                previewAsStudent
                  ? 'bg-[#6E46F4] text-white'
                  : 'bg-white border border-[#D7D4C5] text-[#1A1A1A] hover:bg-[#EAE8DC]'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{previewAsStudent ? 'Edit' : 'Preview'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setAddError('');
                if (activePano) {
                  setNewLat(String(activePano.latitude ?? '21.0056'));
                  setNewLng(String(activePano.longitude ?? '79.0478'));
                }
                setAddOpen(true);
              }}
              className="w-9 h-9 rounded-full bg-white border border-[#D7D4C5] flex items-center justify-center text-[#1A1A1A] hover:bg-[#C7DE74] transition-colors"
              title="Upload new 360° photo sphere"
              aria-label="Add photo sphere"
            >
              <Plus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              className="h-9 rounded-full bg-white border border-[#D7D4C5] px-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#1A1A1A] hover:bg-[#EAE8DC] disabled:opacity-40 transition-colors"
              title="Undo last edit (Ctrl+Z)"
              aria-label="Undo last change"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Undo</span>
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={saving || saveState === 'saved'}
              className={`h-9 rounded-full px-3.5 inline-flex items-center gap-1.5 text-xs font-bold transition-colors ${
                saveState === 'error'
                  ? 'bg-[#D05B50] text-white'
                  : saveState === 'unlinked'
                  ? 'bg-[#F7D15C] text-[#1A1A1A]'
                  : saveState === 'saving' || saveState === 'unsaved'
                  ? 'bg-[#1A1A1A] text-white'
                  : 'bg-[#C7DE74] text-[#1A1A1A] disabled:opacity-100'
              }`}
              title={
                saveState === 'error'
                  ? 'Auto-save failed — click to retry'
                  : 'Changes auto-save automatically'
              }
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : saveState === 'saved' ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {saving
                  ? 'Saving...'
                  : saveState === 'error'
                  ? 'Retry Save'
                  : saveState === 'unlinked'
                  ? 'Link Mark'
                  : saveState === 'unsaved'
                  ? 'Auto-saving'
                  : 'Saved'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setRightPanelOpen((v) => !v)}
              className="w-9 h-9 rounded-full bg-white border border-[#D7D4C5] flex items-center justify-center text-[#1A1A1A] hover:bg-[#EAE8DC] transition-colors"
              title={rightPanelOpen ? 'Hide inspector sidebar' : 'Show inspector sidebar'}
              aria-label="Toggle right inspector panel"
            >
              {rightPanelOpen ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelRightOpen className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Inline compact status/return toast right beneath header */}
        {(pendingReturnTargetId || successMsg || error) && (
          <div className="mt-2 flex flex-col items-start gap-1.5">
            {pendingReturnTargetId && !previewAsStudent && (
              <div className="rounded-full bg-[#F7D15C] border border-[#1A1A1A]/15 px-3.5 py-1.5 text-xs font-bold text-[#1A1A1A] inline-flex items-center gap-2">
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Click inside image to place Path Back to{' '}
                {panoramas.find((p) => p.panoId === pendingReturnTargetId)?.title ||
                  pendingReturnTargetId}
                <button
                  type="button"
                  onClick={() => {
                    setPendingReturnTargetId('');
                    setPlaceMode(false);
                  }}
                  className="underline ml-1"
                >
                  Cancel
                </button>
              </div>
            )}
            {successMsg && (
              <div className="rounded-full bg-[#C7DE74] border border-[#1A1A1A]/10 px-3.5 py-1.5 text-xs font-bold text-[#1A1A1A] inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}
            {error && (
              <div className="rounded-full bg-[#D05B50] px-3.5 py-1.5 text-xs font-bold text-white">
                {error}
              </div>
            )}
          </div>
        )}
      </header>

      {/* 3. FLOATING RIGHT INSPECTOR SIDEBAR — DOES NOT TOUCH ANY EDGE OF THE SCREEN */}
      <aside
        className={`absolute top-20 lg:top-4 right-4 bottom-4 z-30 w-[calc(100%-2rem)] sm:w-[340px] rounded-[1.75rem] bg-[#F2F1E8]/95 backdrop-blur-md border border-[#D7D4C5] shadow-nb-lg flex flex-col overflow-hidden transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          rightPanelOpen
            ? 'translate-x-0 opacity-100'
            : 'translate-x-[calc(100%+2rem)] opacity-0 pointer-events-none'
        }`}
        aria-label="360° Editor Inspector"
      >
        <div className="px-4 py-3 border-b border-[#D7D4C5] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6E46F4]">
              Inspector
            </p>
            <p className="font-display text-sm font-bold text-[#1A1A1A] truncate">
              {title || activePano?.title}
            </p>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold shrink-0 ${
              saveState === 'error'
                ? 'bg-[#D05B50] text-white'
                : saveState === 'unlinked'
                ? 'bg-[#F7D15C] text-[#1A1A1A]'
                : saveState === 'saving' || saveState === 'unsaved'
                ? 'bg-[#1A1A1A] text-white'
                : 'bg-[#C7DE74] text-[#1A1A1A]'
            }`}
          >
            {saveState === 'saving'
              ? 'Saving'
              : saveState === 'error'
              ? 'Error'
              : saveState === 'unlinked'
              ? 'Link Mark'
              : saveState === 'unsaved'
              ? 'Syncing'
              : 'Auto-saved'}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
          {/* Starting Facing Direction */}
          <div className="rounded-[1.35rem] bg-white border border-[#D7D4C5] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#1A1A1A] flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5 text-[#6E46F4]" />
                Starting Face
              </h2>
              <span className="text-[11px] font-bold text-[#6E46F4]">
                {initialYaw}° / {initialPitch}°
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="cw-label text-[10px]" htmlFor="ed-init-yaw">
                  Yaw ({initialYaw}°)
                </label>
                <input
                  id="ed-init-yaw"
                  type="range"
                  min={0}
                  max={359.9}
                  step={0.5}
                  value={initialYaw}
                  onPointerDown={pushUndoSnapshot}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setInitialYaw(val);
                    setDirty(true);
                    viewerRef.current?.lookAt(val, initialPitch);
                  }}
                  className="w-full accent-[#6E46F4]"
                />
              </div>
              <div>
                <label className="cw-label text-[10px]" htmlFor="ed-init-pitch">
                  Pitch ({initialPitch}°)
                </label>
                <input
                  id="ed-init-pitch"
                  type="range"
                  min={-85}
                  max={85}
                  step={0.5}
                  value={initialPitch}
                  onPointerDown={pushUndoSnapshot}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setInitialPitch(val);
                    setDirty(true);
                    viewerRef.current?.lookAt(initialYaw, val);
                  }}
                  className="w-full accent-[#6E46F4]"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={handleCaptureStartingFace}
              className="cw-pill-btn w-full bg-[#6E46F4] text-white hover:bg-[#1A1A1A] py-2 text-xs"
            >
              Use Current View
            </button>
          </div>

          {/* Selected Mark Editor */}
          {selectedHotspot && (
            <div className="rounded-[1.35rem] bg-[#FCF1C9] border border-[#E6C75A] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#1A1A1A] flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#D05B50]" />
                  Selected Mark
                </h2>
                <button
                  type="button"
                  onClick={() => deleteHotspot(selectedHotspot.hotspotId)}
                  className="w-7 h-7 rounded-full bg-white text-[#D05B50] flex items-center justify-center hover:bg-[#D05B50] hover:text-white transition-colors"
                  aria-label="Delete selected mark"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <label className="cw-label text-[10px]" htmlFor="hs-target">
                  Destination Sphere *
                </label>
                {otherPanoramas.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAddError('');
                      setAddOpen(true);
                    }}
                    className="cw-pill-btn w-full bg-[#1A1A1A] text-white py-2 text-xs"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Destination Sphere
                  </button>
                ) : (
                  <>
                    <select
                      id="hs-target"
                      value={selectedHotspot.targetPanoId}
                      onChange={(e) =>
                        updateHotspot(selectedHotspot.hotspotId, { targetPanoId: e.target.value })
                      }
                      className="cw-input text-xs py-2 bg-white"
                    >
                      <option value="">Choose destination...</option>
                      {otherPanoramas.map((p) => (
                        <option key={p.panoId} value={p.panoId}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {otherPanoramas.map((p) => {
                        const isPicked = selectedHotspot.targetPanoId === p.panoId;
                        return (
                          <button
                            key={p.panoId}
                            type="button"
                            onClick={() =>
                              updateHotspot(selectedHotspot.hotspotId, { targetPanoId: p.panoId })
                            }
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition-colors ${
                              isPicked
                                ? 'bg-[#1A1A1A] text-white'
                                : 'bg-white text-[#1A1A1A] hover:bg-[#EAE8DC]'
                            }`}
                          >
                            {isPicked ? '✓ ' : ''}
                            {p.title}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="cw-label text-[10px]" htmlFor="hs-label">
                  Arrow Subtitle (Place Name)
                </label>
                <input
                  id="hs-label"
                  type="text"
                  value={selectedHotspot.label}
                  onChange={(e) =>
                    updateHotspot(selectedHotspot.hotspotId, { label: e.target.value })
                  }
                  className="cw-input text-xs py-1.5 bg-white"
                  placeholder="e.g., Library Courtyard"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="cw-label text-[10px]" htmlFor="hs-yaw">
                    Yaw (°)
                  </label>
                  <input
                    id="hs-yaw"
                    type="number"
                    step="0.5"
                    value={selectedHotspot.yaw}
                    onChange={(e) =>
                      updateHotspot(selectedHotspot.hotspotId, { yaw: Number(e.target.value) })
                    }
                    className="cw-input text-xs py-1.5 bg-white"
                  />
                </div>
                <div>
                  <label className="cw-label text-[10px]" htmlFor="hs-pitch">
                    Pitch (°)
                  </label>
                  <input
                    id="hs-pitch"
                    type="number"
                    step="0.5"
                    min={-85}
                    max={85}
                    value={selectedHotspot.pitch}
                    onChange={(e) =>
                      updateHotspot(selectedHotspot.hotspotId, { pitch: Number(e.target.value) })
                    }
                    className="cw-input text-xs py-1.5 bg-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setRepositionHotspotId(selectedHotspot.hotspotId);
                    setPlaceMode(true);
                  }}
                  className="cw-pill-btn flex-1 bg-white text-[#1A1A1A] hover:bg-[#1A1A1A] hover:text-white py-1.5 text-[11px]"
                >
                  <Move className="w-3 h-3" />
                  Move
                </button>
                <button
                  type="button"
                  disabled={!selectedHotspot.targetPanoId}
                  onClick={() => switchSphere(selectedHotspot.targetPanoId)}
                  className="cw-pill-btn flex-1 bg-[#1A1A1A] text-white disabled:opacity-40 py-1.5 text-[11px]"
                >
                  <Navigation2 className="w-3 h-3" />
                  Open Target
                </button>
              </div>
              {selectedHotspot.targetPanoId && (
                <button
                  type="button"
                  onClick={() =>
                    switchSphere(selectedHotspot.targetPanoId, {
                      prefillReturnTo: activePano.panoId,
                    })
                  }
                  className="cw-pill-btn w-full bg-[#D05B50] text-white hover:bg-[#1A1A1A] py-1.5 text-[11px]"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  Add Path Back on Target
                </button>
              )}
            </div>
          )}

          {/* Placed Path Marks */}
          <div className="rounded-[1.35rem] bg-white border border-[#D7D4C5] p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#1A1A1A]">
                Path Marks ({hotspots.length})
              </h2>
              <button
                type="button"
                onClick={() => {
                  setRepositionHotspotId(null);
                  setPlaceMode(true);
                  setPreviewAsStudent(false);
                }}
                className="text-xs font-bold text-[#6E46F4] inline-flex items-center gap-0.5 hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>

            {hotspots.length === 0 ? (
              <p className="text-[11px] text-charcoal-light bg-oat-light rounded-xl p-2.5">
                Click <strong>Add Mark</strong> in the top bar, then click any walkway or door in
                the 360° view.
              </p>
            ) : (
              <div className="space-y-1.5">
                {hotspots.map((hs, idx) => {
                  const target = panoramas.find((p) => p.panoId === hs.targetPanoId);
                  const hasReturnPath = Boolean(
                    target &&
                      (target.hotspots || []).some((th) => th.targetPanoId === activePano.panoId)
                  );
                  const isSel = hs.hotspotId === selectedHotspotId;
                  return (
                    <div
                      key={hs.hotspotId}
                      className={`rounded-xl border px-2.5 py-2 flex items-center justify-between gap-2 ${
                        isSel
                          ? 'bg-[#FCF1C9] border-[#1A1A1A]'
                          : 'bg-oat-light border-[#E7E5DA] hover:bg-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleFocusHotspot(hs)}
                        className="min-w-0 text-left flex-1"
                      >
                        <p className="text-xs font-bold text-[#1A1A1A] truncate">
                          #{idx + 1} · {hs.label || target?.title || 'Unlinked'}
                        </p>
                        <p className="text-[10px] font-medium text-greige-dark truncate">
                          {hs.targetPanoId
                            ? `${hasReturnPath ? '⇄' : '→'} ${target?.title || hs.targetPanoId}`
                            : 'Not connected'}{' '}
                          ({hs.yaw}°, {hs.pitch}°)
                        </p>
                      </button>
                      {hs.targetPanoId && !hasReturnPath && (
                        <button
                          type="button"
                          onClick={() =>
                            switchSphere(hs.targetPanoId, { prefillReturnTo: activePano.panoId })
                          }
                          className="rounded-full bg-[#6E46F4] text-white px-2 py-0.5 text-[10px] font-bold shrink-0"
                        >
                          + Back
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => deleteHotspot(hs.hotspotId)}
                        className="w-6 h-6 rounded-full bg-mutedred-soft text-mutedred-deep flex items-center justify-center shrink-0"
                        aria-label="Delete mark"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Sphere Details + 2D GPS Pin + Resolution */}
          <div className="rounded-[1.35rem] bg-white border border-[#D7D4C5] p-3.5 space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#1A1A1A]">
              Sphere Details
            </h2>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setDirty(true);
              }}
              className="cw-input text-xs py-1.5"
              placeholder="Location title"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setDirty(true);
              }}
              className="cw-input text-xs py-1.5"
              placeholder="Description"
            />

            <div>
              <label className="cw-label text-[10px]" htmlFor="ed-compass">
                Compass North Offset ({headingDeg}°)
              </label>
              <input
                id="ed-compass"
                type="range"
                min={0}
                max={359}
                value={headingDeg}
                onChange={(e) => {
                  setHeadingDeg(Number(e.target.value));
                  setDirty(true);
                }}
                className="w-full accent-[#1A1A1A]"
              />
            </div>

            <div className="rounded-xl bg-oat-light border border-[#E7E5DA] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="cw-label text-[10px] mb-0">2D Map Pin</span>
                <button
                  type="button"
                  disabled={locatingEdit}
                  onClick={() => {
                    setLocatingEdit(true);
                    setError('');
                    requestFastLocation(
                      ({ lat, lng, accuracy }) => {
                        setEditLat(lat.toFixed(6));
                        setEditLng(lng.toFixed(6));
                        setDirty(true);
                        setLocatingEdit(false);
                        setSuccessMsg(
                          `Pinned to GPS (${lat.toFixed(5)}, ${lng.toFixed(5)}${
                            accuracy ? ` ±${Math.round(accuracy)}m` : ''
                          }). Click Save.`
                        );
                      },
                      (msg) => {
                        setLocatingEdit(false);
                        setError(msg);
                      }
                    );
                  }}
                  className="rounded-full bg-[#1A1A1A] text-white px-2.5 py-1 text-[10px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {locatingEdit ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <LocateFixed className="w-3 h-3" />
                  )}
                  Current Location
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  step="any"
                  value={editLat}
                  onChange={(e) => {
                    setEditLat(e.target.value);
                    setDirty(true);
                  }}
                  className="cw-input text-[11px] py-1.5 bg-white"
                  placeholder="Latitude"
                />
                <input
                  type="number"
                  step="any"
                  value={editLng}
                  onChange={(e) => {
                    setEditLng(e.target.value);
                    setDirty(true);
                  }}
                  className="cw-input text-[11px] py-1.5 bg-white"
                  placeholder="Longitude"
                />
              </div>
            </div>

            <div className="text-[11px] space-y-0.5 text-greige-dark">
              <p className="font-semibold">
                {activePano.panoId} · {formatCoords(activePano.latitude, activePano.longitude)}
              </p>
              <p className="font-bold text-[#4A28B8]">
                {activePano.width && activePano.height
                  ? `${activePano.width} × ${activePano.height} px`
                  : 'Unknown'}{' '}
                ·{' '}
                {activePano.sizeBytes
                  ? activePano.sizeBytes >= 1024 * 1024
                    ? `${(activePano.sizeBytes / 1024 / 1024).toFixed(2)} MB`
                    : `${(activePano.sizeBytes / 1024).toFixed(0)} KB`
                  : ''}
              </p>
              {renderedTexInfo && (
                <p>
                  GPU: {renderedTexInfo.width}×{renderedTexInfo.height} px (max{' '}
                  {renderedTexInfo.maxTextureSize})
                </p>
              )}
            </div>

            {activePano.width && activePano.width < 2048 && (
              <div className="rounded-xl bg-[#FCF1C9] px-2.5 py-2 text-[10px] font-bold text-[#1A1A1A]">
                Stored losslessly, but uploaded source is only {activePano.width}×{activePano.height} px.
              </div>
            )}

            <button
              type="button"
              onClick={handleDeleteCurrentNode}
              className="cw-pill-btn w-full bg-mutedred-soft text-mutedred-deep hover:bg-mutedred hover:text-white py-2 text-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Photo Sphere
            </button>
          </div>
        </div>
      </aside>

      {/* Quick Upload Modal directly from Editor */}
      <SheetModal
        open={addOpen}
        onClose={() => {
          if (!submittingNew) setAddOpen(false);
        }}
        title="Add New 360° Photo Sphere"
        subtitle="Original quality preserved byte-for-byte (max 30 MB)"
        pillLabel="360° STUDIO"
        tone="neutral"
      >
        <form onSubmit={handleUploadNewInEditor} className="space-y-3.5">
          {addError && (
            <div className="rounded-2xl bg-mutedred-soft px-4 py-2.5 text-xs font-bold text-mutedred-deep">
              {addError}
            </div>
          )}

          <div>
            <label className="cw-label" htmlFor="studio-new-title">
              Spot Title *
            </label>
            <input
              id="studio-new-title"
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className="cw-input"
              placeholder="e.g., Library Courtyard"
            />
          </div>

          <div>
            <label className="cw-label" htmlFor="studio-new-desc">
              Description (optional)
            </label>
            <input
              id="studio-new-desc"
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              className="cw-input"
              placeholder="Short landmark description..."
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="cw-label mb-0">2D Map Coordinates *</span>
              <button
                type="button"
                disabled={locatingNew}
                onClick={() => {
                  setAddError('');
                  setLocatingNew(true);
                  requestFastLocation(
                    ({ lat, lng }) => {
                      setNewLat(lat.toFixed(6));
                      setNewLng(lng.toFixed(6));
                      setLocatingNew(false);
                    },
                    (msg) => {
                      setLocatingNew(false);
                      setAddError(msg);
                    }
                  );
                }}
                className="rounded-full bg-[#1A1A1A] text-white px-3 py-1 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-60"
              >
                {locatingNew ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <LocateFixed className="w-3 h-3" />
                )}
                {locatingNew ? 'Locating...' : 'Use Current Location'}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                step="any"
                required
                value={newLat}
                onChange={(e) => setNewLat(e.target.value)}
                className="cw-input text-xs"
                placeholder="Latitude"
              />
              <input
                type="number"
                step="any"
                required
                value={newLng}
                onChange={(e) => setNewLng(e.target.value)}
                className="cw-input text-xs"
                placeholder="Longitude"
              />
            </div>
          </div>

          <label className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-[#1A1A1A] bg-oat-light hover:bg-[#FCF1C9] transition-colors py-4 px-4 cursor-pointer text-center">
            <Upload className="w-5 h-5 text-[#1A1A1A]" />
            <span className="text-xs font-bold text-[#1A1A1A]">
              {newFile
                ? `${newFile.name} (${(newFile.size / 1024 / 1024).toFixed(2)} MB)`
                : 'Choose 360° Photo Sphere (Original Quality, max 30 MB)'}
            </span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleNewFilePick}
              className="sr-only"
            />
          </label>

          {newPreviewUrl && (
            <PhotoSphereViewer360
              src={newPreviewUrl}
              title={newTitle || 'Preview'}
              className="h-44"
            />
          )}

          <button
            type="submit"
            disabled={submittingNew}
            className="cw-pill-btn w-full bg-[#1A1A1A] text-white hover:bg-[#6E46F4] py-3"
          >
            {submittingNew && <Loader2 className="w-4 h-4 animate-spin" />}
            {submittingNew ? 'Uploading Original Full Resolution...' : 'Upload & Open in 360° Editor'}
          </button>
        </form>
      </SheetModal>
    </div>
  );
}
