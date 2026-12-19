import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Loader2,
  LocateFixed,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { api } from '../../services/api';
import { HAZARD_CATEGORIES } from '../../utils/constants';
import { formatCoords } from '../../utils/formatters';
import { requestFastLocation } from '../../utils/geolocation';
import { compressHazardImage } from '../../utils/imageCompress';
import { emitDataUpdated } from '../../hooks/useLiveRefresh';

export function ReportHazardPage() {
  const navigate = useNavigate();

  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [coords, setCoords] = useState(null);
  const [geoStatus, setGeoStatus] = useState('');

  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [inspectingImage, setInspectingImage] = useState(false);
  const [aiCheck, setAiCheck] = useState(null);
  const [aiRejection, setAiRejection] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState('');
  const [error, setError] = useState('');
  const [createdReport, setCreatedReport] = useState(null);

  const handleUseGps = () => {
    setGeoStatus('Fetching live location...');
    requestFastLocation(
      (pos) => {
        setCoords({ lat: pos.lat, lng: pos.lng });
        setGeoStatus('Location captured. Tap the map anytime to adjust the pin.');
      },
      (errMsg) => setGeoStatus(errMsg)
    );
  };

  const handleFileChange = async (e) => {
    setError('');
    setAiCheck(null);
    setAiRejection(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please select a JPEG, PNG, or WebP photograph.');
      return;
    }

    // IMPORTANT: Inspect the ORIGINAL untouched file BEFORE canvas compression strips EXIF/C2PA/PNG metadata!
    setInspectingImage(true);
    try {
      const inspection = await api.inspectReportImage(file);
      if (inspection?.is_ai_detected) {
        setAiRejection(inspection);
        setImageFile(null);
        setImagePreview('');
        e.target.value = '';
        return;
      }
      setAiCheck(inspection);
      const compressed = await compressHazardImage(file);
      setImageFile(compressed);
      setImagePreview(URL.createObjectURL(compressed));
    } catch (err) {
      setError(err.message || 'Could not inspect or process the selected image.');
      e.target.value = '';
    } finally {
      setInspectingImage(false);
    }
  };

  const clearImage = () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImageFile(null);
    setImagePreview('');
    setAiCheck(null);
    setAiRejection(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!category) {
      setError('Please select a hazard category.');
      return;
    }
    if (!coords) {
      setError('Please capture GPS location or tap the map to set the hazard coordinates.');
      return;
    }
    if (description.trim().length < 10) {
      setError('Please describe the hazard in at least 10 characters.');
      return;
    }

    setSubmitting(true);
    try {
      let imageUrl = null;
      if (imageFile) {
        setUploadStage('Uploading photograph securely...');
        const uploadRes = await api.uploadReportImage(imageFile);
        imageUrl = uploadRes.image_url;
      }

      setUploadStage('Saving hazard report...');
      const report = await api.createReport({
        category,
        description: description.trim(),
        latitude: coords.lat,
        longitude: coords.lng,
        location_label: locationLabel.trim() || undefined,
        image_url: imageUrl || undefined,
      });

      setCreatedReport(report);
      emitDataUpdated();
    } catch (err) {
      setError(err.message || 'Failed to submit hazard report.');
    } finally {
      setSubmitting(false);
      setUploadStage('');
    }
  };

  if (createdReport) {
    return (
      <div className="max-w-xl mx-auto py-8 animate-cw-fade">
        <div className="cw-card-hero p-6 sm:p-8 text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-sage border border-greige shadow-nb text-vanilla flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-vanilla">
            Hazard Report Submitted
          </h1>
          <p className="text-sm text-vanilla/85 font-medium">
            Your report has been persisted and queued for authorized institutional review.
          </p>
          <div className="inline-flex items-center rounded-full bg-gold text-bordeaux border border-greige px-5 py-2 text-sm font-black tracking-wide">
            {createdReport.reportId}
          </div>
          <div className="pt-3 flex flex-col sm:flex-row gap-3 justify-center">
            <Link
              to="/student/reports"
              className="cw-pill-btn bg-gold text-bordeaux hover:bg-vanilla"
            >
              View in My Reports
            </Link>
            <button
              type="button"
              onClick={() => {
                setCreatedReport(null);
                setCategory('');
                setDescription('');
                setLocationLabel('');
                setCoords(null);
                clearImage();
              }}
              className="cw-pill-btn bg-vanilla-light text-bordeaux hover:bg-oat-light"
            >
              Submit another report
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-cw-fade">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="cw-icon-btn"
          aria-label="Go back"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-bordeaux">
            Report a Road Hazard
          </h1>
          <p className="text-sm font-medium text-charcoal-light">
            Help keep commuters informed with accurate, real-world hazard details.
          </p>
        </div>
      </div>

      {error && (
        <div
          className="rounded-2xl bg-mutedred-soft border-[1.5px] border-mutedred px-4 py-3 text-sm text-mutedred-deep font-bold"
          role="alert"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 cw-card p-5 sm:p-6 space-y-4">
          <div>
            <label className="cw-label" htmlFor="hazard-category">
              Hazard category *
            </label>
            <select
              id="hazard-category"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="cw-input"
            >
              <option value="">Select hazard category...</option>
              {HAZARD_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="cw-label" htmlFor="location-label">
              Landmark / Road name (optional)
            </label>
            <input
              id="location-label"
              type="text"
              maxLength={240}
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
              placeholder="e.g., North Gate Bus Stop crossing"
              className="cw-input"
            />
          </div>

          <div>
            <label className="cw-label" htmlFor="hazard-description">
              Description *
            </label>
            <textarea
              id="hazard-description"
              required
              rows={4}
              minLength={10}
              maxLength={1500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the condition, approximate extent, and why it affects road users..."
              className="cw-input resize-y"
            />
            <p className="text-[11px] font-bold text-greige-dark mt-1 text-right">
              {description.length}/1500
            </p>
          </div>

          <div>
            <label className="cw-label">Photograph (optional, JPEG/PNG/WebP · AI Check Active)</label>
            {inspectingImage && (
              <div className="rounded-2xl border border-greige bg-teal-soft px-4 py-4 flex items-center gap-3 text-xs font-bold text-teal-deep">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                Inspecting original image metadata &amp; AI footprints...
              </div>
            )}

            {aiRejection && (
              <div
                className="mb-3 rounded-2xl border-[1.5px] border-mutedred bg-mutedred-soft p-4 space-y-2"
                role="alert"
              >
                <div className="flex items-center gap-2 text-mutedred-deep font-black text-sm">
                  <ShieldAlert className="w-5 h-5 shrink-0" />
                  AI-Generated Image Rejected
                </div>
                <p className="text-xs font-semibold text-bordeaux">
                  This image was automatically rejected before upload (risk score:{' '}
                  {Math.round((aiRejection.risk_score || 0) * 100)}%). Please upload a genuine
                  real-world road photograph.
                </p>
                {aiRejection.signals?.length > 0 && (
                  <ul className="list-disc pl-5 text-[11px] font-medium text-mutedred-deep space-y-0.5">
                    {aiRejection.signals.map((sig, i) => (
                      <li key={i}>{sig}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {!inspectingImage && imagePreview ? (
              <div className="space-y-2">
                <div className="relative rounded-2xl overflow-hidden border border-greige shadow-nb-sm">
                  <img
                    src={imagePreview}
                    alt="Selected hazard preview"
                    className="w-full h-44 object-cover"
                  />
                  <button
                    type="button"
                    onClick={clearImage}
                    className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-bordeaux text-vanilla border border-vanilla flex items-center justify-center"
                    aria-label="Remove photograph"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {aiCheck && (
                  <div
                    className={`rounded-xl border px-3 py-2 flex items-start gap-2 text-[11px] font-bold ${
                      aiCheck.verdict === 'NO_CAMERA_METADATA_WARNING'
                        ? 'border-gold-deep bg-gold-soft text-bordeaux'
                        : 'border-sage bg-sage-soft text-sage-deep'
                    }`}
                  >
                    {aiCheck.verdict === 'NO_CAMERA_METADATA_WARNING' ? (
                      <ShieldAlert className="w-4 h-4 text-gold-deep shrink-0 mt-0.5" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>
                      {aiCheck.neural_ai_probability != null
                        ? aiCheck.verdict === 'NO_CAMERA_METADATA_WARNING'
                          ? `Uncertain AI scan (${Math.round(aiCheck.neural_ai_probability * 100)}% AI probability) — please inspect manually.`
                          : `Neural AI check passed (${Math.round(aiCheck.neural_ai_probability * 100)}% AI probability · ${aiCheck.neural_model?.split('/').pop() || 'local model'}).`
                        : aiCheck.verdict === 'NO_CAMERA_METADATA_WARNING'
                          ? 'No AI metadata found, and camera EXIF is missing.'
                          : 'Camera EXIF verified and no AI footprints detected.'}
                    </span>
                  </div>
                )}
              </div>
            ) : !inspectingImage ? (
              <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-bordeaux bg-oat-light hover:bg-gold-soft transition-colors py-6 px-4 cursor-pointer text-center">
                <Camera className="w-6 h-6 text-cherry" />
                <span className="text-sm font-extrabold text-bordeaux">
                  Tap to attach a photograph
                </span>
                <span className="text-xs font-medium text-charcoal-light">
                  Original metadata is scanned for AI footprints before compression &amp; upload
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={submitting || inspectingImage}
            className="cw-pill-btn w-full bg-mutedred text-vanilla hover:bg-cherry py-3"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {submitting ? uploadStage || 'Submitting...' : 'Submit hazard report'}
          </button>
        </div>

        <div className="lg:col-span-6 cw-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-black text-bordeaux flex items-center gap-1.5">
                <MapPin className="w-4 h-4 text-mutedred" />
                Hazard Location *
              </h2>
              <p className="text-xs font-medium text-charcoal-light">
                Use GPS or tap anywhere on the map to pin the exact spot.
              </p>
            </div>
            <button
              type="button"
              onClick={handleUseGps}
              className="cw-pill-btn bg-teal text-vanilla hover:bg-bordeaux py-2 px-4 text-xs"
            >
              <LocateFixed className="w-3.5 h-3.5" />
              Use GPS
            </button>
          </div>

          {geoStatus && <p className="text-xs font-bold text-teal-deep">{geoStatus}</p>}

          <LeafletMapView
            pickedLocation={coords}
            onPickLocation={(pt) => {
              setCoords(pt);
              setGeoStatus('Pin updated manually. Tap elsewhere to adjust.');
            }}
            className="h-[320px] sm:h-[380px]"
          />

          <div className="rounded-2xl bg-oat-light border border-greige/50 px-4 py-2.5 flex items-center justify-between text-xs">
            <span className="font-bold text-greige-dark">Selected coordinates</span>
            <span className="font-extrabold text-bordeaux">
              {coords ? formatCoords(coords.lat, coords.lng) : 'Not set'}
            </span>
          </div>
        </div>
      </form>
    </div>
  );
}
