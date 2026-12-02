const BACKEND_ORIGIN = import.meta.env.DEV
  ? 'http://localhost:3000'
  : window.location.origin;

export function getShortUrl(code) {
  return `${BACKEND_ORIGIN}/${code}`;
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
  try {
    const res = await fetch(url, {
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed with status ${res.status}`);
    }
    return data;
  } catch (err) {
    if (err.name === 'TypeError' && err.message.toLowerCase().includes('fetch')) {
      throw new Error('Unable to connect to the LinkLite server. Please verify the backend is running.');
    }
    throw err;
  }
}

export const api = {
  // Auth & Profile
  getMe: () => request('/api/auth/me'),
  getProfile: () => request('/api/auth/profile'),
  updateProfile: (payload) =>
    request('/api/auth/profile', { method: 'PATCH', body: JSON.stringify(payload) }),
  signIn: (payload) => request('/api/auth/signin', { method: 'POST', body: JSON.stringify(payload) }),
  signUp: (payload) => request('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),
  signOut: () => request('/api/auth/signout', { method: 'POST' }),
  signInWithGoogleDemo: (payload = {}) =>
    request('/api/auth/google', { method: 'POST', body: JSON.stringify(payload) }),
  getGoogleAuthUrl: () => '/api/auth/google',
  uploadAvatar: (file) => {
    const formData = new FormData();
    formData.append('avatar', file);
    return fetch('/api/auth/avatar', {
      method: 'POST',
      credentials: 'include',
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
    request('/api/contact', { method: 'POST', body: JSON.stringify(payload) })
};
