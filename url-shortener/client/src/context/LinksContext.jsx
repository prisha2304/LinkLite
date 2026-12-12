import { createContext, useCallback, useEffect, useReducer } from 'react';
import { api } from '../services/api';

export const LinksContext = createContext(null);

// Deduplicate OAuth code exchange across React StrictMode double-mounts
const inFlightOAuthExchanges = new Map();

function runSingleOAuthExchange(oauthCode) {
  if (!inFlightOAuthExchanges.has(oauthCode)) {
    const p = api.exchangeOAuthCode(oauthCode).finally(() => {
      setTimeout(() => inFlightOAuthExchanges.delete(oauthCode), 5000);
    });
    inFlightOAuthExchanges.set(oauthCode, p);
  }
  return inFlightOAuthExchanges.get(oauthCode);
}

export function getLinkStatus(link) {
  if (!link.isActive) return 'disabled';
  if (link.expiryDate && new Date(link.expiryDate) < new Date()) return 'expired';
  if (link.maxClicks && link.clicks >= link.maxClicks) return 'expired';
  if (link.isOneTime && link.isUsed) return 'expired';
  return 'active';
}

const OAUTH_ERROR_MESSAGES = {
  email_not_verified: 'Your Google email address is not verified. Please verify your email with Google and try again.',
  account_mismatch: 'This email is already linked to a different Google account. Please sign in with your email and password.',
  oauth_denied: 'Google sign-in was cancelled or denied.',
  token_exchange_failed: 'Could not complete Google token exchange. Please try again.',
  exchange_expired: 'Your Google login session expired. Please try signing in again.'
};

const initialState = {
  user: null,
  authLoading: true,
  backendStatus: 'checking', // 'checking' | 'waking' | 'ready' | 'unavailable'
  authError: '',
  links: [],
  analytics: null,
  loading: false,
  error: null,
  search: '',
  statusFilter: 'all',
  sortBy: 'newest',
  selectedCodes: [],
  qrModal: { open: false, code: '', shortUrl: '', qrDataUrl: '', loading: false, error: '' },
  editModal: { open: false, link: null }
};

function linksReducer(state, action) {
  switch (action.type) {
    case 'FETCH_START':
      return { ...state, loading: true, error: null };
    case 'FETCH_SUCCESS':
      return {
        ...state,
        loading: false,
        error: null,
        links: action.payload.links,
        analytics: action.payload.analytics,
        selectedCodes: state.selectedCodes.filter((c) =>
          action.payload.links.some((l) => l.code === c)
        )
      };
    case 'FETCH_ERROR':
      return { ...state, loading: false, error: action.payload };
    case 'SET_USER':
      return { ...state, user: action.payload, authLoading: false };
    case 'SET_BACKEND_STATUS':
      return { ...state, backendStatus: action.payload };
    case 'SET_AUTH_ERROR':
      return { ...state, authError: action.payload || '' };
    case 'CLEAR_AUTH_ERROR':
      return { ...state, authError: '' };
    case 'CLEAR_PRIVATE_DATA':
      return {
        ...state,
        links: [],
        analytics: null,
        loading: false,
        error: null,
        selectedCodes: []
      };
    case 'SET_SEARCH':
      return { ...state, search: action.payload };
    case 'SET_STATUS_FILTER':
      return { ...state, statusFilter: action.payload };
    case 'SET_SORT_BY':
      return { ...state, sortBy: action.payload };
    case 'TOGGLE_SELECT_CODE': {
      const exists = state.selectedCodes.includes(action.payload);
      return {
        ...state,
        selectedCodes: exists
          ? state.selectedCodes.filter((c) => c !== action.payload)
          : [...state.selectedCodes, action.payload]
      };
    }
    case 'SELECT_ALL_CODES':
      return { ...state, selectedCodes: action.payload };
    case 'CLEAR_SELECTION':
      return { ...state, selectedCodes: [] };
    case 'OPEN_QR_MODAL':
      return {
        ...state,
        qrModal: { open: true, code: action.payload, shortUrl: '', qrDataUrl: '', loading: true, error: '' }
      };
    case 'QR_MODAL_LOADED':
      return {
        ...state,
        qrModal: {
          ...state.qrModal,
          loading: false,
          shortUrl: action.payload.shortUrl,
          qrDataUrl: action.payload.qrDataUrl
        }
      };
    case 'QR_MODAL_ERROR':
      return {
        ...state,
        qrModal: { ...state.qrModal, loading: false, error: action.payload }
      };
    case 'CLOSE_QR_MODAL':
      return { ...state, qrModal: initialState.qrModal };
    case 'OPEN_EDIT_MODAL':
      return { ...state, editModal: { open: true, link: action.payload } };
    case 'CLOSE_EDIT_MODAL':
      return { ...state, editModal: { open: false, link: null } };
    default:
      return state;
  }
}

