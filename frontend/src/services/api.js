import { auth } from './firebase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const V1 = `${API_BASE}/api/v1`;

// Lightweight client-side TTL caches for instant repeat lookups
const _clientCache = new Map();
function cacheGet(key) {
  const entry = _clientCache.get(key);
  if (entry && entry.exp > Date.now()) return entry.value;
  return null;
}
function cacheSet(key, value, ttlMs) {
  if (_clientCache.size > 200) {
    const firstKey = _clientCache.keys().next().value;
    _clientCache.delete(firstKey);
  }
  _clientCache.set(key, { value, exp: Date.now() + ttlMs });
  return value;
}

export class ApiError extends Error {
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

async function getAuthHeaders(includeJson = true) {
  const headers = {};
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth?.currentUser) {
    const token = await auth.currentUser.getIdToken();
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function request(path, { method = 'GET', body = null, isFormData = false, requireAuth = true, signal } = {}) {
  const headers = requireAuth
    ? await getAuthHeaders(!isFormData)
    : isFormData
      ? {}
      : { 'Content-Type': 'application/json' };

  let response;
  try {
    response = await fetch(`${V1}${path}`, {
      method,
      headers,
      body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      'Cannot reach the CAMPA WALK backend API. Confirm the server is running and VITE_API_BASE_URL is configured.',
      0
    );
  }

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    data = await response.json();
  }

  if (!response.ok) {
    const message =
      (data && typeof data.detail === 'string' && data.detail) ||
      (data && Array.isArray(data.detail) && data.detail[0]?.msg) ||
      `Request failed with status ${response.status}.`;
    throw new ApiError(message, response.status, data);
  }

  return data;
}

export const api = {
  // Public
  getHealth: () => request('/health', { requireAuth: false }),
  listInstitutes: () => request('/institutes', { requireAuth: false }),
  registerStudent: (payload) =>
    request('/students/register', { method: 'POST', body: payload, requireAuth: false }),
  getRoutingCapabilities: async () => {
    const cached = cacheGet('routes:capabilities');
    if (cached) return cached;
    const data = await request('/routes/capabilities', { requireAuth: false });
    return cacheSet('routes:capabilities', data, 5 * 60 * 1000);
  },

  // User profile
  getMe: () => request('/users/me'),
  updateMe: (payload) => request('/users/me', { method: 'PATCH', body: payload }),

  // Student routing & risk assessment
  geocode: async (query, limit = 5, { signal } = {}) => {
    const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ');
    const cacheKey = `geo:${limit}:${normalized}`;
    const cached = cacheGet(cacheKey);
    if (cached) return cached;
    const data = await request('/routes/geocode', {
      method: 'POST',
      body: { query, limit },
      signal,
    });
    return cacheSet(cacheKey, data, 10 * 60 * 1000);
  },
  searchRoutes: (payload) => request('/routes/search', { method: 'POST', body: payload }),
  getAssessment: (id) => request(`/routes/assessments/${encodeURIComponent(id)}`),

  // Student hazard reporting
  inspectReportImage: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request('/reports/inspect-image', { method: 'POST', body: fd, isFormData: true });
  },
  uploadReportImage: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request('/reports/upload-image', { method: 'POST', body: fd, isFormData: true });
  },
  createReport: (payload) => request('/reports', { method: 'POST', body: payload }),
  getMyReports: () => request('/reports/my'),
  getMyReportDetail: (id) => request(`/reports/${encodeURIComponent(id)}`),
  getNearbyHazards: () => request('/reports/nearby'),

  // Institute administration
  getInstituteDashboard: () => request('/institute/dashboard'),
  getInstituteReports: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/institute/reports${suffix}`);
  },
  getInstituteReportDetail: (id) => request(`/institute/reports/${encodeURIComponent(id)}`),
  updateReportStatus: (id, payload) =>
    request(`/institute/reports/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: payload,
    }),
  assignReportIssue: (id, payload) =>
    request(`/institute/reports/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: payload,
    }),
  deleteInstituteReport: (id) =>
    request(`/institute/reports/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getInstituteAnalytics: () => request('/institute/analytics'),
  getSafetyMapHazards: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/institute/hazards/map${suffix}`);
  },
  getInstituteUsers: () => request('/institute/users'),
  getInstituteSettings: () => request('/institute/settings'),
  updateCoverageConfig: (payload) =>
    request('/institute/settings/coverage', { method: 'PATCH', body: payload }),

  // Notifications
  getNotifications: () => request('/notifications'),
  markNotificationRead: (id) =>
    request(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () => request('/notifications/read-all', { method: 'POST' }),
  saveFcmToken: (token) =>
    request('/notifications/fcm-token', { method: 'POST', body: { token } }),

  // Campus 360° Photo Spheres
  getPanoramas: () => request('/panoramas'),
  getInstitutePanoramas: () => request('/institute/panoramas'),
  uploadPanoramaImage: (file) => {
    const fd = new FormData();
    fd.append('file', file);
    return request('/institute/panoramas/upload-image', {
      method: 'POST',
      body: fd,
      isFormData: true,
    });
  },
  createPanorama: (payload) =>
    request('/institute/panoramas', { method: 'POST', body: payload }),
  updatePanorama: (id, payload) =>
    request(`/institute/panoramas/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: payload,
    }),
  deletePanorama: (id) =>
    request(`/institute/panoramas/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  snapPanoramaPath: (payload) =>
    request('/institute/panoramas/paths/snap', {
      method: 'POST',
      body: payload,
    }),
  savePanoramaPath: (payload) =>
    request('/institute/panoramas/paths', {
      method: 'PUT',
      body: payload,
    }),

  // Hey Campa Voice Co-Pilot
  getHomeLocation: () => request('/assistant/home'),
  saveHomeLocation: (payload) =>
    request('/assistant/home', {
      method: 'PUT',
      body: payload,
    }),
  queryAssistant: (payload) =>
    request('/assistant/query', {
      method: 'POST',
      body: payload,
    }),
  synthesizeAssistantVoice: async (payload) => {
    const headers = await getAuthHeaders(true);
    headers.Accept = 'audio/mpeg';
    const resp = await fetch(`${V1}/assistant/tts`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      let detail = `TTS failed (${resp.status})`;
      try {
        const j = await resp.json();
        if (j?.detail) detail = j.detail;
      } catch {
        // ignore non-json error body
      }
      throw new ApiError(detail, resp.status);
    }
    return resp.blob();
  },
};
