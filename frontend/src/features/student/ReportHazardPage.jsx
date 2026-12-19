import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Loader2,
  LocateFixed,
  MapPin,
  X,
} from 'lucide-react';
import { LeafletMapView } from '../../components/LeafletMapView';
import { api } from '../../services/api';
import { HAZARD_CATEGORIES } from '../../utils/constants';
import { formatCoords } from '../../utils/formatters';
import { compressHazardImage } from '../../utils/imageCompress';

export function ReportHazardPage() {
  const navigate = useNavigate();

  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [locationLabel, setLocationLabel] = useState('');
  const [coords, setCoords] = useState(null);
  const [geoStatus, setGeoStatus] = useState('');

  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadStage, setUploadStage] = useState('');
  const [error, setError] = useState('');
  const [createdReport, setCreatedReport] = useState(null);

  const handleUseGps = () => {
    if (!navigator.geolocation) {
      setGeoStatus('Geolocation is unavailable in this browser. Tap on the map to pin the location.');
      return;
    }
    setGeoStatus('Requesting location permission...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoStatus('GPS location captured. You can tap the map to adjust the pin.');
      },
      () => {
        setGeoStatus('Location permission denied or GPS unavailable. Tap the map to place the pin manually.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleFileChange = async (e) => {
    setError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please select a JPEG, PNG, or WebP photograph.');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setError('Please choose a photograph smaller than 12 MB.');
      return;
    }
    try {
      const compressed = await compressHazardImage(file);
      setImageFile(compressed);
      setImagePreview(URL.createObjectURL(compressed));
    } catch (err) {
      setError(err.message || 'Could not process the selected image.');
    }
  };

  const clearImage = () => {
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImageFile(null);
    setImagePreview('');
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
          <div className="w-16 h-16 rounded-2xl bg-sage border-[1.5px] border-bordeaux shadow-[3px_3px_0px_#291218] text-vanilla flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-vanilla">
            Hazard Report Submitted
          </h1>
          <p className="text-sm text-vanilla/85 font-medium">
            Your report has been persisted and queued for authorized institutional review.
          </p>
          <div className="inline-flex items-center rounded-full bg-gold text-bordeaux border-[1.5px] border-bordeaux px-5 py-2 text-sm font-black tracking-wide">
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
            <label className="cw-label">Photograph (optional, JPEG/PNG/WebP)</label>
            {imagePreview ? (
              <div className="relative rounded-2xl overflow-hidden border-[1.5px] border-bordeaux shadow-nb-sm">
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
            ) : (
              <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-bordeaux bg-oat-light hover:bg-gold-soft transition-colors py-6 px-4 cursor-pointer text-center">
                <Camera className="w-6 h-6 text-cherry" />
                <span className="text-sm font-extrabold text-bordeaux">
                  Tap to attach a photograph
                </span>
                <span className="text-xs font-medium text-charcoal-light">
                  Compressed automatically before secure Cloud Firestore storage
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting}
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

          <div className="rounded-2xl bg-oat-light border border-bordeaux/50 px-4 py-2.5 flex items-center justify-between text-xs">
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
