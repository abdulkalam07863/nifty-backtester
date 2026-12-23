/* Authentication + protected data access for the NIFTY backtester. */
(function () {
  'use strict';

  const cfg = (window.NIFTY_AUTH_CONFIG || {});
  const API = (cfg.convexSiteUrl || '').replace(/\/+$/, '');
  const TOKEN_KEY = 'nifty_token_v1';

  function getToken() { return localStorage.getItem(TOKEN_KEY) || ''; }
  function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

  async function apiFetch(path, options) {
    options = options || {};
    const headers = Object.assign({}, options.headers || {});
    const token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (options.body && !headers['Content-Type'] && !(options.body instanceof ArrayBuffer) && !(options.body instanceof Uint8Array) && !(options.body instanceof Blob)) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(API + path, Object.assign({}, options, { headers }));
    return res;
  }

  async function setup(username, password) {
    const res = await apiFetch('/api/setup', { method: 'POST', body: JSON.stringify({ username, password }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Setup failed (HTTP ' + res.status + ')'));
    setToken(data.token);
    return data.user;
  }

  async function login(username, password) {
    const res = await apiFetch('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Login failed (HTTP ' + res.status + ')'));
    setToken(data.token);
    return data.user;
  }

  async function logout() {
    try { await apiFetch('/api/logout', { method: 'POST' }); } catch (e) {}
    setToken('');
  }

  async function me() {
    const res = await apiFetch('/api/me', { method: 'GET' });
    if (!res.ok) return null;
    return await res.json();
  }

  let metaCache = null;
  async function fetchMeta(force) {
    if (metaCache && !force) return metaCache;
    const res = await apiFetch('/api/meta', { method: 'GET', cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Meta failed (HTTP ' + res.status + ')'));
    metaCache = data;
    return data;
  }
  function clearMetaCache() { metaCache = null; }

  async function fetchTimeframe(tf) {
    const meta = await fetchMeta();
    const info = meta && meta.storage && meta.storage[tf];
    if (!info || !info.chunks) throw new Error('No data available for ' + tf);
    const parts = [];
    let total = 0;
    const ver = encodeURIComponent(String(meta.built_at || meta.data_end || ''));
    for (let i = 0; i < info.chunks; i++) {
      const res = await apiFetch('/api/data/' + encodeURIComponent(tf) + '?chunk=' + i + (ver ? '&v=' + ver : ''), { method: 'GET', cache: 'no-store' });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || ('Data load failed (HTTP ' + res.status + ')'));
      }
      const buf = await res.arrayBuffer();
      parts.push(buf);
      total += buf.byteLength;
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) { out.set(new Uint8Array(p), off); off += p.byteLength; }
    return out.buffer;
  }

  // Admin helpers
  async function listUsers() {
    const res = await apiFetch('/api/admin/users', { method: 'GET' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('List users failed (HTTP ' + res.status + ')'));
    return data.users || [];
  }
  async function createUser(username, password) {
    const res = await apiFetch('/api/admin/users', { method: 'POST', body: JSON.stringify({ username, password }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Create user failed (HTTP ' + res.status + ')'));
    return data.user;
  }
  async function resetPassword(id, password) {
    const res = await apiFetch('/api/admin/users/' + encodeURIComponent(id) + '/password', { method: 'POST', body: JSON.stringify({ password }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Reset failed (HTTP ' + res.status + ')'));
    return data;
  }
  async function setUserActive(id, active) {
    const res = await apiFetch('/api/admin/users/' + encodeURIComponent(id) + '/active', { method: 'PUT', body: JSON.stringify({ active }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Update failed (HTTP ' + res.status + ')'));
    return data;
  }
  async function deleteUser(id) {
    const res = await apiFetch('/api/admin/users/' + encodeURIComponent(id), { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Delete failed (HTTP ' + res.status + ')'));
    return data;
  }

  window.NiftyAuth = {
    API, getToken, setToken, setup, login, logout, me, fetchMeta, clearMetaCache, fetchTimeframe,
    listUsers, createUser, resetPassword, setUserActive, deleteUser,
  };
  window.NIFTY_DATA_LOADER = fetchTimeframe;
})();
