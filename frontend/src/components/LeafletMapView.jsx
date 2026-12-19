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
  panoramas = [],
  panoramaPaths = [],
  activePanoramaId = null,
  activeEdgeKey = null,
  draftWaypoints = [],
  onSelectPanorama = null,
  onSelectEdge = null,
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
  if (boundsPoints.length === 0 && panoramas.length > 0) {
    panoramas.forEach((p) => {
      if (Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude))) {
        boundsPoints.push([Number(p.latitude), Number(p.longitude)]);
      }
    });
  }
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
      className={`relative w-full overflow-hidden rounded-[1.5rem] border border-greige shadow-nb ${className}`}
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
                color: isSelected ? '#6E46F4' : '#969386',
                weight: isSelected ? 5.5 : 3.5,
                opacity: isSelected ? 0.96 : 0.72,
                dashArray: isSelected ? undefined : '7 7',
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

        {/* 360° Campus Photo Sphere Connections (Hybrid: straight, ORS snapped footpath, or manual waypoints) */}
        {(() => {
          const byId = new Map(panoramas.map((p) => [p.panoId, p]));
          const pathByKey = new Map(panoramaPaths.map((ep) => [ep.edgeKey, ep]));
          const drawn = new Set();
          const lines = [];
          panoramas.forEach((p) => {
            (p.connectedTo || []).forEach((tid) => {
              const [firstId, secondId] = [p.panoId, tid].sort();
              const edgeKey = `${firstId}__${secondId}`;
              if (drawn.has(edgeKey)) return;
              const nodeA = byId.get(firstId);
              const nodeB = byId.get(secondId);
              if (!nodeA || !nodeB) return;
              drawn.add(edgeKey);

              const savedEdge = pathByKey.get(edgeKey);
              const isSelected = activeEdgeKey === edgeKey;
              const isCustom =
                savedEdge &&
                (savedEdge.mode === 'snapped_footpath' || savedEdge.mode === 'manual') &&
                Array.isArray(savedEdge.coordinates) &&
                savedEdge.coordinates.length >= 2;

              const positions = isCustom
                ? savedEdge.coordinates
                : [
                    [Number(nodeA.latitude), Number(nodeA.longitude)],
                    [Number(nodeB.latitude), Number(nodeB.longitude)],
                  ];

              // When editing waypoints on this exact edge, render live draft polyline instead
              if (isSelected && draftWaypoints.length > 0) {
                const draftCoords = [
                  [Number(nodeA.latitude), Number(nodeA.longitude)],
                  ...draftWaypoints,
                  [Number(nodeB.latitude), Number(nodeB.longitude)],
                ];
                lines.push(
                  <Polyline
                    key={`${edgeKey}-draft`}
                    positions={draftCoords}
                    pathOptions={{
                      color: '#542126',
                      weight: 4.5,
                      opacity: 0.95,
                      dashArray: '8 6',
                    }}
                  />
                );
                draftWaypoints.forEach((wp, idx) => {
                  lines.push(
                    <CircleMarker
                      key={`${edgeKey}-wp-${idx}`}
                      center={wp}
                      radius={5}
                      pathOptions={{
                        color: '#291218',
                        fillColor: '#D6C09A',
                        fillOpacity: 1,
                        weight: 2,
                      }}
                    >
                      <Popup>Waypoint #{idx + 1}</Popup>
                    </CircleMarker>
                  );
                });
                return;
              }

              lines.push(
                <Polyline
                  key={edgeKey}
                  positions={positions}
                  pathOptions={{
                    color: isSelected ? '#D05B50' : '#6E46F4',
                    weight: isSelected ? 5 : isCustom ? 4.2 : 3.5,
                    opacity: isSelected ? 0.98 : 0.9,
                    dashArray: isCustom ? undefined : '6 7',
                  }}
                  eventHandlers={
                    onSelectEdge
                      ? {
                          click: () =>
                            onSelectEdge({
                              edgeKey,
                              fromPanoId: firstId,
                              toPanoId: secondId,
                              mode: savedEdge?.mode || 'straight',
                              coordinates: positions,
                              waypoints: savedEdge?.waypoints || [],
                              distanceMeters: savedEdge?.distanceMeters ?? null,
                            }),
                        }
                      : undefined
                  }
                />
              );
            });
          });
          return lines;
        })()}

        {/* 360° Campus Photo Sphere Nodes */}
        {panoramas.map((p) => {
          const lat = Number(p.latitude);
          const lng = Number(p.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const isActive = activePanoramaId === p.panoId;
          return (
            <CircleMarker
              key={p.panoId}
              center={[lat, lng]}
              radius={isActive ? 12 : 9}
              pathOptions={{
                color: '#FFFFFF',
                fillColor: isActive ? '#F7D15C' : '#6E46F4',
                fillOpacity: 1,
                weight: 2.5,
              }}
              eventHandlers={{
                click: () => onSelectPanorama && onSelectPanorama(p),
              }}
            >
              <Popup>
                <div className="min-w-[160px] space-y-1">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-teal-deep">
                    360° Photo Sphere
                  </div>
                  <div className="text-sm font-black text-bordeaux">{p.title}</div>
                  {p.description && <div className="text-xs text-charcoal-light">{p.description}</div>}
                  <div className="text-[11px] font-bold text-greige-dark">
                    {(p.neighbors || []).length} linked view(s)
                  </div>
                  {onSelectPanorama && (
                    <button
                      type="button"
                      onClick={() => onSelectPanorama(p)}
                      className="mt-1.5 w-full rounded-full bg-teal text-vanilla border border-greige text-xs font-bold py-1.5 px-3"
                    >
                      Open 360° View
                    </button>
                  )}
                </div>
              </Popup>
            </CircleMarker>
          );
        })}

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
                      className="mt-1.5 w-full rounded-full bg-cherry text-vanilla border border-greige text-xs font-bold py-1.5 px-3"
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
