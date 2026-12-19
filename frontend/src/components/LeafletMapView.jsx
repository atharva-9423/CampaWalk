import { useEffect } from 'react';
import L from 'leaflet';
import {
  CircleMarker,
  MapContainer,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM, REPORT_STATUS_META } from '../utils/constants';
import { formatShortDate } from '../utils/formatters';

function MapAutoAdjust({ boundsPoints, center, zoom }) {
  const map = useMap();

  useEffect(() => {
    const raf = requestAnimationFrame(() => map.invalidateSize());
    const container = map.getContainer();
    let observer;
    if (typeof ResizeObserver !== 'undefined' && container) {
      observer = new ResizeObserver(() => map.invalidateSize());
      observer.observe(container);
    }
    return () => {
      cancelAnimationFrame(raf);
      if (observer) observer.disconnect();
    };
  }, [map]);

  useEffect(() => {
    if (boundsPoints && boundsPoints.length >= 2) {
      const valid = boundsPoints.filter(
        (pt) => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])
      );
      if (valid.length >= 2) {
        const bounds = L.latLngBounds(valid);
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
        return;
      }
    }
    if (center && Number.isFinite(center[0]) && Number.isFinite(center[1])) {
      map.setView(center, zoom || 14);
    }
  }, [map, boundsPoints, center, zoom]);

  return null;
}

