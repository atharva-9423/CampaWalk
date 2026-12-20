import { haversineMeters } from './formatters';

const HAZARD_PENALTY_BY_CATEGORY = {
  pothole: 140,
  waterlogging: 150,
  road_obstruction: 170,
  damaged_road: 130,
  dangerous_condition: 160,
  poor_lighting: 110,
  unsafe_crossing: 150,
  other: 100,
};

function pointToSegmentMeters(pLat, pLng, aLat, aLng, bLat, bLng) {
  // Fast local planar projection accurate for campus distances (<5 km)
  const cosLat = Math.cos(((aLat + bLat) * 0.5 * Math.PI) / 180);
  const mPerDegLat = 111320;
  const mPerDegLng = 111320 * Math.max(0.2, cosLat);

  const px = (pLng - aLng) * mPerDegLng;
  const py = (pLat - aLat) * mPerDegLat;
  const bx = (bLng - aLng) * mPerDegLng;
  const by = (bLat - aLat) * mPerDegLat;

  const lenSq = bx * bx + by * by;
  if (lenSq < 1e-4) return Math.hypot(px, py);
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  return Math.hypot(px - t * bx, py - t * by);
}

function getEdgesForNode(node, byId) {
  const seen = new Set();
  const edges = [];

  const pushEdge = (targetId, distHint) => {
    if (!targetId || targetId === node.panoId || seen.has(targetId) || !byId.has(targetId)) return;
    seen.add(targetId);
    const target = byId.get(targetId);
    let meters = null;
    if (typeof distHint === 'number' && Number.isFinite(distHint) && distHint > 0) {
      meters = distHint;
    } else if (
      node.latitude != null &&
      node.longitude != null &&
      target.latitude != null &&
      target.longitude != null
    ) {
      meters = haversineMeters(
        Number(node.latitude),
        Number(node.longitude),
        Number(target.latitude),
        Number(target.longitude)
      );
    }
    edges.push({ to: targetId, meters });
  };

  (node.hotspots || []).forEach((hs) => pushEdge(hs.targetPanoId, hs.distanceMeters));
  (node.neighbors || []).forEach((nb) => pushEdge(nb.panoId, nb.distanceMeters));
  (node.linkedPanoIds || []).forEach((id) => pushEdge(id, null));
  return edges;
}

function edgeHazards(fromNode, toNode, hazards) {
  if (!hazards?.length) return [];
  const hasFrom = fromNode.latitude != null && fromNode.longitude != null;
  const hasTo = toNode.latitude != null && toNode.longitude != null;
  if (!hasFrom && !hasTo) return [];

  const hits = [];
  for (const h of hazards) {
    const hLat = Number(h.latitude);
    const hLng = Number(h.longitude);
    if (!Number.isFinite(hLat) || !Number.isFinite(hLng)) continue;

    let dist = Infinity;
    if (hasFrom && hasTo) {
      dist = pointToSegmentMeters(
        hLat,
        hLng,
        Number(fromNode.latitude),
        Number(fromNode.longitude),
        Number(toNode.latitude),
        Number(toNode.longitude)
      );
    } else if (hasTo) {
      dist = haversineMeters(hLat, hLng, Number(toNode.latitude), Number(toNode.longitude));
    } else {
      dist = haversineMeters(hLat, hLng, Number(fromNode.latitude), Number(fromNode.longitude));
    }

    if (dist <= 45) {
      hits.push(h);
    }
  }
  return hits;
}

