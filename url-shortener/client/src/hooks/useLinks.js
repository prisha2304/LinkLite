import { useContext, useMemo } from 'react';
import { LinksContext, getLinkStatus } from '../context/LinksContext';
import { api } from '../services/api';

export function useLinks() {
  const ctx = useContext(LinksContext);
  if (!ctx) {
    throw new Error('useLinks must be used inside a LinksProvider');
  }

  const { state, dispatch, refreshData, checkAuth, retryWakeUp, openQrModal } = ctx;

  const filteredLinks = useMemo(() => {
    const query = state.search.trim().toLowerCase();

    const filtered = state.links.filter((link) => {
      if (state.statusFilter !== 'all' && getLinkStatus(link) !== state.statusFilter) {
        return false;
      }
      if (query) {
        const matchesUrl = link.originalUrl.toLowerCase().includes(query);
        const matchesCode = link.code.toLowerCase().includes(query);
        if (!matchesUrl && !matchesCode) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (state.sortBy) {
        case 'oldest':
          return new Date(a.createdAt) - new Date(b.createdAt);
        case 'most-clicks':
          return (b.clicks || 0) - (a.clicks || 0);
        case 'alias-asc':
          return a.code.localeCompare(b.code);
        case 'newest':
        default:
          return new Date(b.createdAt) - new Date(a.createdAt);
      }
    });
  }, [state.links, state.search, state.statusFilter, state.sortBy]);

  const createShortUrl = async (payload) => {
    const created = await api.createUrl(payload);
    if (state.user) {
      await refreshData();
    }
    return created;
  };

  const editShortUrl = async (code, newUrl) => {
    await api.updateUrl(code, newUrl);
    dispatch({ type: 'CLOSE_EDIT_MODAL' });
    await refreshData();
  };

  const toggleStatus = async (code) => {
    try {
      await api.toggleUrlStatus(code);
      await refreshData();
    } catch (err) {
      dispatch({ type: 'FETCH_ERROR', payload: err.message });
    }
  };

  const removeUrl = async (code) => {
    try {
      await api.deleteUrl(code);
      await refreshData();
    } catch (err) {
      dispatch({ type: 'FETCH_ERROR', payload: err.message });
    }
  };

  const removeSelectedUrls = async () => {
    if (state.selectedCodes.length === 0) return;
    try {
      await api.bulkDeleteUrls(state.selectedCodes);
      dispatch({ type: 'CLEAR_SELECTION' });
      await refreshData();
    } catch (err) {
      dispatch({ type: 'FETCH_ERROR', payload: err.message });
    }
  };

  return {
    ...state,
    filteredLinks,
    refreshData,
    checkAuth,
    retryWakeUp,
    clearAuthError: () => dispatch({ type: 'CLEAR_AUTH_ERROR' }),
    openQrModal,
    closeQrModal: () => dispatch({ type: 'CLOSE_QR_MODAL' }),
    openEditModal: (link) => dispatch({ type: 'OPEN_EDIT_MODAL', payload: link }),
    closeEditModal: () => dispatch({ type: 'CLOSE_EDIT_MODAL' }),
    setSearch: (val) => dispatch({ type: 'SET_SEARCH', payload: val }),
    setStatusFilter: (val) => dispatch({ type: 'SET_STATUS_FILTER', payload: val }),
    setSortBy: (val) => dispatch({ type: 'SET_SORT_BY', payload: val }),
    toggleSelectCode: (code) => dispatch({ type: 'TOGGLE_SELECT_CODE', payload: code }),
    selectAllCodes: (codes) => dispatch({ type: 'SELECT_ALL_CODES', payload: codes }),
    clearSelection: () => dispatch({ type: 'CLEAR_SELECTION' }),
    createShortUrl,
    editShortUrl,
    toggleStatus,
    removeUrl,
    removeSelectedUrls
  };
}
