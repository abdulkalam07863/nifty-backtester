(function () {
  'use strict';

  const auth = window.NiftyAuth;
  if (!auth) return;

  // Inject minimal styles
  const style = document.createElement('style');
  style.textContent = `
    .auth-overlay { position: fixed; inset: 0; background: rgba(5,10,15,0.92); display: flex; align-items: center; justify-content: center; z-index: 1000; }
    .auth-card { background: #0e171f; border: 1px solid #1c2c3a; border-radius: 12px; padding: 24px; width: 360px; max-width: 92vw; }
    .auth-card h2 { margin: 0 0 6px; font-size: 18px; }
    .auth-card label { display: block; margin: 10px 0; font-size: 12px; color: #8095a8; }
    .auth-card input { width: 100%; padding: 9px 10px; background: #0a1219; border: 1px solid #1c2c3a; border-radius: 8px; color: #dce8f2; font-size: 14px; }
    .auth-card .row { display: flex; gap: 8px; margin-top: 14px; }
    .auth-card .btn { flex: 1; }
    .auth-error { color: #ef5350; font-size: 12px; margin-top: 8px; min-height: 16px; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(5,10,15,0.85); display: none; align-items: center; justify-content: center; z-index: 1100; }
    .modal-backdrop.open { display: flex; }
    .modal { background: #0e171f; border: 1px solid #1c2c3a; border-radius: 12px; padding: 20px; width: 720px; max-width: 94vw; max-height: 86vh; overflow: auto; }
    .modal h3 { margin: 0 0 10px; }
    .user-table { width: 100%; border-collapse: collapse; font-size: 12px; }
    .user-table th, .user-table td { padding: 6px 8px; border-bottom: 1px solid #16232e; text-align: left; }
    .small-btn { padding: 4px 8px; font-size: 11px; }
  `;
  document.head.appendChild(style);

  let overlay = null;
  let adminModal = null;

  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach((k) => {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach((c) => e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  }

  function showOverlay(mode) {
    if (overlay) overlay.remove();
    overlay = el('div', { class: 'auth-overlay' });
    const card = el('div', { class: 'auth-card' });
    const title = el('h2', { id: 'authTitle', text: mode === 'setup' ? 'Create admin account' : 'Sign in' });
    const hint = el('p', { class: 'muted small', text: mode === 'setup' ? 'This is the one-time admin setup. Choose your admin user ID and password.' : 'Enter your user ID and password.' });
    const userLabel = el('label', { text: 'User ID' });
    const userIn = el('input', { id: 'authUser', type: 'text', autocomplete: 'username' });
    userLabel.appendChild(userIn);
    const passLabel = el('label', { text: 'Password' });
    const passIn = el('input', { id: 'authPass', type: 'password', autocomplete: mode === 'setup' ? 'new-password' : 'current-password' });
    passLabel.appendChild(passIn);
    const err = el('div', { class: 'auth-error', id: 'authError' });
    const row = el('div', { class: 'row' });
    const btn = el('button', { class: 'btn primary', type: 'button', text: mode === 'setup' ? 'Create admin' : 'Sign in' });
    row.appendChild(btn);
    card.appendChild(title);
    card.appendChild(hint);
    card.appendChild(userLabel);
    card.appendChild(passLabel);
    card.appendChild(err);
    card.appendChild(row);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    btn.addEventListener('click', async () => {
      err.textContent = '';
      btn.disabled = true;
      btn.textContent = mode === 'setup' ? 'Creating…' : 'Signing in…';
      try {
        const u = userIn.value.trim().toLowerCase();
        const p = passIn.value;
        const user = mode === 'setup' ? await auth.setup(u, p) : await auth.login(u, p);
        overlay.remove();
        overlay = null;
        onAuthenticated(user);
      } catch (e) {
        const msg = e.message || String(e);
        err.textContent = msg;
        if (msg.toLowerCase().indexOf('already') >= 0) {
          localStorage.setItem('nifty_setup_done', '1');
          setTimeout(() => showOverlay('login'), 1200);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = mode === 'setup' ? 'Create admin' : 'Sign in';
      }
    });
    passIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') btn.click(); });
    userIn.focus();
  }

  function onAuthenticated(user) {
    const userChip = document.getElementById('userChip');
    if (userChip) { userChip.style.display = ''; userChip.textContent = user.username + ' (' + user.role + ')'; }
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
      logoutBtn.style.display = '';
      logoutBtn.onclick = async () => {
        await auth.logout();
        location.reload();
      };
    }
    const adminBtn = document.getElementById('adminBtn');
    if (adminBtn && user.role === 'admin') {
      adminBtn.style.display = '';
      adminBtn.onclick = openAdmin;
    }
    // Tell app.js to continue
    window.dispatchEvent(new CustomEvent('nifty:authed', { detail: user }));
  }

  async function initAuth() {
    const user = await auth.me();
    if (user) {
      onAuthenticated(user);
      return;
    }
    const hasAccount = localStorage.getItem('nifty_setup_done') === '1';
    showOverlay(hasAccount ? 'login' : 'setup');
  }

  // Admin modal
  function openAdmin() {
    if (adminModal) adminModal.remove();
    adminModal = el('div', { class: 'modal-backdrop open' });
    const modal = el('div', { class: 'modal' });
    modal.appendChild(el('h3', { text: 'User management' }));
    const closeBtn = el('button', { class: 'btn ghost small-btn', type: 'button', text: 'Close' });
    closeBtn.style.float = 'right';
    closeBtn.onclick = () => { adminModal.classList.remove('open'); };
    modal.appendChild(closeBtn);

    const form = el('div', { style: 'margin: 12px 0; padding: 10px; border: 1px solid #16232e; border-radius: 8px;' });
    form.appendChild(el('div', { text: 'Create user', style: 'font-weight:700; margin-bottom:6px;' }));
    const nu = el('input', { placeholder: 'New user ID', style: 'width:48%; margin-right:4%;' });
    const np = el('input', { placeholder: 'Password (min 8)', type: 'password', style: 'width:48%;' });
    const createBtn = el('button', { class: 'btn primary small-btn', type: 'button', text: 'Create' });
    const createErr = el('div', { class: 'auth-error' });
    form.appendChild(nu);
    form.appendChild(np);
    form.appendChild(el('div', { style: 'margin-top:8px;' }, [createBtn]));
    form.appendChild(createErr);
    modal.appendChild(form);

    const tableWrap = el('div');
    modal.appendChild(tableWrap);
    adminModal.appendChild(modal);
    document.body.appendChild(adminModal);

    async function refresh() {
      tableWrap.innerHTML = 'Loading…';
      try {
        const users = await auth.listUsers();
        const table = el('table', { class: 'user-table' });
        const thead = el('thead');
        const hr = el('tr');
        ['User ID', 'Role', 'Status', 'Actions'].forEach((h) => hr.appendChild(el('th', { text: h })));
        thead.appendChild(hr);
        table.appendChild(thead);
        const tbody = el('tbody');
        users.forEach((u) => {
          const tr = el('tr');
          tr.appendChild(el('td', { text: u.username }));
          tr.appendChild(el('td', { text: u.role }));
          tr.appendChild(el('td', { text: u.active ? 'Active' : 'Disabled' }));
          const actions = el('td');
          const resetBtn = el('button', { class: 'btn ghost small-btn', type: 'button', text: 'Reset password' });
          resetBtn.onclick = async () => {
            const pw = prompt('New password for ' + u.username + ' (min 8):');
            if (!pw) return;
            try { await auth.resetPassword(u.id, pw); alert('Password reset.'); refresh(); }
            catch (e) { alert(e.message || e); }
          };
          actions.appendChild(resetBtn);
          actions.appendChild(document.createTextNode(' '));
          if (u.role !== 'admin') {
            const toggleBtn = el('button', { class: 'btn ghost small-btn', type: 'button', text: u.active ? 'Disable' : 'Enable' });
            toggleBtn.onclick = async () => {
              try { await auth.setUserActive(u.id, !u.active); refresh(); }
              catch (e) { alert(e.message || e); }
            };
            actions.appendChild(toggleBtn);
            actions.appendChild(document.createTextNode(' '));
            const delBtn = el('button', { class: 'btn ghost small-btn', type: 'button', text: 'Delete' });
            delBtn.onclick = async () => {
              if (!confirm('Delete user ' + u.username + '?')) return;
              try { await auth.deleteUser(u.id); refresh(); }
              catch (e) { alert(e.message || e); }
            };
            actions.appendChild(delBtn);
          }
          tr.appendChild(actions);
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        tableWrap.innerHTML = '';
        tableWrap.appendChild(table);
      } catch (e) {
        tableWrap.textContent = e.message || String(e);
      }
    }

    createBtn.onclick = async () => {
      createErr.textContent = '';
      createBtn.disabled = true;
      try {
        await auth.createUser(nu.value.trim().toLowerCase(), np.value);
        nu.value = '';
        np.value = '';
        refresh();
      } catch (e) {
        createErr.textContent = e.message || String(e);
      } finally {
        createBtn.disabled = false;
      }
    };

    refresh();
  }

  // Start auth flow after DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAuth);
  } else {
    initAuth();
  }
})();