function runDijkstra(byId, startId, destId, hazards, useSafetyPenalty) {
  const dist = new Map();
  const prev = new Map();
  const edgeMeta = new Map();
  const visited = new Set();

  byId.forEach((_, id) => dist.set(id, Infinity));
  dist.set(startId, 0);

  while (visited.size < byId.size) {
    let currId = null;
    let best = Infinity;
    for (const [id, d] of dist.entries()) {
      if (!visited.has(id) && d < best) {
        best = d;
        currId = id;
      }
    }
    if (currId === null || best === Infinity) break;
    if (currId === destId) break;
    visited.add(currId);

    const currNode = byId.get(currId);
    for (const edge of getEdgesForNode(currNode, byId)) {
      if (visited.has(edge.to)) continue;
      const toNode = byId.get(edge.to);
      const baseCost = edge.meters != null ? Math.max(5, edge.meters) : 25;
      const hits = edgeHazards(currNode, toNode, hazards);
      let penalty = 0;
      if (useSafetyPenalty && hits.length > 0) {
        for (const h of hits) {
          const cat = String(h.category || 'other').toLowerCase();
          penalty += HAZARD_PENALTY_BY_CATEGORY[cat] ?? 100;
        }
      }
      const alt = best + baseCost + penalty;
      if (alt < (dist.get(edge.to) ?? Infinity)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, currId);
        edgeMeta.set(edge.to, { meters: edge.meters, hazards: hits });
      }
    }
  }

  if (!prev.has(destId) && startId !== destId) {
    return null;
  }

  const pathIds = [];
  const hazardIds = new Set();
  const pathHazards = [];
  let totalMeters = 0;
  let allHaveMeters = true;

  let cur = destId;
  while (cur) {
    pathIds.unshift(cur);
    if (cur === startId) break;
    const meta = edgeMeta.get(cur);
    if (meta?.meters != null) {
      totalMeters += meta.meters;
    } else {
      allHaveMeters = false;
    }
    (meta?.hazards || []).forEach((h) => {
      const hid = h.reportId || `${h.latitude}-${h.longitude}`;
      if (!hazardIds.has(hid)) {
        hazardIds.add(hid);
        pathHazards.push(h);
      }
    });
    cur = prev.get(cur);
  }

  return {
    pathIds,
    totalMeters: allHaveMeters && pathIds.length > 1 ? Math.round(totalMeters) : null,
    hazardsOnPath: pathHazards,
  };
}

/**
 * Compute the easiest AND safest path between two 360° campus photo spheres
 * using weighted Dijkstra combining walking distance + verified hazard penalties.
 */
export function findSafestCampusPath(panoramas, hazards, startPanoId, destPanoId) {
  if (!Array.isArray(panoramas) || !startPanoId || !destPanoId) {
    return { found: false, pathIds: [], pathNodes: [], nextHopId: null, hops: 0, hazardsOnPath: [], hazardsAvoided: 0 };
  }
  const byId = new Map(panoramas.map((p) => [p.panoId, p]));
  if (!byId.has(startPanoId) || !byId.has(destPanoId)) {
    return { found: false, pathIds: [], pathNodes: [], nextHopId: null, hops: 0, hazardsOnPath: [], hazardsAvoided: 0 };
  }

  if (startPanoId === destPanoId) {
    return {
      found: true,
      arrived: true,
      pathIds: [startPanoId],
      pathNodes: [byId.get(startPanoId)],
      nextHopId: null,
      hops: 0,
      totalDistanceMeters: 0,
      hazardsOnPath: [],
      hazardsAvoided: 0,
      isSafestDetour: false,
    };
  }

  const safest = runDijkstra(byId, startPanoId, destPanoId, hazards || [], true);
  if (!safest) {
    return { found: false, pathIds: [], pathNodes: [], nextHopId: null, hops: 0, hazardsOnPath: [], hazardsAvoided: 0 };
  }

  const shortest = runDijkstra(byId, startPanoId, destPanoId, hazards || [], false);
  const shortestHazCount = shortest?.hazardsOnPath?.length || 0;
  const safestHazCount = safest.hazardsOnPath.length;
  const hazardsAvoided = Math.max(0, shortestHazCount - safestHazCount);

  return {
    found: true,
    arrived: false,
    pathIds: safest.pathIds,
    pathNodes: safest.pathIds.map((id) => byId.get(id)).filter(Boolean),
    nextHopId: safest.pathIds[1] || null,
    hops: Math.max(0, safest.pathIds.length - 1),
    totalDistanceMeters: safest.totalMeters,
    hazardsOnPath: safest.hazardsOnPath,
    hazardsAvoided,
    isSafestDetour: hazardsAvoided > 0,
  };
}
