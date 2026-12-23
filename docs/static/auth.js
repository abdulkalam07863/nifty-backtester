/* Authentication + protected data access for the NIFTY backtester. */
(function () {
  'use strict';

  const cfg = (window.NIFTY_AUTH_CONFIG || {});
  const firebaseConfig = cfg.firebaseConfig || null;

  if (firebaseConfig && !firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
  }
  const auth = firebase.auth();

  const TOKEN_KEY = 'nifty_token_v1';

  function getToken() { return localStorage.getItem(TOKEN_KEY) || ''; }
  function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

  function toEmail(username) {
    const u = String(username || '').trim().toLowerCase();
    if (!u) return '';
    return u.indexOf('@') >= 0 ? u : (u + '@nifty.local');
  }
  function toUsername(user) {
    if (!user) return '';
    const email = user.email || '';
    return email.split('@')[0] || user.uid || '';
  }

  let authReadyResolve;
  const authReady = new Promise((resolve) => { authReadyResolve = resolve; });
  auth.onAuthStateChanged((user) => {
    if (authReadyResolve) { authReadyResolve(user); authReadyResolve = null; }
  });

  async function waitForUser() {
    const u = auth.currentUser;
    if (u) return u;
    const resolved = await authReady;
    return resolved || auth.currentUser;
  }

  async function setup(username, password) {
    const cred = await auth.createUserWithEmailAndPassword(toEmail(username), password);
    setToken(cred.user.uid);
    localStorage.setItem('nifty_setup_done', '1');
    return { id: cred.user.uid, username: toUsername(cred.user), role: 'user' };
  }

  async function login(username, password) {
    const cred = await auth.signInWithEmailAndPassword(toEmail(username), password);
    setToken(cred.user.uid);
    localStorage.setItem('nifty_setup_done', '1');
    return { id: cred.user.uid, username: toUsername(cred.user), role: 'user' };
  }

  async function logout() {
    try { await auth.signOut(); } catch (e) {}
    setToken('');
  }

  async function me() {
    const user = await waitForUser();
    if (!user) return null;
    setToken(user.uid);
    return { id: user.uid, username: toUsername(user), role: 'user' };
  }

  let metaCache = null;
  async function fetchMeta(force) {
    if (metaCache && !force) return metaCache;
    const res = await fetch('data/meta.json', { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('Meta failed (HTTP ' + res.status + ')'));
    metaCache = data;
    return data;
  }
  function clearMetaCache() { metaCache = null; }

  async function fetchTimeframe(tf) {
    const res = await fetch('data/nifty_' + encodeURIComponent(tf) + '.bin', { cache: 'no-store' });
    if (!res.ok) throw new Error('Data load failed (HTTP ' + res.status + ')');
    return await res.arrayBuffer();
  }

  // Admin helpers are not available with Firebase Auth on a static site.
  async function listUsers() { throw new Error('User management is not available.'); }
  async function createUser() { throw new Error('User management is not available.'); }
  async function resetPassword() { throw new Error('User management is not available.'); }
  async function setUserActive() { throw new Error('User management is not available.'); }
  async function deleteUser() { throw new Error('User management is not available.'); }

  window.NiftyAuth = {
    API: '',
    getToken, setToken, setup, login, logout, me, fetchMeta, clearMetaCache, fetchTimeframe,
    listUsers, createUser, resetPassword, setUserActive, deleteUser,
  };
  window.NIFTY_DATA_LOADER = fetchTimeframe;
})();