function MapClickPicker({ onPick }) {
  useMapEvents({
    click(e) {
      if (onPick) {
        onPick({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    },
  });
  return null;
}

export function LeafletMapView({
  hazards = [],
  routes = [],
  selectedRouteId = null,
  origin = null,
  destination = null,
  userLocation = null,
  pickedLocation = null,
  onPickLocation = null,
  onSelectHazard = null,
  className = 'h-[320px] sm:h-[380px] lg:h-[440px]',
}) {
  const boundsPoints = [];
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lng)) {
    boundsPoints.push([origin.lat, origin.lng]);
  }
  if (destination && Number.isFinite(destination.lat) && Number.isFinite(destination.lng)) {
    boundsPoints.push([destination.lat, destination.lng]);
  }
  routes.forEach((r) => {
    if (Array.isArray(r.coordinates) && r.coordinates.length > 0) {
      const step = Math.max(1, Math.floor(r.coordinates.length / 25));
      for (let i = 0; i < r.coordinates.length; i += step) {
        boundsPoints.push(r.coordinates[i]);
      }
      boundsPoints.push(r.coordinates[r.coordinates.length - 1]);
    }
  });
  if (boundsPoints.length === 0 && hazards.length > 0) {
    hazards.forEach((h) => {
      if (Number.isFinite(Number(h.latitude)) && Number.isFinite(Number(h.longitude))) {
        boundsPoints.push([Number(h.latitude), Number(h.longitude)]);
      }
    });
  }

  const singleCenter =
    boundsPoints.length === 0
      ? pickedLocation
        ? [pickedLocation.lat, pickedLocation.lng]
        : userLocation
          ? [userLocation.lat, userLocation.lng]
          : DEFAULT_MAP_CENTER
      : null;

  const singleZoom = pickedLocation || userLocation ? 15 : DEFAULT_MAP_ZOOM;

  return (
    <div
      className={`relative w-full overflow-hidden rounded-[1.5rem] border-[1.5px] border-bordeaux shadow-nb ${className}`}
    >
      <MapContainer
        center={singleCenter || DEFAULT_MAP_CENTER}
        zoom={singleZoom}
        scrollWheelZoom
        className="w-full h-full"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <MapAutoAdjust
          boundsPoints={boundsPoints.length >= 2 ? boundsPoints : null}
          center={boundsPoints.length === 1 ? boundsPoints[0] : singleCenter}
          zoom={boundsPoints.length === 1 ? 15 : singleZoom}
        />

        {onPickLocation && <MapClickPicker onPick={onPickLocation} />}

        {/* Routes — Cherry Velvet selected, Warm Greige alternative */}
        {routes.map((route) => {
          const isSelected = selectedRouteId === route.route_id;
          return (
            <Polyline
              key={route.route_id}
              positions={route.coordinates}
              pathOptions={{
                color: isSelected ? '#542126' : '#8A7B72',
                weight: isSelected ? 6 : 4,
                opacity: isSelected ? 0.95 : 0.7,
                dashArray: isSelected ? undefined : '8 8',
              }}
            />
          );
        })}

        {/* Origin & Destination Markers */}
        {origin && Number.isFinite(origin.lat) && (
          <CircleMarker
            center={[origin.lat, origin.lng]}
            radius={8}
            pathOptions={{ color: '#291218', fillColor: '#D6C09A', fillOpacity: 1, weight: 2.5 }}
          >
            <Popup>
              <strong>Origin</strong>
              <div className="text-xs mt-0.5">{origin.label || 'Selected starting point'}</div>
            </Popup>
          </CircleMarker>
        )}

        {destination && Number.isFinite(destination.lat) && (
          <CircleMarker
            center={[destination.lat, destination.lng]}
            radius={8}
            pathOptions={{ color: '#F4EDE3', fillColor: '#291218', fillOpacity: 1, weight: 2.5 }}
          >
            <Popup>
              <strong>Destination</strong>
              <div className="text-xs mt-0.5">{destination.label || 'Selected destination'}</div>
            </Popup>
          </CircleMarker>
        )}

        {/* Current user GPS position */}
        {userLocation && Number.isFinite(userLocation.lat) && (
          <CircleMarker
            center={[userLocation.lat, userLocation.lng]}
            radius={7}
            pathOptions={{ color: '#291218', fillColor: '#2F7775', fillOpacity: 1, weight: 2 }}
          >
            <Popup>Your current location</Popup>
          </CircleMarker>
        )}

        {/* Manual report pin */}
        {pickedLocation && Number.isFinite(pickedLocation.lat) && (
          <CircleMarker
            center={[pickedLocation.lat, pickedLocation.lng]}
            radius={9}
            pathOptions={{ color: '#291218', fillColor: '#9E3F45', fillOpacity: 1, weight: 2.5 }}
          >
            <Popup>
              <strong>Hazard location pin</strong>
              <div className="text-xs mt-0.5">
                {pickedLocation.lat.toFixed(5)}, {pickedLocation.lng.toFixed(5)}
              </div>
            </Popup>
          </CircleMarker>
        )}

        {/* Genuine hazard markers */}
        {hazards.map((h) => {
          const lat = Number(h.latitude);
          const lng = Number(h.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const meta = REPORT_STATUS_META[h.status] || { color: '#6D6057', label: h.status };
          return (
            <CircleMarker
              key={h.reportId || `${lat}-${lng}`}
              center={[lat, lng]}
              radius={h.status === 'VERIFIED' || h.status === 'ACTION_ASSIGNED' ? 9 : 7}
              pathOptions={{
                color: '#291218',
                fillColor: meta.color,
                fillOpacity: 0.95,
                weight: 2,
              }}
              eventHandlers={{
                click: () => onSelectHazard && onSelectHazard(h),
              }}
            >
              <Popup>
                <div className="min-w-[160px] space-y-1">
                  <div className="text-[11px] font-extrabold uppercase tracking-wide text-cherry">
                    {h.reportId}
                  </div>
                  <div className="text-sm font-extrabold text-bordeaux">
                    {h.categoryLabel || h.category_label || h.category}
                  </div>
                  <div className="text-xs font-bold" style={{ color: meta.color }}>
                    {meta.label}
                  </div>
                  {(h.locationLabel || h.location_label) && (
                    <div className="text-xs text-charcoal-light">
                      {h.locationLabel || h.location_label}
                    </div>
                  )}
                  {(h.submittedAt || h.submitted_at) && (
                    <div className="text-[11px] text-greige-dark font-medium">
                      Reported {formatShortDate(h.submittedAt || h.submitted_at)}
                    </div>
                  )}
                  {onSelectHazard && (
                    <button
                      type="button"
                      onClick={() => onSelectHazard(h)}
                      className="mt-1.5 w-full rounded-full bg-cherry text-vanilla border border-bordeaux text-xs font-bold py-1.5 px-3"
                    >
                      Inspect hazard
                    </button>
                  )}
                </div>
              </Popup>
            </CircleMarker>
          );
        })}
      </MapContainer>
    </div>
  );
}
