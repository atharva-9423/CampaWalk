import { auth } from './firebase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');
const V1 = `${API_BASE}/api/v1`;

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

async function request(path, { method = 'GET', body = null, isFormData = false, requireAuth = true } = {}) {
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
    });
  } catch {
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
  getRoutingCapabilities: () => request('/routes/capabilities', { requireAuth: false }),

  // User profile
  getMe: () => request('/users/me'),
  updateMe: (payload) => request('/users/me', { method: 'PATCH', body: payload }),

  // Student routing & risk assessment
  geocode: (query, limit = 5) =>
    request('/routes/geocode', { method: 'POST', body: { query, limit } }),
  searchRoutes: (payload) => request('/routes/search', { method: 'POST', body: payload }),
  getAssessment: (id) => request(`/routes/assessments/${encodeURIComponent(id)}`),

  // Student hazard reporting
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
};