export function LinksProvider({ children }) {
  const [state, dispatch] = useReducer(linksReducer, initialState);

  const refreshData = useCallback(async (searchOverride) => {
    dispatch({ type: 'FETCH_START' });
    try {
      const term = searchOverride !== undefined ? searchOverride : state.search;
      const [links, analytics] = await Promise.all([
        api.fetchUrls(term),
        api.fetchAnalytics()
      ]);
      dispatch({ type: 'FETCH_SUCCESS', payload: { links, analytics } });
    } catch (err) {
      dispatch({ type: 'FETCH_ERROR', payload: err.message });
    }
  }, [state.search]);

  const checkAuth = useCallback(async () => {
    try {
      const data = await api.getMe();
      const authenticatedUser = data.user || null;
      dispatch({ type: 'SET_USER', payload: authenticatedUser });
      if (!authenticatedUser) {
        dispatch({ type: 'CLEAR_PRIVATE_DATA' });
      }
      return authenticatedUser;
    } catch {
      dispatch({ type: 'SET_USER', payload: null });
      dispatch({ type: 'CLEAR_PRIVATE_DATA' });
      return null;
    }
  }, []);

  const initBackendAndAuth = useCallback(async () => {
    dispatch({ type: 'SET_BACKEND_STATUS', payload: 'checking' });

    const ready = await api.wakeBackend({
      onWaking: () => dispatch({ type: 'SET_BACKEND_STATUS', payload: 'waking' }),
      maxWaitMs: 65000
    });

    if (!ready) {
      dispatch({ type: 'SET_BACKEND_STATUS', payload: 'unavailable' });
      dispatch({ type: 'SET_USER', payload: null });
      return;
    }

    dispatch({ type: 'SET_BACKEND_STATUS', payload: 'ready' });

    const params = new URLSearchParams(window.location.search);
    const oauthCode = params.get('oauth_code');
    const authStatus = params.get('auth');
    const authReason = params.get('reason');
    const hasAuthParam = params.has('auth') || params.has('reason');

    if (authStatus === 'error') {
      const msg =
        OAUTH_ERROR_MESSAGES[authReason] ||
        'Google sign-in could not be completed. Please try again or sign in with email and password.';
      dispatch({ type: 'SET_AUTH_ERROR', payload: msg });
    }

    if (oauthCode) {
      try {
        await runSingleOAuthExchange(oauthCode);
      } catch {
        dispatch({ type: 'SET_AUTH_ERROR', payload: OAUTH_ERROR_MESSAGES.exchange_expired });
      }
    }

    if (oauthCode || hasAuthParam) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    const authenticatedUser = await checkAuth();
    if (authenticatedUser) {
      dispatch({ type: 'CLEAR_AUTH_ERROR' });
      refreshData('');
    }
  }, [checkAuth, refreshData]);

  useEffect(() => {
    initBackendAndAuth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openQrModal = useCallback(async (code) => {
    dispatch({ type: 'OPEN_QR_MODAL', payload: code });
    try {
      const data = await api.fetchQrCode(code);
      dispatch({ type: 'QR_MODAL_LOADED', payload: data });
    } catch (err) {
      dispatch({ type: 'QR_MODAL_ERROR', payload: err.message });
    }
  }, []);

  const value = {
    state,
    dispatch,
    refreshData,
    checkAuth,
    retryWakeUp: initBackendAndAuth,
    openQrModal
  };

  return <LinksContext.Provider value={value}>{children}</LinksContext.Provider>;
}
