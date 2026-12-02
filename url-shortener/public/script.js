// LinkLite - Frontend JavaScript

document.addEventListener('DOMContentLoaded', () => {

  // Global Chart instance reference
  let clicksChartInstance = null;

  // Track currently selected link codes for bulk delete
  let selectedLinkCodes = new Set();

  // ==========================================
  // 1. AUTHENTICATION (Sessions & Modals)
  // ==========================================
  const authModal = document.getElementById('auth-modal');
  const openSigninBtn = document.getElementById('open-signin-btn');
  const openSignupBtn = document.getElementById('open-signup-btn');
  const signoutBtn = document.getElementById('signout-btn');
  const authLoggedOut = document.getElementById('auth-logged-out');
  const authLoggedIn = document.getElementById('auth-logged-in');
  const usernameDisplay = document.getElementById('username-display');

  const tabSignin = document.getElementById('tab-signin');
  const tabSignup = document.getElementById('tab-signup');
  const signinForm = document.getElementById('signin-form');
  const signupForm = document.getElementById('signup-form');
  const signinError = document.getElementById('signin-error');
  const signupError = document.getElementById('signup-error');

  // Check current session on load
  async function checkAuthSession() {
    try {
      const res = await fetch('/api/auth/me');
      const data = await res.json();

      if (data.user) {
        if (authLoggedOut) authLoggedOut.style.display = 'none';
        if (authLoggedIn) authLoggedIn.style.display = 'flex';
        if (usernameDisplay) usernameDisplay.textContent = data.user.username;
        const scopeLabel = document.getElementById('analytics-scope-label');
        if (scopeLabel) scopeLabel.textContent = `${data.user.username}'s Links`;
      } else {
        if (authLoggedOut) authLoggedOut.style.display = 'flex';
        if (authLoggedIn) authLoggedIn.style.display = 'none';
        const scopeLabel = document.getElementById('analytics-scope-label');
        if (scopeLabel) scopeLabel.textContent = 'Anonymous Overview';
      }
    } catch (err) {
      console.error('Session check error:', err);
    }
  }

  // Open Auth Modal
  function openAuthModal(mode = 'signin') {
    if (!authModal) return;
    authModal.style.display = 'flex';
    if (mode === 'signup') {
      tabSignup.classList.add('active');
      tabSignin.classList.remove('active');
      signupForm.style.display = 'block';
      signinForm.style.display = 'none';
    } else {
      tabSignin.classList.add('active');
      tabSignup.classList.remove('active');
      signinForm.style.display = 'block';
      signupForm.style.display = 'none';
    }
    if (signinError) signinError.style.display = 'none';
    if (signupError) signupError.style.display = 'none';
  }

  function closeAuthModal() {
    if (authModal) authModal.style.display = 'none';
  }

  if (openSigninBtn) openSigninBtn.addEventListener('click', () => openAuthModal('signin'));
  if (openSignupBtn) openSignupBtn.addEventListener('click', () => openAuthModal('signup'));

  document.querySelectorAll('.close-auth-modal').forEach(btn => {
    btn.addEventListener('click', closeAuthModal);
  });

  if (tabSignin) {
    tabSignin.addEventListener('click', () => {
      tabSignin.classList.add('active');
      tabSignup.classList.remove('active');
      signinForm.style.display = 'block';
      signupForm.style.display = 'none';
    });
  }

  if (tabSignup) {
    tabSignup.addEventListener('click', () => {
      tabSignup.classList.add('active');
      tabSignin.classList.remove('active');
      signupForm.style.display = 'block';
      signinForm.style.display = 'none';
    });
  }

  // Sign In Handler
  if (signinForm) {
    signinForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identifier = document.getElementById('signin-identifier').value.trim();
      const password = document.getElementById('signin-password').value;

      try {
        const res = await fetch('/api/auth/signin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier, password })
        });
        const data = await res.json();

        if (!res.ok) {
          signinError.textContent = data.error || 'Failed to sign in.';
          signinError.style.display = 'block';
          return;
        }

        closeAuthModal();
        await checkAuthSession();
        if (typeof fetchAndRenderData === 'function') fetchAndRenderData();
      } catch {
        signinError.textContent = 'Network error while signing in.';
        signinError.style.display = 'block';
      }
    });
  }

  // Sign Up Handler
  if (signupForm) {
    signupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('signup-username').value.trim();
      const email = document.getElementById('signup-email').value.trim();
      const password = document.getElementById('signup-password').value;

      try {
        const res = await fetch('/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, email, password })
        });
        const data = await res.json();

        if (!res.ok) {
          signupError.textContent = data.error || 'Failed to create account.';
          signupError.style.display = 'block';
          return;
        }

        closeAuthModal();
        await checkAuthSession();
        if (typeof fetchAndRenderData === 'function') fetchAndRenderData();
      } catch {
        signupError.textContent = 'Network error while creating account.';
        signupError.style.display = 'block';
      }
    });
  }

  // Sign Out Handler
  if (signoutBtn) {
    signoutBtn.addEventListener('click', async () => {
      try {
        await fetch('/api/auth/signout', { method: 'POST' });
        await checkAuthSession();
        if (typeof fetchAndRenderData === 'function') fetchAndRenderData();
      } catch (err) {
        console.error('Sign out error:', err);
      }
    });
  }

  // ==========================================
  // 2. HOME PAGE (URL Shortener & Dashboard)
  // ==========================================
  const shortenForm = document.getElementById('shorten-form');

  if (shortenForm) {
    const urlInput = document.getElementById('url-input');
    const shortenBtn = document.getElementById('shorten-btn');
    const errorMessage = document.getElementById('error-message');
    const successMessage = document.getElementById('success-message');
    const resultBox = document.getElementById('result-box');
    const shortLinkAnchor = document.getElementById('short-link-anchor');
    const copyBtn = document.getElementById('copy-btn');
    const viewQrBtn = document.getElementById('view-qr-btn');

    // Advanced Options Elements
    const toggleAdvancedBtn = document.getElementById('toggle-advanced-btn');
    const advancedOptionsPanel = document.getElementById('advanced-options-panel');
    const toggleArrow = document.getElementById('toggle-arrow');
    const customAliasInput = document.getElementById('custom-alias-input');
    const expiryDateInput = document.getElementById('expiry-date-input');
    const maxClicksInput = document.getElementById('max-clicks-input');
    const linkPasswordInput = document.getElementById('link-password-input');
    const oneTimeCheckbox = document.getElementById('one-time-checkbox');

    // Analytics Stat Counters
    const totalLinksCount = document.getElementById('total-links-count');
    const totalClicksCount = document.getElementById('total-clicks-count');
    const activeLinksCount = document.getElementById('active-links-count');
    const inactiveLinksCount = document.getElementById('inactive-links-count');

    // Table & Search Elements
    const linksTable = document.getElementById('links-table');
    const linksTableBody = document.getElementById('links-table-body');
    const emptyState = document.getElementById('empty-state');
    const emptyStateText = document.getElementById('empty-state-text');
    const searchInput = document.getElementById('search-input');
    const clearSearchBtn = document.getElementById('clear-search-btn');
    const selectAllCheckbox = document.getElementById('select-all-checkbox');
    const bulkDeleteBtn = document.getElementById('bulk-delete-btn');
    const selectedCountSpan = document.getElementById('selected-count');

    // Edit Modal Elements
    const editModal = document.getElementById('edit-modal');
    const editForm = document.getElementById('edit-form');
    const editCodeInput = document.getElementById('edit-code');
    const editUrlInput = document.getElementById('edit-url-input');
    const editError = document.getElementById('edit-error');
    const cancelEditBtn = document.getElementById('cancel-edit-btn');
    const saveEditBtn = document.getElementById('save-edit-btn');

    // QR Modal Elements
    const qrModal = document.getElementById('qr-modal');
    const qrModalShortUrl = document.getElementById('qr-modal-shorturl');
    const qrCodeImg = document.getElementById('qr-code-img');
    const downloadQrBtn = document.getElementById('download-qr-btn');
    const closeQrBtn = document.getElementById('close-qr-btn');

    let currentGeneratedCode = '';

    // Advanced Options Panel Toggle
    toggleAdvancedBtn.addEventListener('click', () => {
      const isVisible = advancedOptionsPanel.style.display === 'block';
      advancedOptionsPanel.style.display = isVisible ? 'none' : 'block';
      toggleArrow.textContent = isVisible ? '▼' : '▲';
    });

    // Alert Helpers
    function showError(msg) {
      errorMessage.textContent = msg;
      errorMessage.style.display = 'block';
      successMessage.style.display = 'none';
    }

    function showSuccess(msg) {
      successMessage.textContent = msg;
      successMessage.style.display = 'block';
      errorMessage.style.display = 'none';
      setTimeout(() => {
        successMessage.style.display = 'none';
      }, 4000);
    }

    function clearAlerts() {
      errorMessage.style.display = 'none';
      successMessage.style.display = 'none';
    }

    // Refresh Analytics Dashboard
    async function fetchAndRenderAnalytics() {
      try {
        const res = await fetch('/api/analytics');
        if (!res.ok) return;
        const data = await res.json();

        // Update Stat Badges
        totalLinksCount.textContent = data.totalLinks;
        totalClicksCount.textContent = data.totalClicks;
        activeLinksCount.textContent = data.activeLinksCount;
        inactiveLinksCount.textContent = (data.expiredLinksCount || 0) + (data.disabledLinksCount || 0);

        // Update Referrers
        const refList = document.getElementById('referrers-list');
        if (refList) {
          if (!data.topReferrers || data.topReferrers.length === 0) {
            refList.innerHTML = '<li><span class="text-muted">No referrer data yet</span></li>';
          } else {
            refList.innerHTML = data.topReferrers.map(r => `
              <li>
                <span>${escapeHtml(r.referrer)}</span>
                <strong>${r.count}</strong>
              </li>
            `).join('');
          }
        }

        // Update Devices
        const devBox = document.getElementById('devices-breakdown');
        if (devBox && data.devices) {
          devBox.innerHTML = Object.entries(data.devices).map(([dev, count]) => `
            <span class="tag">${escapeHtml(dev)}: ${count}</span>
          `).join('');
        }

        // Update Browsers
        const brBox = document.getElementById('browsers-breakdown');
        if (brBox && data.browsers) {
          const items = Object.entries(data.browsers);
          if (items.length === 0) {
            brBox.innerHTML = '<span class="tag">No browser data</span>';
          } else {
            brBox.innerHTML = items.map(([br, count]) => `
              <span class="tag">${escapeHtml(br)}: ${count}</span>
            `).join('');
          }
        }

        // Render Chart.js
        renderClicksChart(data.clicksByDate || []);

      } catch (err) {
        console.error('Analytics render error:', err);
      }
    }

    // Render Chart.js Clicks Over Time
    function renderClicksChart(clicksData) {
      const canvas = document.getElementById('clicks-chart');
      if (!canvas || typeof Chart === 'undefined') return;

      const labels = clicksData.map(item => item.date);
      const values = clicksData.map(item => item.count);

      if (clicksChartInstance) {
        clicksChartInstance.destroy();
      }

      clicksChartInstance = new Chart(canvas, {
        type: 'line',
        data: {
          labels: labels,
          datasets: [{
            label: 'Clicks',
            data: values,
            borderColor: '#2563eb',
            backgroundColor: 'rgba(37, 99, 235, 0.1)',
            fill: true,
            tension: 0.3,
            borderWidth: 2,
            pointBackgroundColor: '#2563eb',
            pointRadius: 4
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false }
          },
          scales: {
            y: {
              beginAtZero: true,
              ticks: { stepSize: 1, precision: 0 }
            }
          }
        }
      });
    }

    // Fetch and Render Links Table
    async function fetchAndRenderLinks(searchQuery = '') {
      try {
        let url = '/api/urls';
        if (searchQuery.trim()) {
          url += `?search=${encodeURIComponent(searchQuery.trim())}`;
        }

        const res = await fetch(url);
        if (!res.ok) throw new Error('Failed to fetch links');
        const links = await res.json();

        // Clear bulk selections that are no longer in the list
        selectedLinkCodes.clear();
        updateBulkDeleteButton();
        if (selectAllCheckbox) selectAllCheckbox.checked = false;

        if (links.length === 0) {
          linksTableBody.innerHTML = '';
          linksTable.style.display = 'none';
          emptyState.style.display = 'block';
          if (searchQuery.trim()) {
            emptyStateText.textContent = `No shortened links matching "${searchQuery}".`;
          } else {
            emptyStateText.textContent = 'No shortened links found. Create your first link above!';
          }
          return;
        }

        emptyState.style.display = 'none';
        linksTable.style.display = 'table';
        linksTableBody.innerHTML = '';

        // Display newest first
        const sorted = [...links].reverse();

        sorted.forEach(link => {
          const row = document.createElement('tr');
          const fullShortUrl = `${window.location.origin}/${link.code}`;

          // Status & Badge determination
          const now = new Date();
          let statusBadge = '<span class="badge badge-active">Active</span>';
          if (!link.isActive) {
            statusBadge = '<span class="badge badge-disabled">Disabled</span>';
          } else if (link.expiryDate && new Date(link.expiryDate) < now) {
            statusBadge = '<span class="badge badge-expired">Expired</span>';
          } else if (link.maxClicks && link.clicks >= link.maxClicks) {
            statusBadge = '<span class="badge badge-limit">Limit Reached</span>';
          } else if (link.isOneTime && link.isUsed) {
            statusBadge = '<span class="badge badge-limit">1x Used</span>';
          }

          // Extra feature flags
          let featureTags = '';
          if (link.isPasswordProtected) featureTags += '<span class="badge-feature">🔐 Protected</span> ';
          if (link.isOneTime) featureTags += '<span class="badge-feature">1-Time</span>';

          // Click count display
          const clickLimitDisplay = link.maxClicks ? `${link.clicks} / ${link.maxClicks}` : link.clicks;

          // Dates display
          const createdDate = new Date(link.createdAt).toLocaleDateString();
          const expiryDisplay = link.expiryDate ? new Date(link.expiryDate).toLocaleDateString() : 'Never';

          row.innerHTML = `
            <td class="text-center">
              <input type="checkbox" class="link-select-checkbox" data-code="${escapeHtml(link.code)}">
            </td>
            <td>
              <a href="${escapeHtml(link.originalUrl)}" target="_blank" rel="noopener noreferrer" class="table-original-url" title="${escapeHtml(link.originalUrl)}">
                ${escapeHtml(link.originalUrl)}
              </a>
              ${featureTags}
            </td>
            <td>
              <a href="${fullShortUrl}" target="_blank" rel="noopener noreferrer" class="table-short-link">
                /${escapeHtml(link.code)}
              </a>
            </td>
            <td>
              <div class="date-meta">
                <div>Created: ${createdDate}</div>
                <div>Expires: ${expiryDisplay}</div>
              </div>
            </td>
            <td class="text-center">
              <span class="clicks-badge">${clickLimitDisplay}</span>
            </td>
            <td class="text-center">
              ${statusBadge}
            </td>
            <td class="text-center">
              <div class="action-buttons">
                <button type="button" class="btn-action-icon btn-toggle-status" data-code="${escapeHtml(link.code)}" title="${link.isActive ? 'Disable link' : 'Enable link'}">
                  ${link.isActive ? '⏸️' : '▶️'}
                </button>
                <button type="button" class="btn-action-icon btn-open-qr" data-code="${escapeHtml(link.code)}" title="View QR Code">
                  📱
                </button>
                <button type="button" class="btn-edit" data-code="${escapeHtml(link.code)}" data-url="${escapeHtml(link.originalUrl)}">
                  Edit
                </button>
                <button type="button" class="btn-delete" data-code="${escapeHtml(link.code)}">
                  Delete
                </button>
              </div>
            </td>
          `;

          linksTableBody.appendChild(row);
        });

      } catch (err) {
        console.error('Error fetching links:', err);
      }
    }

    // Refresh both Table and Analytics
    window.fetchAndRenderData = function() {
      const q = searchInput ? searchInput.value : '';
      fetchAndRenderLinks(q);
      fetchAndRenderAnalytics();
    };

    // Handle Form Submit: Create Short Link
    shortenForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAlerts();

      const urlValue = urlInput.value.trim();
      const customAlias = customAliasInput ? customAliasInput.value.trim() : '';
      const expiryDate = expiryDateInput && expiryDateInput.value ? new Date(expiryDateInput.value).toISOString() : null;
      const maxClicks = maxClicksInput && maxClicksInput.value ? parseInt(maxClicksInput.value, 10) : null;
      const linkPassword = linkPasswordInput ? linkPasswordInput.value : '';
      const isOneTime = oneTimeCheckbox ? oneTimeCheckbox.checked : false;

      shortenBtn.disabled = true;
      shortenBtn.textContent = 'Shortening...';

      try {
        const payload = {
          url: urlValue,
          customAlias,
          expiryDate,
          maxClicks,
          password: linkPassword,
          isOneTime
        };

        const res = await fetch('/api/urls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        const data = await res.json();

        if (!res.ok) {
          showError(data.error || 'Failed to shorten URL');
          return;
        }

        // Show result box
        currentGeneratedCode = data.code;
        const fullShortUrl = `${window.location.origin}/${data.code}`;
        shortLinkAnchor.textContent = fullShortUrl;
        shortLinkAnchor.href = fullShortUrl;
        resultBox.style.display = 'block';

        // Reset inputs
        urlInput.value = '';
        if (customAliasInput) customAliasInput.value = '';
        if (expiryDateInput) expiryDateInput.value = '';
        if (maxClicksInput) maxClicksInput.value = '';
        if (linkPasswordInput) linkPasswordInput.value = '';
        if (oneTimeCheckbox) oneTimeCheckbox.checked = false;

        showSuccess('Short URL generated successfully!');
        window.fetchAndRenderData();

      } catch {
        showError('Network error while connecting to server.');
      } finally {
        shortenBtn.disabled = false;
        shortenBtn.textContent = 'Shorten URL';
      }
    });

    // Copy Button Handler
    copyBtn.addEventListener('click', async () => {
      const shortUrl = shortLinkAnchor.href;
      if (!shortUrl) return;

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(shortUrl);
        } else {
          const temp = document.createElement('input');
          temp.value = shortUrl;
          document.body.appendChild(temp);
          temp.select();
          document.execCommand('copy');
          document.body.removeChild(temp);
        }
        copyBtn.textContent = 'Copied! ✓';
        copyBtn.style.backgroundColor = '#16a34a';
        copyBtn.style.color = '#fff';
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
          copyBtn.style.backgroundColor = '';
          copyBtn.style.color = '';
        }, 2000);
      } catch {
        alert('Could not copy link to clipboard');
      }
    });

    // View QR Code from Result Card
    viewQrBtn.addEventListener('click', () => {
      if (currentGeneratedCode) {
        openQrModal(currentGeneratedCode);
      }
    });

    // Open QR Code Modal
    async function openQrModal(code) {
      if (!qrModal) return;
      try {
        const res = await fetch(`/api/urls/${code}/qr`);
        const data = await res.json();
        if (!res.ok) {
          alert(data.error || 'Failed to load QR code');
          return;
        }
        qrModalShortUrl.textContent = data.shortUrl;
        qrCodeImg.src = data.qrDataUrl;
        downloadQrBtn.href = data.qrDataUrl;
        downloadQrBtn.download = `linklite-${code}-qr.png`;
        qrModal.style.display = 'flex';
      } catch {
        alert('Error loading QR code.');
      }
    }

    if (closeQrBtn) {
      closeQrBtn.addEventListener('click', () => {
        qrModal.style.display = 'none';
      });
    }

    // Search Input Event
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        const val = searchInput.value;
        if (clearSearchBtn) clearSearchBtn.style.display = val ? 'inline-block' : 'none';
        fetchAndRenderLinks(val);
      });
    }

    if (clearSearchBtn) {
      clearSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        clearSearchBtn.style.display = 'none';
        fetchAndRenderLinks('');
      });
    }

    // Bulk Delete Selection
    function updateBulkDeleteButton() {
      if (!bulkDeleteBtn || !selectedCountSpan) return;
      const count = selectedLinkCodes.size;
      selectedCountSpan.textContent = count;
      bulkDeleteBtn.style.display = count > 0 ? 'inline-flex' : 'none';
    }

    if (selectAllCheckbox) {
      selectAllCheckbox.addEventListener('change', () => {
        const checkboxes = linksTableBody.querySelectorAll('.link-select-checkbox');
        checkboxes.forEach(cb => {
          cb.checked = selectAllCheckbox.checked;
          const code = cb.getAttribute('data-code');
          if (selectAllCheckbox.checked) {
            selectedLinkCodes.add(code);
          } else {
            selectedLinkCodes.delete(code);
          }
        });
        updateBulkDeleteButton();
      });
    }

    // Table Actions (Event Delegation)
    linksTableBody.addEventListener('click', async (e) => {
      const target = e.target;

      // Handle Checkbox Selection
      if (target.classList.contains('link-select-checkbox')) {
        const code = target.getAttribute('data-code');
        if (target.checked) {
          selectedLinkCodes.add(code);
        } else {
          selectedLinkCodes.delete(code);
          if (selectAllCheckbox) selectAllCheckbox.checked = false;
        }
        updateBulkDeleteButton();
        return;
      }

      // Handle Toggle Active/Disabled Status
      if (target.classList.contains('btn-toggle-status')) {
        const code = target.getAttribute('data-code');
        try {
          const res = await fetch(`/api/urls/${code}/toggle-status`, { method: 'PATCH' });
          const data = await res.json();
          if (!res.ok) {
            showError(data.error || 'Failed to toggle link status');
            return;
          }
          showSuccess(data.message);
          window.fetchAndRenderData();
        } catch {
          showError('Error toggling link status');
        }
        return;
      }

      // Handle Open QR Code
      if (target.classList.contains('btn-open-qr')) {
        const code = target.getAttribute('data-code');
        openQrModal(code);
        return;
      }

      // Handle Edit Destination URL
      if (target.classList.contains('btn-edit')) {
        const code = target.getAttribute('data-code');
        const currentUrl = target.getAttribute('data-url');
        editCodeInput.value = code;
        editUrlInput.value = currentUrl;
        editError.style.display = 'none';
        editModal.style.display = 'flex';
        return;
      }

      // Handle Delete Single Link
      if (target.classList.contains('btn-delete')) {
        const code = target.getAttribute('data-code');
        if (!confirm(`Are you sure you want to delete short link "${code}"?`)) return;

        try {
          const res = await fetch(`/api/urls/${code}`, { method: 'DELETE' });
          const data = await res.json();
          if (!res.ok) {
            showError(data.error || 'Failed to delete link');
            return;
          }
          showSuccess('Link deleted successfully.');
          if (shortLinkAnchor.textContent.endsWith(`/${code}`)) {
            resultBox.style.display = 'none';
          }
          window.fetchAndRenderData();
        } catch {
          showError('Error deleting link');
        }
      }
    });

    // Handle Bulk Delete Button Click
    if (bulkDeleteBtn) {
      bulkDeleteBtn.addEventListener('click', async () => {
        const count = selectedLinkCodes.size;
        if (count === 0) return;

        if (!confirm(`Are you sure you want to permanently delete all ${count} selected link(s)?`)) return;

        try {
          const res = await fetch('/api/urls/bulk-delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ codes: Array.from(selectedLinkCodes) })
          });

          const data = await res.json();
          if (!res.ok) {
            showError(data.error || 'Bulk delete failed');
            return;
          }

          showSuccess(data.message || `Deleted ${count} links.`);
          selectedLinkCodes.clear();
          window.fetchAndRenderData();
        } catch {
          showError('Error during bulk deletion');
        }
      });
    }

    // Edit Modal Submit
    if (editForm) {
      editForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = editCodeInput.value.trim();
        const newUrl = editUrlInput.value.trim();

        saveEditBtn.disabled = true;
        saveEditBtn.textContent = 'Saving...';

        try {
          const res = await fetch(`/api/urls/${code}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: newUrl })
          });
          const data = await res.json();

          if (!res.ok) {
            editError.textContent = data.error || 'Failed to update URL';
            editError.style.display = 'block';
            return;
          }

          editModal.style.display = 'none';
          showSuccess('Destination URL updated successfully!');
          window.fetchAndRenderData();
        } catch {
          editError.textContent = 'Network error while updating link';
          editError.style.display = 'block';
        } finally {
          saveEditBtn.disabled = false;
          saveEditBtn.textContent = 'Save Changes';
        }
      });
    }

    if (cancelEditBtn) {
      cancelEditBtn.addEventListener('click', () => {
        editModal.style.display = 'none';
      });
    }

    // Refresh when user refocuses window
    window.addEventListener('focus', () => {
      window.fetchAndRenderData();
    });

    // Initialize Home Page
    checkAuthSession();
    window.fetchAndRenderData();
  }

  // ==========================================
  // 3. CONTACT US PAGE LOGIC
  // ==========================================
  const contactForm = document.getElementById('contact-form');

  if (contactForm) {
    const contactName = document.getElementById('contact-name');
    const contactEmail = document.getElementById('contact-email');
    const contactSubject = document.getElementById('contact-subject');
    const contactMessage = document.getElementById('contact-message');
    const contactError = document.getElementById('contact-error');
    const contactSuccess = document.getElementById('contact-success');
    const contactSubmitBtn = document.getElementById('contact-submit-btn');

    contactForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      contactError.style.display = 'none';
      contactSuccess.style.display = 'none';

      const name = contactName.value.trim();
      const email = contactEmail.value.trim();
      const subject = contactSubject.value.trim();
      const message = contactMessage.value.trim();

      if (!name || !email || !subject || !message) {
        contactError.textContent = 'All fields are required.';
        contactError.style.display = 'block';
        return;
      }

      contactSubmitBtn.disabled = true;
      contactSubmitBtn.textContent = 'Sending...';

      try {
        const res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, email, subject, message })
        });
        const data = await res.json();

        if (!res.ok) {
          contactError.textContent = data.error || 'Failed to send message.';
          contactError.style.display = 'block';
          return;
        }

        contactSuccess.textContent = data.message || 'Thank you! Your message was sent.';
        contactSuccess.style.display = 'block';
        contactForm.reset();
      } catch {
        contactError.textContent = 'Network error while sending message.';
        contactError.style.display = 'block';
      } finally {
        contactSubmitBtn.disabled = false;
        contactSubmitBtn.textContent = 'Send Message';
      }
    });

    checkAuthSession();
  }

  // Check auth session on about.html as well
  if (!shortenForm && !contactForm) {
    checkAuthSession();
  }

});

// HTML escaping utility for XSS protection
function escapeHtml(text) {
  if (!text) return '';
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
