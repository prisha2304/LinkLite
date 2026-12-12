const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
const TOKEN_KEY = 'linklite_auth_token';

export function getAuthToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
  } catch {}
}

export function clearAuthToken() {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {}
}

const BACKEND_ORIGIN =
  import.meta.env.VITE_SHORT_BASE_URL ||
  API_BASE ||
  (import.meta.env.DEV
    ? (import.meta.env.VITE_BACKEND_ORIGIN || 'http://localhost:3000')
    : window.location.origin);

export function getShortUrl(code) {
  return `${BACKEND_ORIGIN.replace(/\/+$/, '')}/${code}`;
}

/**
 * Returns a fully qualified, safe image URL for user avatars.
 * Handles both absolute URLs (e.g. Google OAuth avatars) and local upload paths.
 */
export function getAvatarUrl(avatar) {
  if (!avatar) return null;
  const str = String(avatar).trim();
  if (!str) return null;
  if (str.startsWith('http://') || str.startsWith('https://') || str.startsWith('data:')) {
    return str;
  }
  // Ensure leading slash and prepend backend origin if needed
  const normalized = str.startsWith('/') ? str : `/${str}`;
  return `${BACKEND_ORIGIN}${normalized}`;
}

async function request(url, options = {}) {
  const fullUrl = url.startsWith('http') ? url : `${API_BASE}${url}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);

  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const bearerToken = getAuthToken();
  if (bearerToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  try {
    const res = await fetch(fullUrl, {
      credentials: 'include',
      ...options,
      headers,
      signal: controller.signal
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed with status ${res.status}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out while contacting the LinkLite server.');
    }
    if (err.name === 'TypeError' && err.message.toLowerCase().includes('fetch')) {
      throw new Error('Unable to connect to the LinkLite server. Please verify the backend is running.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export const api = {
  // Health & Wake-up (idempotent GET only)
  checkHealth: async (timeoutMs = 8000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${API_BASE}/api/health`, {
        method: 'GET',
        signal: controller.signal
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => ({}));
      return data.status === 'ok';
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  },

  wakeBackend: async ({ onWaking, maxWaitMs = 60000 } = {}) => {
    const start = Date.now();
    // Fast initial probe (2.5s); if slow or sleeping, show waking UI and poll with backoff
    const quickOk = await api.checkHealth(2500);
    if (quickOk) return true;

    if (onWaking) onWaking();

    let delayMs = 2000;
    while (Date.now() - start < maxWaitMs) {
      await new Promise((r) => setTimeout(r, delayMs));
      const ok = await api.checkHealth(8000);
      if (ok) return true;
      delayMs = Math.min(delayMs + 1000, 5000);
    }
    return false;
  },

  // Auth & Profile
  getMe: () => request('/api/auth/me'),
  getProfile: () => request('/api/auth/profile'),
  updateProfile: (payload) =>
    request('/api/auth/profile', { method: 'PATCH', body: JSON.stringify(payload) }),
  signIn: async (payload) => {
    const data = await request('/api/auth/signin', { method: 'POST', body: JSON.stringify(payload) });
    if (data.token) setAuthToken(data.token);
    return data;
  },
  adminSignIn: async (payload) => {
    const data = await request('/api/auth/admin/signin', { method: 'POST', body: JSON.stringify(payload) });
    if (data.token) setAuthToken(data.token);
    return data;
  },
  signUp: async (payload) => {
    const data = await request('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) });
    if (data.token) setAuthToken(data.token);
    return data;
  },
  signOut: async () => {
    clearAuthToken();
    return request('/api/auth/signout', { method: 'POST' });
  },
  exchangeOAuthCode: async (code) => {
    const data = await request('/api/auth/oauth-exchange', {
      method: 'POST',
      body: JSON.stringify({ code })
    });
    if (data.token) setAuthToken(data.token);
    return data;
  },
  changePassword: (payload) =>
    request('/api/auth/change-password', { method: 'PATCH', body: JSON.stringify(payload) }),
  signInWithGoogleDemo: (payload = {}) =>
    request('/api/auth/google', { method: 'POST', body: JSON.stringify(payload) }),
  getGoogleAuthUrl: () => `${API_BASE}/api/auth/google`,
  uploadAvatar: (file) => {
    const formData = new FormData();
    formData.append('avatar', file);
    const bearerToken = getAuthToken();
    return fetch(`${API_BASE}/api/auth/avatar`, {
      method: 'POST',
      credentials: 'include',
      headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {},
      body: formData
    }).then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to upload avatar');
      return data;
    });
  },

  // URLs
  fetchUrls: (search = '') => {
    const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    return request(`/api/urls${qs}`);
  },
  createUrl: (payload) => request('/api/urls', { method: 'POST', body: JSON.stringify(payload) }),
  updateUrl: (code, url) =>
    request(`/api/urls/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      body: JSON.stringify({ url })
    }),
  toggleUrlStatus: (code) =>
    request(`/api/urls/${encodeURIComponent(code)}/toggle-status`, { method: 'PATCH' }),
  deleteUrl: (code) =>
    request(`/api/urls/${encodeURIComponent(code)}`, { method: 'DELETE' }),
  bulkDeleteUrls: (codes) =>
    request('/api/urls/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ codes })
    }),
  fetchQrCode: (code) => request(`/api/urls/${encodeURIComponent(code)}/qr`),
  verifyLinkPassword: (code, password) =>
    request(`/api/urls/${encodeURIComponent(code)}/verify-password`, {
      method: 'POST',
      body: JSON.stringify({ password })
    }),

  // Analytics & Contact
  fetchAnalytics: () => request('/api/analytics'),
  submitContact: (payload) =>
    request('/api/contact', { method: 'POST', body: JSON.stringify(payload) }),

  // Admin APIs
  fetchAdminAnalytics: () => request('/api/admin/analytics'),
  fetchAdminUsers: ({ search = '', role = 'all' } = {}) => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (role && role !== 'all') params.set('role', role);
    const qs = params.toString();
    return request(`/api/admin/users${qs ? `?${qs}` : ''}`);
  },
  fetchAdminUrls: ({ search = '', status = 'all', sort = 'newest' } = {}) => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status && status !== 'all') params.set('status', status);
    if (sort) params.set('sort', sort);
    const qs = params.toString();
    return request(`/api/admin/urls${qs ? `?${qs}` : ''}`);
  },
  adminToggleUrlStatus: (code) =>
    request(`/api/admin/urls/${encodeURIComponent(code)}/toggle-status`, { method: 'PATCH' }),
  adminDeleteUrl: (code) =>
    request(`/api/admin/urls/${encodeURIComponent(code)}`, { method: 'DELETE' })
};
