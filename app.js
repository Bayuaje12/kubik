/* ==========================================================================
   KUBIK - client-side workspace for RDP & VPS via GitHub Actions
   No backend. All requests go straight from the browser to api.github.com.
   ========================================================================== */
(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     Constants & catalogs
     ------------------------------------------------------------------------ */

  const WORKFLOWS_VERSION = '1.0.0';
  const DEFAULT_REPO = 'kubik-runtime';
  const QUOTA_LIMIT = 2000;
  const PROFILE_MAX = 12;
  const API_BASE = 'https://api.github.com';

  const STORAGE = {
    auth: 'kubik_auth',
    repo: 'kubik_repo',
    profiles: 'kubik_profiles',
    deploys: 'kubik_deploys'
  };

  const WF_SOURCES = [
    { src: 'workflows/rdp-windows.yml', dest: '.github/workflows/rdp-windows.yml' },
    { src: 'workflows/rdp-ubuntu.yml', dest: '.github/workflows/rdp-ubuntu.yml' },
    { src: 'workflows/vps-ssh.yml', dest: '.github/workflows/vps-ssh.yml' },
    { src: 'workflows/README.md', dest: 'README.md' }
  ];

  const WORKFLOWS = {
    'rdp-windows.yml': { kind: 'rdp', label: 'RDP Windows' },
    'rdp-ubuntu.yml': { kind: 'rdp', label: 'Desktop Ubuntu' },
    'vps-ssh.yml': { kind: 'vps', label: 'VPS SSH' }
  };

  const OS_CATALOG = {
    win2022: { label: 'Windows Server 2022', kind: 'windows', workflow: 'rdp-windows.yml', est: '2 sampai 6 menit', weight: 2 },
    win2025: { label: 'Windows Server 2025', kind: 'windows', workflow: 'rdp-windows.yml', est: '2 sampai 6 menit', weight: 2 },
    ubuntu2204: { label: 'Ubuntu 22.04 Desktop', kind: 'linux', workflow: 'rdp-ubuntu.yml', est: '4 sampai 9 menit', weight: 1 },
    ubuntu2404: { label: 'Ubuntu 24.04 Desktop', kind: 'linux', workflow: 'rdp-ubuntu.yml', est: '4 sampai 9 menit', weight: 1 }
  };

  const PRESET_LABELS = { standard: 'Standard', coding: 'Coding', grafis: 'Grafis', office: 'Office' };
  const RESERVED_USER_WIN = new Set(['administrator', 'admin', 'runneradmin', 'runner']);
  const RESERVED_USER_LINUX = new Set(['runner', 'runneradmin', 'root', 'ubuntu']);
  const ROUTES = ['beranda', 'rdp', 'vps', 'riwayat', 'kuota', 'profil', 'panduan', 'setelan'];

  /* ------------------------------------------------------------------------
     State
     ------------------------------------------------------------------------ */

  const state = {
    auth: null,
    repo: DEFAULT_REPO,
    repoState: null,
    repoChecking: false,
    setupBusy: false,
    setupNote: '',
    setupError: null,
    runs: [],
    runsFetchedAt: 0,
    runsBusy: false,
    runsError: null,
    tickets: new Map(),
    ticketMiss: new Map(),
    quotaRuns: [],
    quotaFetchedAt: 0,
    quotaError: null,
    profiles: [],
    deploys: [],
    watchers: new Map(),
    runningDeploys: new Set(),
    modalWatcher: null,
    startingDeploy: false,
    wfCache: null,
    route: 'beranda',
    lastFocus: null,
    rateLimit: null,
    quotaReq: 0
  };

  /* ------------------------------------------------------------------------
     Tiny DOM & storage helpers
     ------------------------------------------------------------------------ */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function appendChildren(node, children) {
    for (const c of children) {
      if (c === null || c === undefined || c === false || c === '') continue;
      if (Array.isArray(c)) appendChildren(node, c);
      else if (c instanceof Node) node.appendChild(c);
      else node.appendChild(document.createTextNode(String(c)));
    }
  }

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k === 'style') Object.assign(node.style, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'open') node[k] = Boolean(v);
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    appendChildren(node, children);
    return node;
  }

  function clear(node) {
    if (node) node.replaceChildren();
    return node;
  }

  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    },
    set(key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
    },
    del(key) {
      try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
    }
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const uid = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function b64EncodeUTF8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function b64DecodeUTF8(b64) {
    const bin = atob(String(b64).replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function encodePath(path) {
    return String(path).split('/').map(encodeURIComponent).join('/');
  }

  function parseProject(title) {
    const parts = String(title || '').split('|').map((s) => s.trim());
    return parts.length >= 2 && parts[1] ? parts[1] : (parts[0] || 'sesi');
  }

  function repoFull() {
    return state.auth ? `${state.auth.login}/${state.repo}` : '';
  }

  function workflowKeyFromPath(path) {
    return String(path || '').split('/').pop() || '';
  }

  function osLabelOf(value) {
    return OS_CATALOG[value] ? OS_CATALOG[value].label : (value || '-');
  }

  function durationLabel(min) {
    const n = Number(min);
    if (n === 60) return '1 jam';
    if (180 === n) return '3 jam';
    if (n === 330) return '5,5 jam';
    return `${n} menit`;
  }

  /* ------------------------------------------------------------------------
     Time, clipboard & toast
     ------------------------------------------------------------------------ */

  function relTime(iso) {
    const t = Date.parse(iso || '');
    if (!t) return '-';
    const diff = Date.now() - t;
    if (diff < 45000) return 'baru saja';
    const min = Math.floor(diff / 60000);
    if (min < 60) return `${min} menit lalu`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} jam lalu`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day} hari lalu`;
    return fmtDate(iso);
  }

  function fmtDate(iso) {
    const t = Date.parse(iso || '');
    if (!t) return '-';
    try {
      return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(t));
    } catch (e) {
      return new Date(t).toLocaleString();
    }
  }

  function fmtClock(iso) {
    const t = Date.parse(iso || '');
    if (!t) return '-';
    try {
      return new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(new Date(t));
    } catch (e) {
      return new Date(t).toLocaleTimeString();
    }
  }

  function formatSpan(seconds) {
    const s = Math.max(0, Math.round(seconds));
    const hh = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    if (hh > 0) return `${hh} jam ${mm} menit`;
    return `${mm} menit`;
  }

  function toast(message, kind = 'ok') {
    const box = $('#toasts');
    if (!box) return;
    const t = h('div', { class: 'toast' + (kind === 'error' ? ' toast-error' : ''), role: kind === 'error' ? 'alert' : 'status' }, message);
    box.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .2s ease, transform .2s ease';
      t.style.opacity = '0';
      t.style.transform = 'translateY(6px)';
      setTimeout(() => t.remove(), 230);
    }, kind === 'error' ? 6000 : 4200);
  }

  async function copyText(text, okMessage) {
    let done = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        done = true;
      }
    } catch (e) { done = false; }
    if (!done) {
      try {
        const ta = h('textarea', { style: { position: 'fixed', left: '-9999px', top: '0' }, readonly: '' });
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
        done = document.execCommand('copy');
        ta.remove();
      } catch (e) { done = false; }
    }
    if (done) toast(okMessage || 'Disalin ke papan klip.');
    else toast('Browser menolak menyalin otomatis. Salin manual dari teks di layar.', 'error');
  }

  /* ------------------------------------------------------------------------
     API layer
     ------------------------------------------------------------------------ */

  class ApiError extends Error {
    constructor(status, message, detail) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.detail = detail || '';
    }
  }

  function captureRate(headers) {
    const remaining = headers.get('x-ratelimit-remaining');
    const limit = headers.get('x-ratelimit-limit');
    const reset = headers.get('x-ratelimit-reset');
    if (remaining !== null && limit !== null) {
      state.rateLimit = { remaining: Number(remaining), limit: Number(limit), reset: Number(reset) * 1000 || 0 };
    }
  }

  async function api(path, opts = {}) {
    const token = opts.token !== undefined ? opts.token : (state.auth ? state.auth.token : null);
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (token) headers.Authorization = `Bearer ${token}`;
    let body;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch(API_BASE + path, { method: opts.method || 'GET', headers, body, cache: 'no-store' });
    } catch (e) {
      throw new ApiError(0, 'Tidak bisa terhubung ke GitHub. Periksa koneksi internet lalu coba lagi.');
    }
    captureRate(res.headers);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      let msg = (data && data.message) || `Permintaan ditolak GitHub (HTTP ${res.status}).`;
      if (data && Array.isArray(data.errors)) {
        const parts = data.errors.map((x) => (x && x.message) || (x && x.field ? `${x.field}: ${x.code || 'tidak valid'}` : '')).filter(Boolean);
        if (parts.length) msg += ' — ' + parts.join('; ');
      }
      if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
        const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
        const when = reset ? fmtClock(new Date(reset).toISOString()) : 'nanti';
        msg = `Batas permintaan GitHub API untuk token ini habis. Coba lagi pukul ${when}.`;
      }
      if (res.status === 401 && state.auth && state.auth.token === token) {
        sessionExpired();
      }
      throw new ApiError(res.status, msg, text.slice(0, 300));
    }
    return data;
  }

  /* ------------------------------------------------------------------------
     Modal plumbing
     ------------------------------------------------------------------------ */

  function visibleModals() {
    return $$('.modal-backdrop').filter((m) => !m.classList.contains('hidden'));
  }

  function syncBodyScroll() {
    document.body.classList.toggle('no-scroll', visibleModals().length > 0);
  }

  function showBackdrop(backdrop, focusTarget) {
    state.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    backdrop.classList.remove('hidden');
    syncBodyScroll();
    const target = focusTarget || backdrop.querySelector('.modal');
    if (target) {
      setTimeout(() => {
        try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
      }, 30);
    }
  }

  function hideBackdrop(backdrop) {
    backdrop.classList.add('hidden');
    syncBodyScroll();
    const last = state.lastFocus;
    state.lastFocus = null;
    if (last && document.contains(last) && typeof last.focus === 'function') {
      try { last.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }

  function onGlobalKeydown(e) {
    const open = visibleModals();
    if (!open.length) return;
    const top = open[open.length - 1];
    if (e.key === 'Escape') {
      e.preventDefault();
      if (top.id === 'deploy-modal') closeDeployModal();
      else closeConnectModal();
      return;
    }
    if (e.key === 'Tab') {
      const focusables = $$('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', top)
        .filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  /* ------------------------------------------------------------------------
     Password generator (4 character classes, avoids confusing glyphs)
     ------------------------------------------------------------------------ */

  const PW_SETS = {
    lower: 'abcdefghjkmnpqrstuvwxyz',
    upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
    digit: '23456789',
    symbol: '!@#%^*-_=+?'
  };

  function randInt(n) {
    const a = new Uint32Array(1);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
    else a[0] = Math.floor(Math.random() * 0xffffffff);
    return a[0] % n;
  }

  function pickChars(set, count) {
    let out = '';
    for (let i = 0; i < count; i++) out += set[randInt(set.length)];
    return out;
  }

  function generatePassword(username) {
    const user = String(username || '').toLowerCase();
    for (let attempt = 0; attempt < 30; attempt++) {
      const chars = (pickChars(PW_SETS.lower, 5) + pickChars(PW_SETS.upper, 5) + pickChars(PW_SETS.digit, 4) + pickChars(PW_SETS.symbol, 4)).split('');
      for (let i = chars.length - 1; i > 0; i--) {
        const j = randInt(i + 1);
        const tmp = chars[i];
        chars[i] = chars[j];
        chars[j] = tmp;
      }
      const pw = chars.join('');
      if (user && pw.toLowerCase().includes(user)) continue;
      return pw;
    }
    return 'Kubik-' + Math.random().toString(36).slice(2, 10) + '-9!';
  }

  function passwordClasses(pw) {
    let score = 0;
    if (/[a-z]/.test(pw)) score++;
    if (/[A-Z]/.test(pw)) score++;
    if (/[0-9]/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;
    return score;
  }

  /* ------------------------------------------------------------------------
     Auth: connect modal & token validation
     ------------------------------------------------------------------------ */

  async function validateToken(token) {
    let res;
    try {
      res = await fetch(API_BASE + '/user', {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' },
        cache: 'no-store'
      });
    } catch (e) {
      throw new Error('Tidak bisa terhubung ke GitHub. Periksa koneksi internet lalu coba lagi.');
    }
    captureRate(res.headers);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401) throw new Error('Token ditolak GitHub (401). Pastikan token belum kedaluwarsa dan belum dicabut.');
    if (res.status === 403) throw new Error('GitHub menolak permintaan (403). ' + ((data && data.message) || 'Coba lagi beberapa saat.'));
    if (!res.ok) throw new Error('Verifikasi token gagal (HTTP ' + res.status + '). ' + ((data && data.message) || ''));

    const scopeHeader = res.headers.get('x-oauth-scopes');
    const fineGrained = scopeHeader === null;
    const scopes = fineGrained ? [] : scopeHeader.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

    if (!fineGrained) {
      const missing = [];
      if (!scopes.includes('repo')) missing.push('repo');
      if (!scopes.includes('workflow')) missing.push('workflow');
      if (missing.length) {
        throw new Error('Token classic kamu belum punya scope ' + missing.join(' dan ') + '. Buat ulang token dengan mencentang repo dan workflow, lalu tempel lagi di sini.');
      }
    }

    return {
      token,
      login: data.login,
      name: data.name || data.login,
      avatarUrl: data.avatar_url || '',
      scopes,
      fineGrained,
      connectedAt: new Date().toISOString()
    };
  }

  function showConnectError(message) {
    const box = $('#connect-error');
    if (!box) return;
    box.textContent = message;
    box.classList.remove('hidden');
  }

  function clearConnectError() {
    const box = $('#connect-error');
    if (!box) return;
    box.textContent = '';
    box.classList.add('hidden');
  }

  function openConnectModal() {
    clearConnectError();
    const input = $('#token-input');
    const toggle = $('#token-toggle');
    if (input) { input.value = ''; input.type = 'password'; input.removeAttribute('aria-invalid'); }
    if (toggle) { toggle.textContent = 'Tampilkan'; toggle.setAttribute('aria-pressed', 'false'); }
    showBackdrop($('#connect-modal'), input || $('#connect-dialog'));
  }

  function closeConnectModal() {
    const m = $('#connect-modal');
    if (m && !m.classList.contains('hidden')) hideBackdrop(m);
  }

  async function handleConnectSubmit(e) {
    if (e) e.preventDefault();
    const input = $('#token-input');
    const btn = $('#connect-submit');
    if (!input || !btn) return;
    const token = (input.value || '').trim();
    clearConnectError();
    if (!token) {
      input.setAttribute('aria-invalid', 'true');
      showConnectError('Tempel token GitHub kamu dulu.');
      input.focus();
      return;
    }
    if (!/^(ghp_|github_pat_)/.test(token)) {
      input.setAttribute('aria-invalid', 'true');
      showConnectError('Format token tidak dikenali. Classic token diawali ghp_, fine-grained token diawali github_pat_. Salin ulang dari GitHub Settings lalu tempel lagi.');
      input.focus();
      return;
    }
    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = 'Memverifikasi token…';
    try {
      const auth = await validateToken(token);
      state.auth = auth;
      store.set(STORAGE.auth, auth);
      closeConnectModal();
      input.value = '';
      enterApp();
      toast(`Terhubung sebagai @${auth.login}.` + (auth.fineGrained ? ' Token fine-grained: pastikan izin repo runtime sudah lengkap.' : ''));
    } catch (err) {
      input.setAttribute('aria-invalid', 'true');
      showConnectError(err && err.message ? err.message : 'Gagal memverifikasi token.');
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  function sessionExpired() {
    if (!state.auth) return;
    state.auth = null;
    store.del(STORAGE.auth);
    for (const d of state.runningDeploys) { d.stopped = true; if (d.state === 'running') { d.state = 'failed'; d.error = { title: 'Koneksi GitHub berakhir', message: 'Token tidak valid lagi saat deploy berjalan.' }; } }
    state.runningDeploys.clear();
    state.watchers.clear();
    state.modalWatcher = null;
    state.runs = [];
    state.runsFetchedAt = 0;
    state.runsError = null;
    state.tickets.clear();
    state.ticketMiss.clear();
    state.quotaRuns = [];
    state.quotaFetchedAt = 0;
    state.quotaError = null;
    state.repoState = null;
    state.rateLimit = null;
    const dm = $('#deploy-modal');
    if (dm && !dm.classList.contains('hidden')) hideBackdrop(dm);
    const cm = $('#connect-modal');
    if (cm && !cm.classList.contains('hidden')) hideBackdrop(cm);
    exitApp();
    toast('Koneksi GitHub berakhir: token tidak valid atau sudah dicabut. Hubungkan ulang untuk melanjutkan.', 'error');
  }

  /* ------------------------------------------------------------------------
     Header chips & repo runtime files
     ------------------------------------------------------------------------ */

  function updateRepoChips() {
    const chip = $('#repo-chip');
    const userChip = $('#user-chip');
    const login = $('#user-login');
    const avatar = $('#user-avatar');
    if (state.auth) {
      if (chip) {
        chip.classList.remove('hidden');
        chip.textContent = repoFull();
        chip.href = '#/setelan';
        chip.title = 'Repo runtime: ' + repoFull();
      }
      if (userChip) userChip.classList.remove('hidden');
      if (login) login.textContent = '@' + state.auth.login;
      if (avatar && state.auth.avatarUrl) {
        avatar.src = state.auth.avatarUrl;
        avatar.alt = 'Avatar ' + state.auth.login;
      }
    } else {
      if (chip) chip.classList.add('hidden');
      if (userChip) userChip.classList.add('hidden');
    }
  }

  async function loadWorkflowSources() {
    if (state.wfCache) return state.wfCache;
    const out = {};
    try {
      await Promise.all(WF_SOURCES.map(async (f) => {
        const res = await fetch(f.src, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${f.src}`);
        out[f.src] = await res.text();
      }));
    } catch (e) {
      throw new Error('Gagal memuat berkas workflow dari situs (' + e.message + '). Pastikan KUBIK dibuka lewat http/https, bukan dibuka langsung sebagai file.');
    }
    state.wfCache = out;
    return out;
  }

  async function getRemoteFile(full, path) {
    try {
      const data = await api(`/repos/${full}/contents/${encodePath(path)}`);
      if (!data || Array.isArray(data) || typeof data.content !== 'string') return null;
      return { sha: data.sha, content: b64DecodeUTF8(data.content) };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async function ensureFile(full, path, content, opts = {}) {
    const norm = (s) => String(s).replace(/\r\n/g, '\n').trimEnd();
    for (let attempt = 0; attempt < 2; attempt++) {
      const existing = await getRemoteFile(full, path);
      if (existing && !opts.force && norm(existing.content) === norm(content)) return 'unchanged';
      const body = {
        message: `kubik: ${existing ? 'perbarui' : 'tambah'} ${path.split('/').pop()}`,
        content: b64EncodeUTF8(content)
      };
      if (existing) body.sha = existing.sha;
      try {
        await api(`/repos/${full}/contents/${encodePath(path)}`, { method: 'PUT', body });
        return existing ? 'updated' : 'created';
      } catch (e) {
        if (e.status === 409 && attempt === 0) { await sleep(500); continue; }
        if (e.status === 403 && /workflow/i.test(e.message)) {
          throw new ApiError(403, 'Token ditolak saat menulis berkas workflow. Classic token butuh scope repo dan workflow; fine-grained token butuh izin Workflows (baca tulis) dan Contents (baca tulis). Ganti token lewat Setelan.');
        }
        if (e.status === 404 && /empty/i.test(e.message)) {
          throw new ApiError(404, `Repo ${full} masih kosong. Buat file README dulu di GitHub, atau hapus repo lalu biarkan KUBIK membuatnya ulang.`);
        }
        throw e;
      }
    }
    throw new ApiError(409, 'Berkas di repo berubah bersamaan. Coba lagi.');
  }

  async function latestRunNumber(full, workflowFile) {
    const data = await api(`/repos/${full}/actions/workflows/${workflowFile}/runs?event=workflow_dispatch&per_page=1`);
    const runs = (data && data.workflow_runs) || [];
    return runs.length ? Number(runs[0].run_number) || 0 : 0;
  }

  async function ensureRuntime(opts = {}) {
    if (!state.auth) throw new Error('Belum terhubung ke GitHub.');
    const a = state.auth;
    const repoName = state.repo;
    const full = `${a.login}/${repoName}`;
    const onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};

    onStatus('Memeriksa repo runtime…');
    let repoInfo = null;
    try {
      repoInfo = await api(`/repos/${full}`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }

    let createdRepo = false;
    if (!repoInfo) {
      onStatus(`Membuat repo private ${full}…`);
      try {
        repoInfo = await api('/user/repos', {
          method: 'POST',
          body: { name: repoName, private: true, auto_init: true, description: 'Runtime KUBIK: workflow RDP dan VPS dari GitHub Actions' }
        });
        createdRepo = true;
      } catch (e) {
        if (e.status === 403 || e.status === 404) {
          throw new ApiError(e.status, `Token tidak diizinkan membuat repo. Buat repo private bernama ${repoName} secara manual di GitHub, lalu kembali ke sini dan tekan Sinkronkan workflow. (${e.message})`);
        }
        if (e.status === 422) {
          throw new ApiError(422, `Nama repo ${repoName} tidak bisa dipakai: ${e.message}. Ganti nama repo di Setelan.`);
        }
        throw e;
      }
      await sleep(900);
    }

    const sources = await loadWorkflowSources();
    const result = { created: [], updated: [], unchanged: [], private: !!repoInfo.private, full, branch: repoInfo.default_branch || 'main', repoCreated: createdRepo };
    for (const f of WF_SOURCES) {
      onStatus(`Menulis ${f.dest}…`);
      const action = await ensureFile(full, f.dest, sources[f.src], { force: !!opts.force });
      result[action].push(f.dest);
    }
    return result;
  }

  async function checkRepoState() {
    const full = repoFull();
    const result = { key: full, checkedAt: Date.now(), exists: false, isPrivate: null, htmlUrl: '', workflowsPresent: 0, workflowsMatch: false };
    const info = await api(`/repos/${full}`);
    result.exists = true;
    result.isPrivate = !!info.private;
    result.htmlUrl = info.html_url || `https://github.com/${full}`;
    result.defaultBranch = info.default_branch || 'main';
    const sources = await loadWorkflowSources().catch(() => null);
    let present = 0;
    let match = !!sources;
    for (const f of WF_SOURCES.filter((x) => x.dest.endsWith('.yml'))) {
      const remote = await getRemoteFile(full, f.dest);
      if (remote) present++;
      else { match = false; continue; }
      if (sources && remote.content.replace(/\r\n/g, '\n').trimEnd() !== String(sources[f.src]).replace(/\r\n/g, '\n').trimEnd()) match = false;
    }
    result.workflowsPresent = present;
    result.workflowsMatch = match && present === 3;
    return result;
  }

  async function refreshRepoStatus(force = false) {
    if (!state.auth || state.repoChecking) return;
    const key = repoFull();
    const cur = state.repoState;
    if (!force && cur && cur.key === key && Date.now() - cur.checkedAt < 45000) {
      renderSetupCard();
      renderSettings();
      return;
    }
    state.repoChecking = true;
    if (!cur || cur.key !== key) state.repoState = null;
    renderSetupCard();
    renderSettings();
    try {
      state.repoState = await checkRepoState();
    } catch (e) {
      if (!state.auth) return;
      if (e.status === 404) state.repoState = { key, checkedAt: Date.now(), exists: false, isPrivate: null, workflowsPresent: 0, workflowsMatch: false };
      else state.repoState = { key, checkedAt: Date.now(), exists: false, error: e.message, workflowsPresent: 0, workflowsMatch: false };
    } finally {
      state.repoChecking = false;
    }
    if (state.auth) {
      renderSetupCard();
      renderSettings();
    }
  }

  async function runSetupFlow(opts = {}) {
    if (!state.auth || state.setupBusy) return;
    state.setupBusy = true;
    state.setupNote = 'Memeriksa repo runtime…';
    state.setupError = null;
    renderSetupCard();
    renderSettings();
    const syncStatus = $('#settings-sync-status');
    if (syncStatus) syncStatus.textContent = 'Menulis workflow ke repo…';
    try {
      const res = await ensureRuntime({
        force: !!opts.force,
        onStatus: (msg) => { state.setupNote = msg; renderSetupCard(); }
      });
      if (!state.auth) return;
      const changed = res.created.length + res.updated.length;
      if (changed) toast(`Repo runtime siap. ${changed} berkas ditulis ke ${res.full}.`);
      else toast(`Berkas di ${res.full} sudah yang terbaru.`);
      state.setupNote = '';
      state.setupBusy = false;
      await refreshRepoStatus(true);
      const rs = state.repoState;
      if (syncStatus) {
        syncStatus.textContent = rs && rs.workflowsMatch
          ? `Selesai: 3 workflow dan README di ${res.full} cocok dengan situs (versi ${WORKFLOWS_VERSION}).`
          : 'Selesai menulis, tetapi repo belum terbaca sinkron. Coba muat ulang halaman.';
      }
      refreshRuns(true);
    } catch (e) {
      if (!state.auth) return;
      state.setupError = e.message;
      if (syncStatus) syncStatus.textContent = 'Gagal: ' + e.message;
      toast('Gagal menyiapkan repo: ' + e.message, 'error');
    } finally {
      state.setupBusy = false;
      state.setupNote = '';
      if (state.auth) { renderSetupCard(); renderSettings(); }
    }
  }

  /* ------------------------------------------------------------------------
     Home setup card + settings view
     ------------------------------------------------------------------------ */

  function renderSetupCard() {
    const box = $('#home-setup');
    if (!box) return;
    clear(box);
    if (!state.auth) return;
    const full = repoFull();
    const rs = state.repoState;
    let variant = '';
    let title = '';
    let body = '';
    const actions = [];

    if (state.setupBusy) {
      variant = ' is-busy';
      title = 'Menyiapkan repo runtime…';
      body = state.setupNote || 'Sedang menulis workflow ke repo kamu.';
    } else if (state.setupError) {
      variant = ' is-error';
      title = 'Gagal menyiapkan repo runtime';
      body = state.setupError;
      actions.push(h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => { state.setupError = null; runSetupFlow({ force: true }); } }, 'Coba lagi'));
    } else if (!rs) {
      variant = ' is-busy';
      title = 'Memeriksa repo runtime…';
      body = `Mencari repo ${full} di akun GitHub kamu.`;
    } else if (rs.error) {
      variant = ' is-error';
      title = 'Gagal memeriksa repo runtime';
      body = rs.error;
      actions.push(h('button', { class: 'btn btn-sm', type: 'button', onclick: () => refreshRepoStatus(true) }, 'Coba lagi'));
    } else if (!rs.exists) {
      title = 'Repo runtime belum ada';
      body = `KUBIK akan membuat repo private ${full} di akunmu, lalu menulis tiga workflow GitHub Actions dan README ke dalamnya.`;
      actions.push(h('button', { class: 'btn btn-sm btn-ink', type: 'button', onclick: () => runSetupFlow({ force: false }) }, 'Siapkan repo sekarang'));
    } else if (rs.workflowsPresent < 3 || !rs.workflowsMatch) {
      title = rs.workflowsPresent < 3 ? 'Workflow belum lengkap' : 'Workflow perlu disinkronkan';
      body = rs.workflowsPresent < 3
        ? `Repo ${full} ada, tetapi baru ${rs.workflowsPresent} dari 3 workflow yang tertulis. Tekan Sinkronkan workflow untuk menulis ulang semuanya.`
        : `Repo ${full} ada, tetapi isi workflow di repo berbeda dari versi situs (${WORKFLOWS_VERSION}). Tekan Sinkronkan workflow untuk memperbaruinya.`;
      actions.push(h('button', { class: 'btn btn-sm btn-ink', type: 'button', onclick: () => runSetupFlow({ force: true }) }, 'Sinkronkan workflow'));
      if (rs.htmlUrl) actions.push(h('a', { class: 'btn btn-sm', href: rs.htmlUrl, target: '_blank', rel: 'noopener' }, 'Buka repo di GitHub'));
    } else {
      variant = ' is-ready';
      title = 'Repo runtime siap';
      body = `${full} sudah berisi 3 workflow dan README yang cocok dengan situs (versi ${WORKFLOWS_VERSION}). Kamu bisa langsung deploy RDP atau VPS SSH.`;
      actions.push(h('a', { class: 'btn btn-sm', href: rs.htmlUrl || `https://github.com/${full}`, target: '_blank', rel: 'noopener' }, 'Buka repo di GitHub'));
      actions.push(h('button', { class: 'btn btn-sm', type: 'button', onclick: () => runSetupFlow({ force: true }) }, 'Sinkronkan ulang'));
    }

    const wrap = h('div', { class: 'setup-body' },
      h('h3', {}, title),
      h('p', {}, body),
      state.setupBusy ? h('p', { class: 'setup-status' }, state.setupNote || 'Bekerja…') : null
    );
    const card = h('div', { class: 'setup-card' + variant }, wrap, actions.length ? h('div', { class: 'run-actions' }, actions) : null);
    if (rs && rs.exists && rs.isPrivate === false && !state.setupError) {
      card.appendChild(h('div', { class: 'alert setup-public-warning', role: 'alert' },
        h('strong', {}, 'Repo runtime kamu publik. '),
        'Tiket sesi (host, port, username, password) ditulis ke folder status/ dan bisa dilihat siapa pun. Jadikan repo private di GitHub, lalu tekan Sinkronkan ulang.',
        ' ', rs.htmlUrl ? h('a', { href: (rs.htmlUrl || '').replace(/\/$/, '') + '/settings', target: '_blank', rel: 'noopener' }, 'Buka pengaturan repo') : null
      ));
    }
    box.appendChild(card);
  }

  function renderSettingsToken() {
    const el = $('#settings-token-info');
    if (!el) return;
    if (!state.auth) { el.textContent = 'Belum terhubung.'; return; }
    const a = state.auth;
    let line = `@${a.login} • ` + (a.fineGrained
      ? 'fine-grained token (izin tidak bisa diperiksa otomatis)'
      : `classic token (scope: ${a.scopes.length ? a.scopes.join(', ') : 'tidak ada'})`);
    if (state.rateLimit) line += ` • sisa API ${state.rateLimit.remaining}/${state.rateLimit.limit} per jam`;
    el.textContent = line;
  }

  function renderSettings() {
    if (!state.auth) return;
    const repoInput = $('#settings-repo');
    if (repoInput && document.activeElement !== repoInput) repoInput.value = state.repo;
    const wf = $('#settings-wf-version');
    if (wf) {
      const rs = state.repoState;
      if (state.repoChecking) wf.textContent = 'memeriksa…';
      else if (!rs) wf.textContent = '-';
      else if (rs.error) wf.textContent = 'gagal memeriksa';
      else if (!rs.exists) wf.textContent = 'belum ada (repo belum disiapkan)';
      else if (rs.workflowsMatch) wf.textContent = `${WORKFLOWS_VERSION} (cocok dengan situs)`;
      else wf.textContent = `${WORKFLOWS_VERSION} (${rs.workflowsPresent}/3 workflow ada, perlu sinkron)`;
    }
    renderSettingsToken();
    updateRepoChips();
  }


  /* ------------------------------------------------------------------------
     Runs, tickets & session lists
     ------------------------------------------------------------------------ */

  function workflowFromPath(path) {
    return WORKFLOWS[workflowKeyFromPath(path)] || null;
  }

  async function fetchTicket(full, runId) {
    try {
      const data = await api(`/repos/${full}/contents/${encodePath('status/' + runId + '.json')}`);
      if (!data || Array.isArray(data) || typeof data.content !== 'string') return null;
      const parsed = JSON.parse(b64DecodeUTF8(data.content));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  function ticketForRun(runId) {
    const key = String(runId);
    if (state.tickets.has(key)) return state.tickets.get(key);
    const local = state.deploys.find((r) => r.runId === key);
    if (local && local.ticket) {
      state.tickets.set(key, local.ticket);
      return local.ticket;
    }
    return null;
  }

  async function hydrateTickets(runs) {
    if (!state.auth) return;
    const full = repoFull();
    const active = runs.filter((r) => r.status === 'in_progress' || r.status === 'queued' || r.status === 'waiting' || r.status === 'pending' || r.status === 'requested');
    for (const run of active) {
      if (!state.auth) return;
      const key = String(run.id);
      if (ticketForRun(key)) continue;
      const miss = state.ticketMiss.get(key);
      if (miss && Date.now() - miss < 8000) continue;
      try {
        const ticket = await fetchTicket(full, key);
        if (ticket) {
          state.tickets.set(key, ticket);
          const local = state.deploys.find((r) => r.runId === key);
          if (local) { local.ticket = ticket; saveDeploys(); }
        } else {
          state.ticketMiss.set(key, Date.now());
        }
      } catch (e) {
        if (!state.auth) return;
        if (e.status === 404) state.ticketMiss.set(key, Date.now());
      }
    }
  }

  async function refreshRuns(force = false) {
    if (!state.auth) return;
    if (state.runsBusy) { state.runsAgain = true; return; }
    if (!force && Date.now() - state.runsFetchedAt < 20000) {
      renderActiveSections();
      renderHistory();
      return;
    }
    state.runsBusy = true;
    try {
      const data = await api(`/repos/${repoFull()}/actions/runs?per_page=40`);
      const runs = ((data && data.workflow_runs) || []).filter((r) => workflowFromPath(r.path));
      state.runs = runs;
      state.runsFetchedAt = Date.now();
      state.runsError = null;
      await hydrateTickets(runs);
    } catch (e) {
      if (!state.auth) return;
      state.runsError = e.status === 404 ? 'Repo runtime belum ada di akun ini. Siapkan repo lewat kartu di Beranda, lalu segarkan.' : e.message;
      state.runsFetchedAt = 0;
    } finally {
      state.runsBusy = false;
    }
    if (!state.auth) return;
    renderActiveSections();
    renderHistory();
    renderSettingsToken();
    if (state.runsAgain) {
      state.runsAgain = false;
      refreshRuns(true);
    }
  }

  function loadingBlock(text) {
    return h('div', { class: 'state-block state-loading' },
      h('div', { class: 'loader', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('p', {}, text)
    );
  }

  function stateBlock(title, text, action) {
    return h('div', { class: 'state-block' },
      h('h4', {}, title),
      h('p', {}, text),
      action || null
    );
  }

  /* ------------------------------------------------------------------------
     Ticket card
     ------------------------------------------------------------------------ */

  function cred(label, value) {
    return h('div', {}, h('dt', {}, label), h('dd', {}, value));
  }

  function ticketText(t) {
    const kind = t.kind || 'rdp-windows';
    const lines = [];
    lines.push('KUBIK - TIKET SESI');
    lines.push('Proyek  : ' + (t.project || '-'));
    lines.push('Mesin   : ' + (t.os || '-'));
    if (kind === 'vps-ssh') {
      lines.push('Perintah: ssh -p ' + t.port + ' ' + t.username + '@' + t.host);
    }
    lines.push('Host    : ' + t.host);
    lines.push('Port    : ' + t.port);
    lines.push('Username: ' + t.username);
    lines.push('Password: ' + t.password);
    if (kind === 'rdp-ubuntu' && t.vncPassword) lines.push('VNC Pass: ' + t.vncPassword);
    if (kind === 'rdp-ubuntu' && t.webUrl) lines.push('Web VNC : ' + t.webUrl);
    if (t.expiresAt) lines.push('Berlaku : ' + fmtDate(t.expiresAt) + ' (' + durationLabel(t.durationMinutes) + ' dari deploy)');
    if (t.runUrl) lines.push('Log run : ' + t.runUrl);
    lines.push('');
    lines.push('Tunnel publik. Jangan bagikan tiket ini. Sesi berakhir otomatis dan semua data di runner hilang.');
    return lines.join('\n');
  }

  function renderTicketCard(ticket) {
    const kind = ticket.kind || 'rdp-windows';
    const isSsh = kind === 'vps-ssh';
    const isUbuntu = kind === 'rdp-ubuntu';
    const expiresMs = Date.parse(ticket.expiresAt || '') || 0;
    const expired = expiresMs > 0 && expiresMs <= Date.now();
    const runId = String(ticket.id || '');
    const stamp = h('span', { class: 'stamp ' + (expired ? 'stamp-end' : 'stamp-live') }, expired ? 'BERAKHIR' : 'AKTIF');
    if (!expired) stamp.dataset.liveStamp = '1';

    const countdown = h('span', { class: 'countdown', dataset: { expires: String(expiresMs) } }, expired ? 'berakhir' : 'menghitung…');
    const creds = [
      cred('Host', ticket.host || '-'),
      cred('Port', String(ticket.port || '-')),
      cred('Username', ticket.username || '-'),
      cred('Password', ticket.password || '-')
    ];
    if (isUbuntu && ticket.vncPassword) creds.push(cred('Password VNC', ticket.vncPassword));
    if (isSsh) creds.push(cred('Perintah SSH', ticket.sshCommand || `ssh -p ${ticket.port} ${ticket.username}@${ticket.host}`));
    creds.push(h('div', {}, h('dt', {}, 'Sisa waktu'), h('dd', {}, countdown)));

    let stopBtn = null;
    if (!expired && runId) {
      stopBtn = h('button', { class: 'btn btn-sm', type: 'button' }, 'Hentikan sesi');
      stopBtn.addEventListener('click', () => armConfirm(stopBtn, 'Yakin hentikan?', () => stopRun(runId, stopBtn)));
    }

    const actions = h('div', { class: 'ticket-actions' },
      h('button', { class: 'btn btn-sm btn-yellow', type: 'button', onclick: () => copyText(ticketText(ticket), 'Tiket sesi disalin.') }, 'Salin tiket'),
      isUbuntu && ticket.webUrl ? h('a', { class: 'btn btn-sm btn-primary', href: ticket.webUrl, target: '_blank', rel: 'noopener' }, 'Buka Web VNC') : null,
      stopBtn,
      ticket.runUrl ? h('a', { class: 'btn btn-sm', href: ticket.runUrl, target: '_blank', rel: 'noopener' }, 'Log') : null
    );

    const presetNote = ticket.preset && ticket.preset !== 'standard'
      ? ` Preset ${PRESET_LABELS[ticket.preset] || ticket.preset} dipasang best-effort dan bisa dilewati kalau paket sedang bermasalah.`
      : '';
    const note = h('p', { class: 'ticket-note' },
      `Tunnel publik lewat ${ticket.host || 'bore.pub'}. Jangan bagikan tiket ini. Sesi berhenti otomatis; semua data di runner hilang.` + presetNote);

    return h('article', { class: 'ticket', dataset: { ticketRun: runId } },
      h('div', { class: 'ticket-stub' },
        stamp,
        h('p', { class: 'ticket-kicker' }, 'TIKET SESI'),
        h('h4', { class: 'ticket-title' }, ticket.project || 'sesi'),
        h('p', { class: 'ticket-os' }, ticket.os || (isSsh ? 'Ubuntu 24.04 (runner GitHub)' : 'Remote Desktop'))
      ),
      h('div', { class: 'ticket-body' },
        h('dl', { class: 'cred-grid' }, creds),
        actions,
        note
      )
    );
  }

  /* ------------------------------------------------------------------------
     Pending & history cards
     ------------------------------------------------------------------------ */

  function pendingRunCard(run) {
    const wf = workflowFromPath(run.path) || { kind: 'rdp', label: 'Sesi' };
    const queued = run.status === 'queued' || run.status === 'waiting' || run.status === 'pending' || run.status === 'requested';
    const stopBtn = h('button', { class: 'btn btn-sm', type: 'button' }, 'Hentikan');
    stopBtn.addEventListener('click', () => armConfirm(stopBtn, 'Yakin hentikan?', () => stopRun(String(run.id), stopBtn)));
    return h('article', { class: 'run-card' },
      h('div', { class: 'run-main' },
        h('div', { class: 'run-title' },
          parseProject(run.display_title),
          h('span', { class: 'badge badge-kind' }, wf.label),
          h('span', { class: 'badge badge-warn' }, queued ? 'Mengantre' : 'Menyiapkan')
        ),
        h('div', { class: 'run-meta' },
          h('span', {}, 'Run #' + run.run_number),
          h('span', {}, 'Dimulai ' + relTime(run.created_at)),
          run.html_url ? h('a', { href: run.html_url, target: '_blank', rel: 'noopener' }, 'Log di GitHub') : null
        )
      ),
      h('div', { class: 'run-actions' },
        h('button', { class: 'btn btn-sm btn-ink', type: 'button', onclick: () => openDeployProgress(run) }, 'Lihat progres'),
        stopBtn
      )
    );
  }

  function pendingDeployCard(d) {
    return h('article', { class: 'run-card' },
      h('div', { class: 'run-main' },
        h('div', { class: 'run-title' },
          d.project || 'sesi',
          h('span', { class: 'badge badge-kind' }, d.kind === 'vps' ? 'VPS SSH' : 'RDP'),
          h('span', { class: 'badge badge-warn' }, d.state === 'failed' ? 'Gagal' : 'Mengirim perintah')
        ),
        h('div', { class: 'run-meta' }, h('span', {}, d.state === 'failed' ? (d.error && d.error.title) || 'Deploy gagal' : (d.stageNote || 'Menyiapkan deploy…')))
      ),
      h('div', { class: 'run-actions' },
        h('button', { class: 'btn btn-sm btn-ink', type: 'button', onclick: () => openDeployModalFor(d) }, 'Lihat progres')
      )
    );
  }

  function activeItems() {
    const ready = [];
    const pending = [];
    for (const run of state.runs) {
      if (run.status === 'completed') continue;
      const ticket = ticketForRun(run.id);
      if (ticket && Date.parse(ticket.expiresAt || '') > Date.now()) {
        ready.push({ type: 'ticket', ticket, createdAt: run.created_at });
      } else {
        pending.push({ type: 'run', run, createdAt: run.created_at });
      }
    }
    for (const d of state.runningDeploys) {
      if (!d.runId) pending.push({ type: 'deploy', deploy: d, createdAt: d.createdAt });
    }
    ready.sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
    pending.sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
    return { ready, pending };
  }

  function renderActiveSections() {
    const box = $('#home-active');
    if (!box) return;
    clear(box);
    const { ready, pending } = activeItems();
    if (!ready.length && !pending.length) {
      if (state.runsError && !state.runs.length) {
        box.appendChild(stateBlock('Daftar sesi belum bisa dimuat', state.runsError,
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => refreshRuns(true) }, 'Segarkan')));
        return;
      }
      if (state.runsBusy && !state.runsFetchedAt) {
        box.appendChild(loadingBlock('Memeriksa sesi aktif…'));
        return;
      }
      box.appendChild(h('div', { class: 'state-block' },
        h('h4', {}, 'Tidak ada sesi aktif'),
        h('p', {}, 'Sesi yang sudah siap atau sedang disiapkan muncul di sini beserta tiketnya.'),
        h('div', { class: 'run-actions' },
          h('a', { class: 'btn btn-sm btn-primary', href: '#/rdp' }, 'Buat RDP'),
          h('a', { class: 'btn btn-sm', href: '#/vps' }, 'Buat VPS SSH')
        )
      ));
      return;
    }
    if (ready.length) box.appendChild(h('p', { class: 'kicker' }, `SIAP DIPAKAI (${ready.length})`));
    for (const item of ready) box.appendChild(renderTicketCard(item.ticket));
    if (pending.length) box.appendChild(h('p', { class: 'kicker' }, `SEDANG DISIAPKAN (${pending.length})`));
    for (const item of pending) {
      box.appendChild(item.type === 'run' ? pendingRunCard(item.run) : pendingDeployCard(item.deploy));
    }
  }

  function runStatusBadge(run) {
    if (run.status !== 'completed') {
      return h('span', { class: 'badge badge-warn' }, run.status === 'queued' ? 'Mengantre' : 'Berjalan');
    }
    const map = {
      success: ['Selesai', ''],
      failure: ['Gagal', 'badge-fail'],
      cancelled: ['Dibatalkan', ''],
      timed_out: ['Waktu habis', 'badge-fail'],
      skipped: ['Dilewati', ''],
      action_required: ['Perlu tindakan', 'badge-fail'],
      neutral: ['Netral', '']
    };
    const entry = map[run.conclusion] || [run.conclusion || 'Selesai', ''];
    return h('span', { class: 'badge ' + entry[1] }, entry[0]);
  }

  function historyCard(run, local) {
    const wf = workflowFromPath(run.path) || { kind: 'rdp', label: 'Sesi' };
    const active = run.status !== 'completed';
    const startedAt = run.run_started_at || run.created_at;
    const endMs = active ? Date.now() : Date.parse(run.updated_at || '') || Date.parse(startedAt);
    const durSec = run.run_started_at ? Math.max(0, (endMs - Date.parse(run.run_started_at)) / 1000) : 0;
    const actions = [];
    if (active) actions.push(h('button', { class: 'btn btn-sm btn-ink', type: 'button', onclick: () => openDeployProgress(run) }, 'Lihat progres'));
    if (local && local.inputs) actions.push(h('button', { class: 'btn btn-sm', type: 'button', onclick: () => reconnectFromRecord(local) }, 'Sambung ulang'));
    if (active) {
      const b = h('button', { class: 'btn btn-sm', type: 'button' }, 'Hentikan');
      b.addEventListener('click', () => armConfirm(b, 'Yakin hentikan?', () => stopRun(String(run.id), b)));
      actions.push(b);
    }
    if (run.html_url) actions.push(h('a', { class: 'btn btn-sm', href: run.html_url, target: '_blank', rel: 'noopener' }, 'Log'));
    const localBits = local ? [local.osLabel || local.os || '', local.preset ? 'preset ' + (PRESET_LABELS[local.preset] || local.preset) : ''].filter(Boolean).join(' • ') : '';
    return h('article', { class: 'run-card' },
      h('div', { class: 'run-main' },
        h('div', { class: 'run-title' },
          (local && local.project) || parseProject(run.display_title),
          h('span', { class: 'badge badge-kind' }, wf.label),
          runStatusBadge(run)
        ),
        h('div', { class: 'run-meta' },
          h('span', {}, 'Run #' + run.run_number),
          h('span', {}, fmtDate(run.created_at)),
          run.run_started_at ? h('span', {}, 'Durasi ' + formatSpan(durSec)) : h('span', {}, 'Antre'),
          localBits ? h('span', {}, localBits) : null
        )
      ),
      h('div', { class: 'run-actions' }, actions)
    );
  }

  function renderHistory() {
    const box = $('#history-list');
    if (!box) return;
    clear(box);
    if (state.runsBusy && !state.runs.length) {
      box.appendChild(loadingBlock('Memuat riwayat deploy…'));
      return;
    }
    if (state.runsError && !state.runs.length) {
      box.appendChild(stateBlock('Riwayat belum bisa dimuat', state.runsError,
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => refreshRuns(true) }, 'Segarkan')));
      return;
    }
    const byRun = new Map(state.deploys.filter((d) => d.runId).map((d) => [d.runId, d]));
    const cards = state.runs.map((run) => historyCard(run, byRun.get(String(run.id)) || null));
    for (const d of state.runningDeploys) if (!d.runId) cards.unshift(pendingDeployCard(d));
    if (!cards.length) {
      box.appendChild(stateBlock('Belum ada deploy',
        'Deploy pertama kamu akan tercatat di sini, lengkap dengan tautan log dan tombol sambung ulang.',
        h('div', { class: 'run-actions' },
          h('a', { class: 'btn btn-sm btn-primary', href: '#/rdp' }, 'Buat RDP'),
          h('a', { class: 'btn btn-sm', href: '#/vps' }, 'Buat VPS SSH')
        )));
      return;
    }
    for (const c of cards) box.appendChild(c);
  }

  /* ------------------------------------------------------------------------
     Two-click confirm helper
     ------------------------------------------------------------------------ */

  function armConfirm(btn, confirmLabel, action) {
    if (!btn) return;
    if (btn.dataset.armed === '1') {
      clearTimeout(btn._armTimer);
      btn.dataset.armed = '';
      btn.classList.remove('is-confirming');
      btn.textContent = btn.dataset.label || btn.textContent;
      action();
      return;
    }
    btn.dataset.label = btn.textContent;
    btn.dataset.armed = '1';
    btn.classList.add('is-confirming');
    btn.textContent = confirmLabel;
    btn._armTimer = setTimeout(() => {
      btn.dataset.armed = '';
      btn.classList.remove('is-confirming');
      if (btn.isConnected) btn.textContent = btn.dataset.label || btn.textContent;
    }, 4500);
  }


  /* ------------------------------------------------------------------------
     Deploy: build, dispatch, watch
     ------------------------------------------------------------------------ */

  function saveDeploys() {
    state.deploys = state.deploys.slice(0, 30);
    store.set(STORAGE.deploys, state.deploys);
  }

  function buildInputs(kind, c) {
    if (kind === 'vps') {
      return { project: c.project, duration: String(c.duration), username: c.username, password: c.password, startup: c.startup || '' };
    }
    return {
      project: c.project, os: c.os, preset: c.preset, duration: String(c.duration),
      username: c.username, password: c.password, wallpaper: c.wallpaper || '', startup: c.startup || ''
    };
  }

  function buildDeploy(kind, config) {
    const c = { ...config, duration: String(config.duration) };
    const os = kind === 'rdp' ? (OS_CATALOG[c.os] || OS_CATALOG.win2022) : null;
    const workflow = kind === 'vps' ? 'vps-ssh.yml' : os.workflow;
    const expectedTitle = kind === 'vps' ? `KUBIK | ${c.project} | SSH` : `KUBIK | ${c.project} | ${c.os}`;
    return {
      id: uid(), key: null, kind, workflow, config: c,
      project: c.project, os: c.os || null,
      osLabel: os ? os.label : 'Ubuntu 24.04 (runner GitHub)',
      preset: c.preset || null, duration: c.duration,
      expectedTitle, inputs: buildInputs(kind, c),
      state: 'running', stage: 0, stageNote: 'Memeriksa repo runtime…', stepLabel: '',
      error: null, failedStage: 0, runId: null, runUrl: null, runNumber: null, ticket: null,
      createdAt: new Date().toISOString(), finishedAt: null, stopped: false, warnings: []
    };
  }

  function startDeploy(kind, config) {
    if (!state.auth) {
      openConnectModal();
      toast('Hubungkan token GitHub dulu sebelum memulai deploy.', 'error');
      return;
    }
    if (state.startingDeploy) {
      toast('Masih ada deploy yang sedang dikirim. Tunggu beberapa detik lalu coba lagi.');
      return;
    }
    const d = buildDeploy(kind, config);
    state.runningDeploys.add(d);
    state.modalWatcher = d;
    openDeployModal();
    renderDeployModal();
    renderActiveSections();
    renderHistory();
    runDeploy(d);
  }

  function translateDispatchError(e, d) {
    if (!e) return new ApiError(0, 'GitHub tidak merespons.');
    const msg = e.message || 'GitHub menolak permintaan.';
    if (e.status === 422) return new ApiError(422, `GitHub menolak pemicu workflow (422): ${msg} Biasanya karena berkas workflow belum terbaca GitHub; tunggu sebentar lalu coba lagi.`, e.detail);
    if (e.status === 404) return new ApiError(404, `Workflow ${d.workflow} tidak ditemukan di repo runtime. Sinkronkan workflow lewat Beranda atau Setelan. (${msg})`, e.detail);
    if (e.status === 403) return new ApiError(403, `Token tidak diizinkan menjalankan Actions di repo ini. Classic token butuh scope repo dan workflow; fine-grained butuh izin Actions (baca tulis). (${msg})`, e.detail);
    return e;
  }

  async function dispatchWorkflow(full, d, branch) {
    let ok = false;
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!state.auth) throw new ApiError(401, 'Koneksi GitHub berakhir.');
      try {
        await api(`/repos/${full}/actions/workflows/${d.workflow}/dispatches`, {
          method: 'POST',
          body: { ref: branch || 'main', inputs: d.inputs }
        });
        ok = true;
        break;
      } catch (e) {
        lastErr = e;
        if (e.status === 401) throw e;
        if ((e.status === 422 || e.status === 404) && attempt < 3) {
          d.stageNote = `GitHub belum membaca workflow (percobaan ${attempt + 1} dari 4)…`;
          renderDeployModalIf(d);
          await sleep(2500);
          continue;
        }
        break;
      }
    }
    if (!ok) throw translateDispatchError(lastErr, d);
  }

  async function waitForRun(full, d, prevMax) {
    for (let i = 0; i < 28; i++) {
      await sleep(1800);
      if (!state.auth) throw new ApiError(401, 'Koneksi GitHub berakhir.');
      let data;
      try {
        data = await api(`/repos/${full}/actions/workflows/${d.workflow}/runs?event=workflow_dispatch&per_page=15`);
      } catch (e) {
        if (e.status === 401) throw e;
        continue;
      }
      const fresh = ((data && data.workflow_runs) || []).filter((r) => Number(r.run_number) > prevMax);
      if (!fresh.length) continue;
      fresh.sort((a, b) => Number(a.run_number) - Number(b.run_number));
      return fresh.find((r) => r.display_title === d.expectedTitle) || fresh[0];
    }
    throw new ApiError(0, 'GitHub tidak menampilkan run baru dalam 50 detik. Buka tab Actions di repo runtime untuk memeriksa; deploy mungkin tetap berjalan.');
  }

  async function latestJobStep(full, runId) {
    const data = await api(`/repos/${full}/actions/runs/${runId}/jobs?per_page=10`);
    const jobs = (data && data.jobs) || [];
    const job = jobs[0] || null;
    if (!job) return { job: null, step: null };
    const steps = job.steps || [];
    const active = steps.find((s) => s.status === 'in_progress');
    if (active) return { job, step: { name: active.name, active: true } };
    const done = [...steps].reverse().find((s) => s.status === 'completed');
    if (done) return { job, step: { name: done.name, active: false } };
    return { job, step: null };
  }

  function persistDeployRecord(d) {
    if (!d.runId) return;
    const rec = {
      runId: String(d.runId), kind: d.kind, workflow: d.workflow, project: d.project,
      title: d.expectedTitle, os: d.os || null, osLabel: d.osLabel, preset: d.preset || null,
      duration: d.duration, inputs: d.inputs, dispatchedAt: d.dispatchedAt || d.createdAt,
      runUrl: d.runUrl || '', ticket: d.ticket || null, stoppedAt: d.stoppedAt || null
    };
    const idx = state.deploys.findIndex((r) => r.runId === rec.runId);
    if (idx >= 0) {
      const merged = { ...state.deploys[idx], ...rec };
      if (state.deploys[idx].ticket && !d.ticket) merged.ticket = state.deploys[idx].ticket;
      merged.stoppedAt = rec.stoppedAt || state.deploys[idx].stoppedAt || null;
      if (merged.stoppedAt) merged.ticket = null;
      state.deploys[idx] = merged;
    } else {
      state.deploys.unshift(rec);
    }
    saveDeploys();
  }

  function deployErr(title, message, detail) {
    return { deployError: { title, message, detail: detail || '' } };
  }

  function translateDeployError(e, d) {
    if (e && e.deployError) return e.deployError;
    const status = e && e.status;
    const msg = e && e.message ? e.message : 'Terjadi kesalahan yang tidak diketahui.';
    if (status === 401) return { title: 'Token GitHub tidak valid', message: 'Sesi GitHub berakhir saat deploy. Hubungkan ulang token lalu coba lagi.', detail: '' };
    if (status === 0) return { title: 'Koneksi terputus', message: msg, detail: '' };
    if (status === 404) return { title: 'Repo atau workflow tidak ditemukan', message: msg, detail: '' };
    return { title: 'Deploy gagal', message: msg, detail: e && e.detail ? String(e.detail).slice(0, 240) : '' };
  }

  function failDeploy(d, err) {
    if (d.state === 'failed' && d.error) return;
    d.state = 'failed';
    d.failedStage = typeof d.stage === 'number' ? d.stage : 0;
    d.error = translateDeployError(err, d);
    d.finishedAt = new Date().toISOString();
    if (d.key) state.watchers.delete(d.key);
    state.runningDeploys.delete(d);
    persistDeployRecord(d);
    const bound = state.modalWatcher === d;
    renderDeployModalIf(d);
    renderActiveSections();
    renderHistory();
    if (!bound && state.auth) toast(`Deploy ${d.project || 'sesi'} gagal: ${d.error.title}`, 'error');
    if (state.auth) refreshRuns(true);
  }

  function markReady(d, ticket) {
    d.state = 'ready';
    d.ticket = ticket;
    d.finishedAt = new Date().toISOString();
    state.tickets.set(String(ticket.id || d.runId), ticket);
    if (d.key) state.watchers.delete(d.key);
    state.runningDeploys.delete(d);
    persistDeployRecord(d);
    renderDeployModalIf(d);
    toast(`Sesi ${d.project} siap. Tiket ada di Beranda dan Riwayat.`);
    refreshRuns(true);
    refreshQuota(true);
  }

  async function watchDeploy(d) {
    const full = repoFull();
    if (!full) return;
    d.stage = 3;
    let errors = 0;
    while (d.state === 'running' && state.auth) {
      const bound = state.modalWatcher === d;
      try {
        const run = await api(`/repos/${full}/actions/runs/${d.runId}`);
        errors = 0;
        if (run.status === 'completed') {
          if (run.conclusion === 'success') {
            const t = await fetchTicket(full, d.runId).catch(() => null);
            if (t) { markReady(d, t); return; }
            failDeploy(d, deployErr('Sesi selesai tanpa tiket', 'Run selesai sebelum tiket sesi sempat terbit. Buka log di GitHub untuk detailnya.'));
            return;
          }
          if (run.conclusion === 'cancelled') {
            failDeploy(d, deployErr('Sesi dibatalkan', 'Run dibatalkan sebelum sesi siap, mungkin karena tombol Hentikan ditekan atau antrean dibatalkan.'));
            return;
          }
          if (run.conclusion === 'timed_out') {
            failDeploy(d, deployErr('Runner kehabisan waktu', 'GitHub menghentikan job sebelum selesai. Coba durasi lebih pendek atau ulangi deploy.'));
            return;
          }
          let stepName = '';
          try {
            const info = await latestJobStep(full, d.runId);
            stepName = info && info.step ? info.step.name : '';
          } catch (e) { /* ignore */ }
          failDeploy(d, deployErr('Deploy gagal', `Runner berhenti dengan kesimpulan "${run.conclusion}"${stepName ? ` pada langkah "${stepName}"` : ''}. Buka log di GitHub untuk pesan lengkapnya.`));
          return;
        }
        if (run.status === 'queued' || run.status === 'waiting' || run.status === 'pending' || run.status === 'requested') {
          d.stepLabel = 'Mengantre giliran runner GitHub…';
        } else {
          let label = 'Runner sedang bekerja…';
          try {
            const info = await latestJobStep(full, d.runId);
            if (info.step) label = (info.step.active ? 'Sedang menjalankan: ' : 'Terakhir selesai: ') + info.step.name;
          } catch (e) { /* ignore */ }
          d.stepLabel = label;
        }
        const ticket = await fetchTicket(full, d.runId);
        if (ticket) { markReady(d, ticket); return; }
        if (bound) renderDeployModalIf(d);
      } catch (e) {
        if (!state.auth) return;
        errors++;
        if (e.status === 401) { failDeploy(d, e); return; }
        if (e.status === 404) {
          failDeploy(d, deployErr('Run hilang dari GitHub', 'Run tidak ditemukan lagi di repo runtime. Mungkin repo dihapus atau diganti namanya.'));
          return;
        }
        if (errors >= 4) { failDeploy(d, e); return; }
      }
      const delay = bound ? 4000 : (document.hidden ? 20000 : 12000);
      await sleep(delay);
    }
  }

  async function runDeploy(d) {
    if (state.auth) state.startingDeploy = true;
    const btn = d.kind === 'vps' ? $('#vps-deploy') : $('#rdp-deploy');
    if (btn) btn.disabled = true;
    try {
      d.stage = 0;
      d.stageNote = 'Memeriksa repo runtime…';
      renderDeployModalIf(d);
      const rt = await ensureRuntime({
        onStatus: (msg) => {
          d.stageNote = msg;
          if (state.modalWatcher === d) renderDeployModal();
        }
      });
      if (!state.auth) return;
      d.branch = rt.branch || 'main';
      if (!rt.private) d.warnings.push('Repo runtime kamu publik: tiket sesi (host, port, username, password) bisa dilihat siapa pun. Jadikan repo private setelah sesi ini.');
      if (rt.created.length || rt.updated.length) {
        // keep repo status fresh so settings and setup card agree
        state.repoState = null;
        setTimeout(() => { if (state.auth) refreshRepoStatus(true); }, 400);
      }
      d.stage = 1;
      d.stageNote = 'Mengirim perintah workflow_dispatch ke GitHub…';
      renderDeployModalIf(d);
      const full = repoFull();
      let prevMax = 0;
      try {
        prevMax = await latestRunNumber(full, d.workflow);
      } catch (e) {
        if (e.status === 401) throw e;
      }
      d.dispatchedAt = new Date().toISOString();
      await dispatchWorkflow(full, d, d.branch);
      if (!state.auth) return;
      d.stage = 2;
      d.stageNote = 'Mencari run baru di GitHub Actions…';
      renderDeployModalIf(d);
      const run = await waitForRun(full, d, prevMax);
      if (!state.auth) return;
      if (!run || run.id === undefined) throw new ApiError(0, 'Data run dari GitHub tidak lengkap.');
      d.runId = String(run.id);
      d.key = 'run-' + d.runId;
      d.runUrl = run.html_url || `https://github.com/${full}/actions/runs/${run.id}`;
      d.runNumber = run.run_number;
      d.dispatchedAt = run.created_at || d.dispatchedAt;
      d.stage = 3;
      d.stageNote = '';
      state.watchers.set(d.key, d);
      persistDeployRecord(d);
      state.startingDeploy = false;
      if (btn) btn.disabled = false;
      renderDeployModalIf(d);
      renderActiveSections();
      renderHistory();
      await watchDeploy(d);
    } catch (e) {
      if (!state.auth) return;
      failDeploy(d, e);
    } finally {
      state.startingDeploy = false;
      if (btn) btn.disabled = false;
    }
  }

  /* ------------------------------------------------------------------------
     Deploy modal
     ------------------------------------------------------------------------ */

  function openDeployModal() {
    const m = $('#deploy-modal');
    if (m && m.classList.contains('hidden')) showBackdrop(m, $('#deploy-dialog'));
  }

  function closeDeployModal() {
    const m = $('#deploy-modal');
    state.modalWatcher = null;
    if (m && !m.classList.contains('hidden')) hideBackdrop(m);
  }

  function renderDeployModalIf(d) {
    if (state.modalWatcher === d) renderDeployModal();
  }

  function openDeployModalFor(d) {
    state.modalWatcher = d;
    openDeployModal();
    renderDeployModal();
  }

  function openDeployProgress(run) {
    const runId = String(run.id);
    const key = 'run-' + runId;
    let d = state.watchers.get(key);
    if (!d) {
      const wf = workflowFromPath(run.path);
      const local = state.deploys.find((r) => r.runId === runId) || null;
      const ticket = ticketForRun(runId);
      d = {
        id: key, key, kind: (wf && wf.kind) || 'rdp', workflow: workflowKeyFromPath(run.path), config: null,
        project: (local && local.project) || parseProject(run.display_title),
        osLabel: (local && (local.osLabel || local.os)) || '',
        expectedTitle: run.display_title, inputs: null, runId, runUrl: run.html_url || '', runNumber: run.run_number,
        state: ticket ? 'ready' : 'running', stage: 3, stageNote: '', stepLabel: '', error: null, failedStage: 0,
        ticket: ticket || null, createdAt: run.created_at || new Date().toISOString(), finishedAt: null, stopped: false, warnings: []
      };
      if (!ticket) {
        if (run.status === 'completed') {
          d.state = 'failed';
          d.failedStage = 4;
          d.error = { title: 'Sesi sudah berakhir', message: 'Run ini sudah selesai dengan kesimpulan "' + (run.conclusion || 'tidak diketahui') + '". Buka log di GitHub untuk detailnya.', detail: '' };
        } else {
          state.watchers.set(key, d);
          state.runningDeploys.add(d);
          watchDeploy(d);
        }
      }
    }
    state.modalWatcher = d;
    openDeployModal();
    renderDeployModal();
  }

  async function stopRun(runId, btn) {
    if (!state.auth) return;
    const id = String(runId);
    const old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Menghentikan…'; }
    try {
      await api(`/repos/${repoFull()}/actions/runs/${id}/cancel`, { method: 'POST' });
      toast('Permintaan berhenti dikirim. Sesi berakhir sebentar lagi.');
      const w = state.watchers.get('run-' + id);
      if (w) {
        const wasReady = w.state === 'ready';
        w.state = wasReady ? 'stopped' : 'stopped';
        state.watchers.delete('run-' + id);
      }
      const rec = state.deploys.find((r) => r.runId === id);
      if (rec) { rec.stoppedAt = new Date().toISOString(); rec.ticket = null; saveDeploys(); }
      state.tickets.delete(id);
      state.ticketMiss.delete(id);
      if (state.modalWatcher && String(state.modalWatcher.runId) === id) renderDeployModal();
      renderActiveSections();
      refreshQuota(true);
      setTimeout(() => { if (state.auth) refreshRuns(true); }, 1500);
    } catch (e) {
      if (!state.auth) return;
      if (e.status === 409) {
        toast('Sesi sudah berakhir sebelumnya.');
        refreshRuns(true);
      } else {
        toast('Gagal menghentikan sesi: ' + e.message, 'error');
      }
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = old; }
    }
  }

  function renderDeployModal() {
    const d = state.modalWatcher;
    const body = $('#deploy-body');
    if (!body) return;
    clear(body);
    if (!d) return;
    const kicker = $('#deploy-kicker');
    const title = $('#deploy-title');
    if (kicker) kicker.textContent = d.kind === 'vps' ? 'DEPLOY / VPS SSH' : 'DEPLOY / RDP';
    if (title) title.textContent = d.project ? `Sesi ${d.project}` : 'Menyiapkan sesi';

    const finished = d.state === 'ready' || d.state === 'stopped' || (d.state === 'failed' && d.failedStage >= 4);
    const stepState = (i) => {
      if (finished) return 'done';
      if (d.state === 'failed') return i < d.failedStage ? 'done' : i === d.failedStage ? 'failed' : 'pending';
      return i < d.stage ? 'done' : i === d.stage ? 'active' : 'pending';
    };
    const stepTitles = ['Repo dan workflow disiapkan', 'Perintah deploy dikirim', 'Runner menyiapkan mesin', 'Tiket sesi terbit'];
    const stepDescs = [
      stepState(0) === 'done' ? `${repoFull()} siap dipakai.` : (d.stageNote || 'Memeriksa dan menyiapkan repo runtime…'),
      stepState(1) === 'done' ? 'Perintah deploy diterima GitHub.' : (d.stage === 1 && d.stageNote ? d.stageNote : 'Memicu workflow lewat API GitHub.'),
      stepState(2) === 'done' ? 'Runner GitHub ditemukan dan mulai bekerja.' : (d.stage === 2 ? (d.stageNote || 'Mencari run baru di tab Actions…') : (d.stage > 2 ? 'Runner GitHub sudah bekerja.' : 'Runner GitHub menyiapkan mesin sesuai input.')),
      stepState(3) === 'done' ? 'Tiket sesi terbit dan siap dipakai.' : (d.stage === 3 ? (d.stepLabel || 'Menunggu tiket sesi dari runner…') : 'Menunggu tiket sesi ditulis runner ke repo.')
    ];
    const statusText = d.state === 'ready' ? 'Siap' : d.state === 'stopped' ? 'Dihentikan' : d.state === 'failed' ? 'Gagal' : 'Berjalan…';
    body.appendChild(h('div', { class: 'deploy-status-line' },
      h('span', {}, statusText + (d.runNumber ? ` • Run #${d.runNumber}` : '')),
      h('span', {}, d.createdAt ? 'Dimulai ' + fmtClock(d.createdAt) : '')
    ));

    const list = h('ol', { class: 'progress-list' });
    stepTitles.forEach((t, i) => {
      const st = stepState(i);
      const mark = st === 'done' ? '✓' : st === 'failed' ? '✕' : String(i + 1);
      const desc = st === 'failed' ? 'Gagal. Lihat detail di bawah.' : stepDescs[i];
      list.appendChild(h('li', { class: 'progress-item' + (st === 'active' ? ' is-active' : st === 'done' ? ' is-done' : st === 'failed' ? ' is-failed' : '') },
        h('span', { class: 'step-mark', 'aria-hidden': 'true' }, mark),
        h('span', { class: 'step-text' }, h('strong', {}, t), h('span', {}, desc))
      ));
    });
    body.appendChild(list);

    for (const w of d.warnings || []) {
      body.appendChild(h('p', { class: 'alert quota-warning', role: 'alert' }, w));
    }

    if (d.state === 'failed' && d.error) {
      const actions = [];
      if (d.runUrl) actions.push(h('a', { class: 'btn btn-sm', href: d.runUrl, target: '_blank', rel: 'noopener' }, 'Buka log di GitHub'));
      if (d.config) actions.push(h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => { closeDeployModal(); startDeploy(d.kind, d.config); } }, 'Coba lagi'));
      actions.push(h('button', { class: 'btn btn-sm', type: 'button', onclick: () => closeDeployModal() }, 'Tutup'));
      body.appendChild(h('div', { class: 'deploy-error', role: 'alert' },
        h('h3', {}, d.error.title || 'Deploy gagal'),
        h('p', {}, d.error.message || 'Terjadi kesalahan.'),
        d.error.detail ? h('p', { class: 'deploy-note' }, 'Detail teknis: ' + d.error.detail) : null,
        h('div', { class: 'run-actions' }, actions)
      ));
      return;
    }

    if (d.state === 'stopped') {
      body.appendChild(h('div', { class: 'deploy-error', role: 'status' },
        h('h3', {}, 'Sesi dihentikan'),
        h('p', {}, 'Sesi ini sudah kamu hentikan. Kredensial di tiket lama tidak berlaku lagi.'),
        h('div', { class: 'run-actions' },
          d.runUrl ? h('a', { class: 'btn btn-sm', href: d.runUrl, target: '_blank', rel: 'noopener' }, 'Buka log di GitHub') : null,
          h('button', { class: 'btn btn-sm', type: 'button', onclick: () => closeDeployModal() }, 'Tutup')
        )
      ));
      return;
    }

    if (d.state === 'ready' && d.ticket) {
      body.appendChild(h('div', { class: 'deploy-ready-banner' }, 'Sesi siap. Kredensial ada di tiket ini.'));
      body.appendChild(renderTicketCard(d.ticket));
      const actions = [];
      if (d.config) actions.push(h('button', { class: 'btn btn-sm btn-primary', type: 'button', onclick: () => { closeDeployModal(); startDeploy(d.kind, d.config); } }, 'Deploy sesi baru, konfigurasi sama'));
      actions.push(h('button', { class: 'btn btn-sm', type: 'button', onclick: () => closeDeployModal() }, 'Selesai'));
      body.appendChild(h('div', { class: 'deploy-actions' }, actions));
      body.appendChild(h('p', { class: 'deploy-note' }, 'Tiket ini juga tersimpan di Beranda dan Riwayat selama sesi masih aktif.'));
      return;
    }

    body.appendChild(h('p', { class: 'deploy-note' }, 'Menutup dialog ini tidak membatalkan deploy. Tiket muncul otomatis di Beranda dan Riwayat saat siap. Proses biasanya 2 sampai 6 menit untuk Windows dan 4 sampai 9 menit untuk Ubuntu.'));
  }


  /* ------------------------------------------------------------------------
     Forms: read, validate, summarize, prefill
     ------------------------------------------------------------------------ */

  const RDP_FIELDS = { project: '#rdp-project', duration: '#rdp-duration', username: '#rdp-username', password: '#rdp-password', wallpaper: '#rdp-wallpaper', startup: '#rdp-startup' };
  const VPS_FIELDS = { project: '#vps-project', duration: '#vps-duration', username: '#vps-username', password: '#vps-password', startup: '#vps-startup' };

  function val(sel) {
    const el = $(sel);
    return el ? el.value : '';
  }

  function checkedRadio(name) {
    const el = document.querySelector(`input[name="${name}"]:checked`);
    return el ? el.value : '';
  }

  function setRadio(name, value) {
    const el = document.querySelector(`input[name="${name}"][value="${value}"]`);
    if (el) el.checked = true;
  }

  function readRdpForm() {
    return {
      os: checkedRadio('rdp-os') || 'win2022',
      preset: checkedRadio('rdp-preset') || 'standard',
      project: val('#rdp-project').trim(),
      duration: val('#rdp-duration') || '330',
      username: val('#rdp-username').trim(),
      password: $('#rdp-password') ? $('#rdp-password').value : '',
      wallpaper: val('#rdp-wallpaper').trim(),
      startup: $('#rdp-startup') ? $('#rdp-startup').value : ''
    };
  }

  function readVpsForm() {
    return {
      project: val('#vps-project').trim(),
      duration: val('#vps-duration') || '330',
      username: val('#vps-username').trim(),
      password: $('#vps-password') ? $('#vps-password').value : '',
      startup: $('#vps-startup') ? $('#vps-startup').value : ''
    };
  }

  function validateConfig(kind, c) {
    const errors = [];
    const os = kind === 'rdp' ? OS_CATALOG[c.os] : null;
    const isWin = kind === 'rdp' && os && os.kind === 'windows';
    const isLinux = kind === 'vps' || (os && os.kind === 'linux');

    if (!/^[a-z0-9][a-z0-9-]{1,20}$/.test(c.project)) {
      errors.push({ field: 'project', msg: 'Nama proyek wajib diisi: huruf kecil, angka, dan strip; 2 sampai 21 karakter; diawali huruf atau angka.' });
    }
    if (!['60', '180', '330'].includes(String(c.duration))) {
      errors.push({ field: 'duration', msg: 'Durasi tidak dikenal. Pilih 1 jam, 3 jam, atau 5,5 jam.' });
    }
    if (c.username.length < 3 || c.username.length > 16) {
      errors.push({ field: 'username', msg: 'Username harus 3 sampai 16 karakter.' });
    } else if (isWin && !/^[A-Za-z][A-Za-z0-9_-]{2,15}$/.test(c.username)) {
      errors.push({ field: 'username', msg: 'Username Windows harus diawali huruf dan hanya berisi huruf, angka, strip, atau garis bawah.' });
    } else if (isLinux && !/^[a-z][a-z0-9_-]{2,15}$/.test(c.username)) {
      errors.push({ field: 'username', msg: 'Username Linux harus diawali huruf kecil dan hanya berisi huruf kecil, angka, strip, atau garis bawah.' });
    } else if ((isWin ? RESERVED_USER_WIN : RESERVED_USER_LINUX).has(c.username.toLowerCase())) {
      errors.push({ field: 'username', msg: 'Username ini dicadangkan sistem. Pilih nama lain.' });
    }
    if (c.password.length < 8 || c.password.length > 64) {
      errors.push({ field: 'password', msg: 'Password harus 8 sampai 64 karakter.' });
    } else {
      const hasUser = c.username && c.password.toLowerCase().includes(c.username.toLowerCase());
      const weakWin = isWin && passwordClasses(c.password) < 3;
      if (hasUser && weakWin) {
        errors.push({ field: 'password', msg: 'Password tidak boleh mengandung username, dan Windows butuh minimal 3 dari 4 jenis karakter: huruf besar, huruf kecil, angka, simbol.' });
      } else if (hasUser) {
        errors.push({ field: 'password', msg: 'Password tidak boleh mengandung username.' });
      } else if (weakWin) {
        errors.push({ field: 'password', msg: 'Windows butuh minimal 3 dari 4 jenis karakter: huruf besar, huruf kecil, angka, simbol.' });
      }
    }
    if (kind === 'rdp' && c.wallpaper) {
      let ok = false;
      try { ok = new URL(c.wallpaper).protocol === 'https:'; } catch (e) { ok = false; }
      if (!ok) errors.push({ field: 'wallpaper', msg: 'URL wallpaper harus diawali https:// dan berupa URL yang valid.' });
    }
    if ((c.startup || '').length > 1500) {
      errors.push({ field: 'startup', msg: 'Startup script maksimal 1.500 karakter.' });
    }
    if (kind === 'rdp' && !os) errors.push({ field: 'os', msg: 'Sistem operasi tidak dikenal.' });
    if (kind === 'rdp' && !PRESET_LABELS[c.preset]) errors.push({ field: 'preset', msg: 'Preset tidak dikenal.' });
    return errors;
  }

  function showFormErrors(kind, errors) {
    const map = kind === 'vps' ? VPS_FIELDS : RDP_FIELDS;
    const alertBox = $(kind === 'vps' ? '#vps-error' : '#rdp-error');
    const form = $(kind === 'vps' ? '#vps-form' : '#rdp-form');
    if (form) $$('[aria-invalid="true"]', form).forEach((el) => el.removeAttribute('aria-invalid'));
    if (alertBox) { clear(alertBox); alertBox.classList.add('hidden'); }
    if (!errors.length) return;
    let first = null;
    for (const err of errors) {
      const el = map[err.field] ? $(map[err.field]) : null;
      if (el) {
        el.setAttribute('aria-invalid', 'true');
        if (!first) first = el;
      }
    }
    if (alertBox) {
      alertBox.appendChild(h('strong', {}, 'Periksa lagi isian berikut:'));
      alertBox.appendChild(h('ul', { style: { paddingLeft: '20px', marginTop: '6px', display: 'grid', gap: '4px' } },
        errors.map((err) => h('li', {}, err.msg))
      ));
      alertBox.classList.remove('hidden');
    }
    if (first) first.focus();
  }

  function hideFormAlert(kind) {
    const box = $(kind === 'vps' ? '#vps-error' : '#rdp-error');
    if (box) { clear(box); box.classList.add('hidden'); }
  }

  function clearFormErrors(kind) {
    const form = $(kind === 'vps' ? '#vps-form' : '#rdp-form');
    if (form) $$('[aria-invalid="true"]', form).forEach((el) => el.removeAttribute('aria-invalid'));
    hideFormAlert(kind);
  }

  function deployRdp() {
    const c = readRdpForm();
    const errors = validateConfig('rdp', c);
    showFormErrors('rdp', errors);
    if (errors.length) return;
    startDeploy('rdp', { ...c });
  }

  function deployVps() {
    const c = readVpsForm();
    const errors = validateConfig('vps', c);
    showFormErrors('vps', errors);
    if (errors.length) return;
    startDeploy('vps', { ...c });
  }

  function updateRdpSummary() {
    const c = readRdpForm();
    const os = OS_CATALOG[c.os] || OS_CATALOG.win2022;
    const weighted = Number(c.duration) * os.weight;
    const title = $('#rdp-summary-title');
    if (title) title.textContent = c.project || 'proyek-baru';
    const summary = $('#rdp-summary');
    if (summary) {
      clear(summary);
      const rows = [
        ['Sistem operasi', os.label],
        ['Akses', os.kind === 'windows' ? 'Remote Desktop (RDP)' : 'xRDP + Web VNC'],
        ['Preset', PRESET_LABELS[c.preset] || c.preset],
        ['Durasi', durationLabel(c.duration)],
        ['Username', c.username || '-'],
        ['Wallpaper', c.wallpaper ? 'URL diisi' : 'Tidak'],
        ['Startup script', String(c.startup || '').trim() ? 'Ada' : 'Tidak'],
        ['Kuota Actions', `± ${Number.isFinite(weighted) ? weighted : 0} menit`]
      ];
      for (const row of rows) summary.appendChild(h('div', { class: 'summary-row' }, h('dt', {}, row[0]), h('dd', {}, row[1])));
    }
    const est = $('#rdp-estimate');
    if (est) est.textContent = `Perkiraan siap: ${os.est}. Estimasi kuota: ± ${Number.isFinite(weighted) ? weighted : 0} menit setara${os.weight === 2 ? ' (Windows dihitung 2x)' : ''}.`;
    const hint = $('#rdp-startup-hint');
    if (hint) {
      hint.textContent = os.kind === 'windows'
        ? 'Dijalankan sekali sebagai PowerShell setelah sesi siap. Log tersimpan di Desktop\\startup-log.txt. Batas waktu eksekusi 3 menit.'
        : 'Dijalankan sekali sebagai bash setelah sesi siap. Log tersimpan di Desktop/startup-log.txt. Batas waktu eksekusi 3 menit.';
    }
    const startup = $('#rdp-startup');
    if (startup) startup.placeholder = os.kind === 'windows'
      ? 'contoh: winget install -e --id 7zip.7zip'
      : 'contoh: sudo apt-get update && sudo apt-get install -y neofetch';
  }

  function updateVpsSummary() {
    const project = val('#vps-project').trim();
    const duration = val('#vps-duration') || '330';
    const username = val('#vps-username').trim();
    const startup = $('#vps-startup') ? $('#vps-startup').value : '';
    const weighted = Number(duration) || 0;
    const title = $('#vps-summary-title');
    if (title) title.textContent = project || 'proyek-baru';
    const summary = $('#vps-summary');
    if (summary) {
      clear(summary);
      const rows = [
        ['Mesin', 'Ubuntu 24.04 (runner GitHub)'],
        ['Akses', 'SSH lewat bore.pub'],
        ['Durasi', durationLabel(duration)],
        ['Username', username || '-'],
        ['Startup script', String(startup || '').trim() ? 'Ada' : 'Tidak'],
        ['Kuota Actions', `± ${weighted} menit`]
      ];
      for (const row of rows) summary.appendChild(h('div', { class: 'summary-row' }, h('dt', {}, row[0]), h('dd', {}, row[1])));
    }
  }

  function fillRdpForm(c) {
    if (!c) return;
    if (OS_CATALOG[c.os]) setRadio('rdp-os', c.os);
    if (PRESET_LABELS[c.preset]) setRadio('rdp-preset', c.preset);
    const set = (sel, value) => { const el = $(sel); if (el) el.value = value; };
    set('#rdp-project', c.project || '');
    set('#rdp-duration', ['60', '180', '330'].includes(String(c.duration)) ? String(c.duration) : '330');
    set('#rdp-username', c.username || '');
    set('#rdp-password', c.password || '');
    set('#rdp-wallpaper', c.wallpaper || '');
    set('#rdp-startup', c.startup || '');
    clearFormErrors('rdp');
    updateRdpSummary();
  }

  function fillVpsForm(c) {
    if (!c) return;
    const set = (sel, value) => { const el = $(sel); if (el) el.value = value; };
    set('#vps-project', c.project || '');
    set('#vps-duration', ['60', '180', '330'].includes(String(c.duration)) ? String(c.duration) : '330');
    set('#vps-username', c.username || '');
    set('#vps-password', c.password || '');
    set('#vps-startup', c.startup || '');
    clearFormErrors('vps');
    updateVpsSummary();
  }

  function reconnectFromRecord(rec) {
    if (!rec || !rec.inputs) {
      toast('Konfigurasi deploy ini tidak tersimpan di browser ini, jadi tidak bisa disambung ulang otomatis.', 'error');
      return;
    }
    const t = rec.ticket || null;
    if (rec.kind === 'vps') {
      fillVpsForm({
        project: rec.project || rec.inputs.project || '',
        duration: rec.duration || rec.inputs.duration || '330',
        username: (t && t.username) || rec.inputs.username || '',
        password: (t && t.password) || rec.inputs.password || '',
        startup: rec.inputs.startup || ''
      });
      go('#/vps');
      toast('Konfigurasi dimuat. Tekan Deploy VPS SSH untuk menyambung ulang.');
    } else {
      fillRdpForm({
        os: rec.os || rec.inputs.os || 'win2022',
        preset: rec.preset || rec.inputs.preset || 'standard',
        project: rec.project || rec.inputs.project || '',
        duration: rec.duration || rec.inputs.duration || '330',
        username: (t && t.username) || rec.inputs.username || '',
        password: (t && t.password) || rec.inputs.password || '',
        wallpaper: rec.inputs.wallpaper || '',
        startup: rec.inputs.startup || ''
      });
      go('#/rdp');
      toast('Konfigurasi dimuat. Tekan Deploy RDP untuk menyambung ulang.');
    }
  }

  /* ------------------------------------------------------------------------
     Profiles (saved locally, RDP form presets, no passwords)
     ------------------------------------------------------------------------ */

  function loadProfiles() {
    const arr = store.get(STORAGE.profiles, []);
    state.profiles = Array.isArray(arr) ? arr.filter((p) => p && typeof p === 'object' && p.name && p.id).slice(0, PROFILE_MAX) : [];
  }

  function saveProfiles() {
    state.profiles = state.profiles.slice(0, PROFILE_MAX);
    store.set(STORAGE.profiles, state.profiles);
  }

  function loadDeploys() {
    const arr = store.get(STORAGE.deploys, []);
    state.deploys = Array.isArray(arr) ? arr.filter((d) => d && typeof d === 'object' && d.runId).slice(0, 30) : [];
  }

  function refreshProfilePicker() {
    const sel = $('#rdp-profile');
    if (!sel) return;
    const prev = sel.value;
    clear(sel);
    sel.appendChild(h('option', { value: '' }, 'Tanpa profil'));
    for (const p of state.profiles) sel.appendChild(h('option', { value: p.id }, p.name));
    if (state.profiles.some((p) => p.id === prev)) sel.value = prev;
  }

  function applyProfile(id) {
    const p = state.profiles.find((x) => x.id === id);
    if (!p) return null;
    fillRdpForm({
      os: p.os, preset: p.preset, duration: p.duration, username: p.username,
      password: '', wallpaper: p.wallpaper, startup: p.startup
    });
    return p;
  }

  function onProfilePick(e) {
    const id = e.target.value;
    if (!id) return;
    const p = applyProfile(id);
    if (p) toast(`Profil "${p.name}" dimuat ke form. Password tidak disimpan di profil; isi ulang atau tekan Acak.`);
  }

  function saveProfileFromForm() {
    const nameInput = $('#rdp-profile-name');
    if (!nameInput) return;
    const name = (nameInput.value || '').trim();
    if (!name) {
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.focus();
      toast('Isi nama profil dulu, misalnya "coding-ubuntu".', 'error');
      return;
    }
    if (name.length > 30) {
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.focus();
      toast('Nama profil maksimal 30 karakter.', 'error');
      return;
    }
    const c = readRdpForm();
    const profile = {
      id: uid(), name, os: c.os, preset: c.preset, duration: c.duration,
      username: c.username, wallpaper: c.wallpaper, startup: c.startup,
      savedAt: new Date().toISOString()
    };
    const existing = state.profiles.findIndex((p) => String(p.name).toLowerCase() === name.toLowerCase());
    if (existing >= 0) {
      profile.id = state.profiles[existing].id;
      state.profiles[existing] = profile;
      toast(`Profil "${name}" diperbarui.`);
    } else {
      if (state.profiles.length >= PROFILE_MAX) {
        toast(`Maksimal ${PROFILE_MAX} profil. Hapus salah satu di halaman Profil Dev.`, 'error');
        return;
      }
      state.profiles.unshift(profile);
      toast(`Profil "${name}" disimpan di browser ini.`);
    }
    saveProfiles();
    refreshProfilePicker();
    const sel = $('#rdp-profile');
    if (sel) sel.value = profile.id;
    nameInput.value = '';
    nameInput.removeAttribute('aria-invalid');
    renderProfilesView();
  }

  function renderProfilesView() {
    const box = $('#profiles-list');
    if (!box) return;
    clear(box);
    if (!state.profiles.length) {
      box.appendChild(stateBlock('Belum ada profil tersimpan',
        'Buka form RDP, isi konfigurasi favoritmu, lalu simpan lewat bagian "Profil Dev" di bawah form. Password tidak ikut disimpan.',
        h('a', { class: 'btn btn-sm btn-primary', href: '#/rdp' }, 'Buka form RDP')));
      return;
    }
    for (const p of state.profiles) {
      const applyBtn = h('button', {
        class: 'btn btn-sm btn-primary', type: 'button',
        onclick: () => {
          applyProfile(p.id);
          const sel = $('#rdp-profile');
          if (sel) sel.value = p.id;
          go('#/rdp');
          toast(`Profil "${p.name}" dimuat ke form RDP.`);
        }
      }, 'Pakai di form RDP');
      const delBtn = h('button', { class: 'btn btn-sm', type: 'button' }, 'Hapus');
      delBtn.addEventListener('click', () => armConfirm(delBtn, 'Yakin hapus?', () => {
        state.profiles = state.profiles.filter((x) => x.id !== p.id);
        saveProfiles();
        refreshProfilePicker();
        renderProfilesView();
        toast(`Profil "${p.name}" dihapus.`);
      }));
      const meta = [
        osLabelOf(p.os),
        'preset ' + (PRESET_LABELS[p.preset] || p.preset || '-'),
        durationLabel(p.duration),
        'user ' + (p.username || '-'),
        'wallpaper ' + (p.wallpaper ? 'ada' : 'tidak'),
        'startup ' + (String(p.startup || '').trim() ? 'ada' : 'tidak')
      ].join(' • ');
      box.appendChild(h('article', { class: 'profile-card' },
        h('div', {}, h('h3', {}, p.name), h('p', { class: 'profile-meta' }, meta)),
        h('div', { class: 'profile-actions' }, applyBtn, delBtn)
      ));
    }
  }


  /* ------------------------------------------------------------------------
     Quota estimate (this calendar month, from runs in the runtime repo)
     ------------------------------------------------------------------------ */

  function quotaStats() {
    let weighted = 0;
    let baseMinutes = 0;
    let windowsRuns = 0;
    let otherRuns = 0;
    for (const run of state.quotaRuns) {
      let minutes = 0;
      if (run.run_started_at) {
        const startMs = Date.parse(run.run_started_at);
        const endMs = run.status === 'completed' ? Date.parse(run.updated_at || '') || Date.now() : Date.now();
        if (Number.isFinite(startMs) && Number.isFinite(endMs)) minutes = Math.max(0, (endMs - startMs) / 60000);
      }
      const isWin = workflowKeyFromPath(run.path) === 'rdp-windows.yml';
      const weight = isWin ? 2 : 1;
      if (isWin) windowsRuns++; else otherRuns++;
      baseMinutes += minutes;
      weighted += minutes * weight;
    }
    return {
      weighted,
      baseMinutes,
      windowsRuns,
      otherRuns,
      sessions: state.quotaRuns.length,
      remaining: QUOTA_LIMIT - weighted,
      pct: Math.min(100, (weighted / QUOTA_LIMIT) * 100)
    };
  }

  async function refreshQuota(force = false) {
    if (!state.auth) return;
    if (!force && Date.now() - state.quotaFetchedAt < 60000) {
      renderHomeQuota();
      renderQuotaView();
      return;
    }
    const req = ++state.quotaReq;
    if (!state.quotaFetchedAt) {
      renderHomeQuota();
      renderQuotaView();
    }
    const full = repoFull();
    const now = new Date();
    const startMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const nextMs = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
    const all = [];
    try {
      for (let page = 1; page <= 3; page++) {
        const data = await api(`/repos/${full}/actions/runs?per_page=100&page=${page}`);
        if (!state.auth || req !== state.quotaReq) return;
        const runs = (data && data.workflow_runs) || [];
        all.push(...runs);
        if (runs.length < 100) break;
      }
      state.quotaRuns = all.filter((r) => {
        const t = Date.parse(r.created_at || '');
        return Number.isFinite(t) && t >= startMs && t < nextMs;
      });
      state.quotaError = null;
      state.quotaFetchedAt = Date.now();
    } catch (e) {
      if (!state.auth || req !== state.quotaReq) return;
      state.quotaError = e.status === 404 ? 'Repo runtime belum ada, jadi belum ada pemakaian Actions yang tercatat.' : e.message;
      state.quotaFetchedAt = Date.now();
    }
    renderHomeQuota();
    renderQuotaView();
    renderSettingsToken();
  }

  function quotaMeter(stats) {
    const pctText = Math.round(stats.pct) + '%';
    const cls = stats.weighted >= QUOTA_LIMIT ? ' meter-over' : stats.weighted >= QUOTA_LIMIT * 0.75 ? ' meter-warn' : '';
    return h('div', {},
      h('div', { class: 'meter', role: 'img', 'aria-label': `Terpakai sekitar ${Math.round(stats.weighted)} dari ${QUOTA_LIMIT} menit setara (${pctText})` },
        h('div', { class: 'meter-fill' + cls, style: { width: Math.max(0, Math.min(100, stats.pct)) + '%' } })
      ),
      h('div', { class: 'meter-labels' },
        h('span', {}, `Terpakai ± ${Math.round(stats.weighted).toLocaleString('id-ID')} menit setara`),
        h('span', {}, `${pctText} dari ${QUOTA_LIMIT.toLocaleString('id-ID')} menit`)
      )
    );
  }

  function quotaWarning(stats) {
    if (stats.weighted >= QUOTA_LIMIT) {
      return h('div', { class: 'alert quota-warning', role: 'status' },
        'Estimasi kuota gratis bulan ini sudah habis atau terlampaui. Deploy baru bisa tertahan, dan GitHub dapat menagihkan pemakaian tambahan sesuai kebijakan mereka.');
    }
    if (stats.weighted >= QUOTA_LIMIT * 0.8) {
      return h('div', { class: 'alert quota-warning', role: 'status' },
        'Estimasi kuota gratis bulan ini sudah di atas 80%. Kurangi durasi sesi, hentikan sesi lebih awal, atau tunggu bulan berikutnya.');
    }
    return null;
  }

  const QUOTA_NOTE = 'Estimasi dihitung dari durasi run di repo runtime yang dibuat bulan ini (zona waktu perangkatmu), dikali 2 untuk workflow rdp-windows.yml dan 1 untuk workflow lain. Waktu antre, pembulatan per job, dan penyimpanan tidak dihitung. Kuota 2.000 menit adalah jatah gratis GitHub untuk repo private; repo publik tidak memotong kuota ini. Angka resmi ada di GitHub Settings → Billing and plans.';

  function renderHomeQuota() {
    const box = $('#home-quota');
    if (!box) return;
    clear(box);
    if (!state.auth) return;
    if (!state.quotaFetchedAt && !state.quotaError) {
      box.appendChild(loadingBlock('Menghitung estimasi kuota bulan ini…'));
      return;
    }
    if (state.quotaError && !state.quotaFetchedAt) {
      box.appendChild(stateBlock('Kuota belum bisa dihitung', state.quotaError,
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => refreshQuota(true) }, 'Coba lagi')));
      return;
    }
    const s = quotaStats();
    box.appendChild(quotaMeter(s));
    const warn = quotaWarning(s);
    if (warn) box.appendChild(warn);
    box.appendChild(h('p', { class: 'quota-note' },
      `${s.sessions} run bulan ini: ${s.windowsRuns} Windows (dihitung 2x) dan ${s.otherRuns} Linux/SSH/lainnya (1x).` + (state.quotaError ? ' Pembaruan terakhir gagal: ' + state.quotaError : '')));
  }

  function renderQuotaView() {
    const box = $('#quota-content');
    if (!box) return;
    clear(box);
    if (!state.auth) return;
    if (!state.quotaFetchedAt && !state.quotaError) {
      box.appendChild(loadingBlock('Menghitung estimasi kuota bulan ini…'));
      return;
    }
    if (state.quotaError && !state.quotaFetchedAt) {
      box.appendChild(stateBlock('Kuota belum bisa dihitung', state.quotaError,
        h('button', { class: 'btn btn-sm', type: 'button', onclick: () => refreshQuota(true) }, 'Coba lagi')));
      return;
    }
    const s = quotaStats();
    const fmt = (n) => Math.round(n).toLocaleString('id-ID');
    box.appendChild(quotaMeter(s));
    const warn = quotaWarning(s);
    if (warn) box.appendChild(warn);
    box.appendChild(h('div', { class: 'quota-grid' },
      h('div', { class: 'quota-cell' }, h('strong', {}, fmt(Math.max(0, s.weighted))), h('span', {}, 'menit setara terpakai')),
      h('div', { class: 'quota-cell' }, h('strong', {}, s.remaining >= 0 ? fmt(s.remaining) : '-' + fmt(Math.abs(s.remaining))), h('span', {}, s.remaining >= 0 ? 'perkiraan sisa menit' : 'menit setara melewati batas')),
      h('div', { class: 'quota-cell' }, h('strong', {}, fmt(s.sessions)), h('span', {}, 'run bulan ini')),
      h('div', { class: 'quota-cell' }, h('strong', {}, fmt(s.windowsRuns)), h('span', {}, 'run Windows (2x)')),
      h('div', { class: 'quota-cell' }, h('strong', {}, fmt(s.otherRuns)), h('span', {}, 'run Linux/SSH/lainnya (1x)'))
    ));
    box.appendChild(h('p', { class: 'quota-note' }, QUOTA_NOTE));
    if (state.quotaError) {
      box.appendChild(h('p', { class: 'quota-note' }, 'Pembaruan terakhir gagal: ' + state.quotaError + ' (menampilkan data terakhir yang berhasil dimuat).'));
    }
  }

  /* ------------------------------------------------------------------------
     Settings actions & logout
     ------------------------------------------------------------------------ */

  function resetRepoScopedState() {
    state.repoState = null;
    state.runs = [];
    state.runsFetchedAt = 0;
    state.runsError = null;
    state.tickets.clear();
    state.ticketMiss.clear();
    state.quotaRuns = [];
    state.quotaFetchedAt = 0;
    state.quotaError = null;
    renderActiveSections();
    renderHistory();
    renderHomeQuota();
    renderQuotaView();
    renderSetupCard();
  }

  function saveRepoName() {
    const input = $('#settings-repo');
    if (!input) return;
    const name = (input.value || '').trim();
    if (name === state.repo) {
      input.value = name;
      toast('Nama repo tidak berubah.');
      return;
    }
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || name === '.' || name === '..') {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      toast('Nama repo hanya boleh berisi huruf, angka, titik, garis bawah, atau strip (1 sampai 100 karakter).', 'error');
      return;
    }
    input.removeAttribute('aria-invalid');
    state.repo = name;
    store.set(STORAGE.repo, name);
    resetRepoScopedState();
    updateRepoChips();
    renderSettings();
    toast(`Repo runtime diubah ke ${repoFull()}.`);
    refreshRepoStatus(true);
    refreshRuns(true);
    refreshQuota(true);
  }

  function logout() {
    state.auth = null;
    store.del(STORAGE.auth);
    for (const d of state.runningDeploys) { d.stopped = true; if (d.state === 'running') d.state = 'failed'; }
    state.runningDeploys.clear();
    state.watchers.clear();
    state.modalWatcher = null;
    const dm = $('#deploy-modal');
    if (dm && !dm.classList.contains('hidden')) hideBackdrop(dm);
    closeConnectModal();
    state.runs = [];
    state.runsFetchedAt = 0;
    state.runsError = null;
    state.tickets.clear();
    state.ticketMiss.clear();
    state.quotaRuns = [];
    state.quotaFetchedAt = 0;
    state.quotaError = null;
    state.repoState = null;
    state.rateLimit = null;
    state.setupBusy = false;
    state.setupError = null;
    state.runsBusy = false;
    exitApp();
    toast('Token dihapus dari browser ini. Profil dan riwayat konfigurasi lokal tetap tersimpan.');
  }

  /* ------------------------------------------------------------------------
     Countdown ticking
     ------------------------------------------------------------------------ */

  let expiryRefreshTimer = null;

  function tickCountdowns() {
    const now = Date.now();
    let newlyExpired = false;
    $$('[data-expires]').forEach((node) => {
      const end = Number(node.dataset.expires) || 0;
      if (!end) return;
      const left = end - now;
      if (left <= 0) {
        if (node.dataset.expiredFlag !== '1') { node.dataset.expiredFlag = '1'; newlyExpired = true; }
        node.textContent = 'berakhir';
        const card = node.closest('.ticket');
        const stamp = card ? card.querySelector('[data-live-stamp]') : null;
        if (stamp) {
          stamp.textContent = 'BERAKHIR';
          stamp.classList.remove('stamp-live');
          stamp.classList.add('stamp-end');
          delete stamp.dataset.liveStamp;
        }
      } else {
        const total = Math.floor(left / 1000);
        const hh = Math.floor(total / 3600);
        const mm = Math.floor((total % 3600) / 60);
        const ss = total % 60;
        node.textContent = 'sisa ' + [hh, mm, ss].map((x) => String(x).padStart(2, '0')).join(':');
      }
    });
    if (newlyExpired && state.auth) {
      clearTimeout(expiryRefreshTimer);
      expiryRefreshTimer = setTimeout(() => {
        if (!state.auth) return;
        refreshRuns(true);
        refreshQuota(true);
      }, 1200);
    }
  }

  /* ------------------------------------------------------------------------
     Router: landing <-> app, hash routes
     ------------------------------------------------------------------------ */

  function currentRouteFromHash() {
    const m = /^#\/([a-z]+)/.exec(location.hash || '');
    return m && ROUTES.includes(m[1]) ? m[1] : null;
  }

  function go(hash) {
    if (location.hash === hash) handleRoute();
    else location.hash = hash;
  }

  function updateHomeName() {
    const el = $('#home-name');
    if (!el || !state.auth) return;
    el.textContent = state.auth.name || state.auth.login;
  }

  function handleRoute() {
    if (!state.auth) return;
    const route = currentRouteFromHash() || 'beranda';
    state.route = route;
    $$('.view').forEach((v) => v.classList.toggle('hidden', v.dataset.view !== route));
    $$('.app-nav a').forEach((a) => {
      const on = a.dataset.route === route;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const view = $(`#view-${route}`);
    if (view) { try { view.focus({ preventScroll: true }); } catch (e) { view.focus(); } }
    window.scrollTo({ top: 0, behavior: 'auto' });

    if (route === 'beranda') {
      updateHomeName();
      renderSetupCard();
      renderActiveSections();
      renderHomeQuota();
      refreshRepoStatus(false);
      refreshRuns(false);
      refreshQuota(false);
    } else if (route === 'riwayat') {
      refreshRuns(false);
      renderHistory();
    } else if (route === 'kuota') {
      refreshQuota(false);
      renderQuotaView();
    } else if (route === 'setelan') {
      renderSettings();
      refreshRepoStatus(false);
    } else if (route === 'profil') {
      renderProfilesView();
    } else if (route === 'rdp') {
      updateRdpSummary();
      refreshProfilePicker();
    } else if (route === 'vps') {
      updateVpsSummary();
    }
  }

  function enterApp() {
    document.body.classList.add('is-app');
    const landing = $('#landing');
    if (landing) landing.classList.add('hidden');
    const app = $('#app');
    if (app) app.classList.remove('hidden');
    const connectTop = $('#open-connect-top');
    if (connectTop) connectTop.classList.add('hidden');
    const brand = $('#brand-home');
    if (brand) brand.setAttribute('href', '#/beranda');
    updateRepoChips();
    updateHomeName();
    refreshProfilePicker();
    renderProfilesView();
    renderSettings();
    if (!currentRouteFromHash()) {
      history.replaceState(null, '', location.pathname + location.search + '#/beranda');
    }
    handleRoute();
  }

  function exitApp() {
    document.body.classList.remove('is-app');
    const landing = $('#landing');
    if (landing) landing.classList.remove('hidden');
    const app = $('#app');
    if (app) app.classList.add('hidden');
    const connectTop = $('#open-connect-top');
    if (connectTop) connectTop.classList.remove('hidden');
    const brand = $('#brand-home');
    if (brand) brand.setAttribute('href', '#atas');
    $$('.app-nav a').forEach((a) => { a.classList.remove('active'); a.removeAttribute('aria-current'); });
    $$('.view').forEach((v) => v.classList.add('hidden'));
    ['#home-setup', '#home-active', '#home-quota', '#history-list', '#quota-content', '#profiles-list'].forEach((sel) => { const el = $(sel); if (el) clear(el); });
    state.route = 'beranda';
    if (currentRouteFromHash()) history.replaceState(null, '', location.pathname + location.search);
    updateRepoChips();
    renderSettingsToken();
  }

  async function refreshUser() {
    if (!state.auth) return;
    try {
      const data = await api('/user');
      if (!state.auth) return;
      state.auth.login = data.login;
      state.auth.name = data.name || data.login;
      state.auth.avatarUrl = data.avatar_url || state.auth.avatarUrl;
      store.set(STORAGE.auth, state.auth);
      updateRepoChips();
      updateHomeName();
      renderSettingsToken();
    } catch (e) {
      /* 401 is handled inside api() via sessionExpired() */
    }
  }

  function autoRefresh() {
    if (!state.auth || document.visibilityState !== 'visible') return;
    if (state.route === 'beranda' || state.route === 'riwayat') refreshRuns(false);
    if (state.route === 'beranda' && state.repoState && Date.now() - state.repoState.checkedAt > 120000) refreshRepoStatus(false);
    if (state.route === 'kuota' && Date.now() - state.quotaFetchedAt > 60000) refreshQuota(false);
  }

  /* ------------------------------------------------------------------------
     Event wiring & boot
     ------------------------------------------------------------------------ */

  function onRdpFormChange(e) {
    if (e.target && e.target.removeAttribute) e.target.removeAttribute('aria-invalid');
    hideFormAlert('rdp');
    updateRdpSummary();
  }

  function onVpsFormChange(e) {
    if (e.target && e.target.removeAttribute) e.target.removeAttribute('aria-invalid');
    hideFormAlert('vps');
    updateVpsSummary();
  }

  function bindEvents() {
    ['#open-connect-top', '#hero-connect', '#cta-connect'].forEach((sel) => {
      const b = $(sel);
      if (b) b.addEventListener('click', openConnectModal);
    });

    const ticker = $('#ticker');
    const tickerToggle = $('#ticker-toggle');
    if (ticker && tickerToggle) {
      tickerToggle.addEventListener('click', () => {
        const paused = ticker.classList.toggle('is-paused');
        tickerToggle.setAttribute('aria-pressed', paused ? 'true' : 'false');
        tickerToggle.textContent = paused ? 'Lanjut' : 'Jeda';
      });
    }

    const connectForm = $('#connect-form');
    if (connectForm) connectForm.addEventListener('submit', handleConnectSubmit);
    const connectClose = $('#connect-close');
    if (connectClose) connectClose.addEventListener('click', closeConnectModal);
    const connectModal = $('#connect-modal');
    if (connectModal) connectModal.addEventListener('click', (e) => { if (e.target === connectModal) closeConnectModal(); });
    const tokenToggle = $('#token-toggle');
    if (tokenToggle) {
      tokenToggle.addEventListener('click', () => {
        const input = $('#token-input');
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        tokenToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
        tokenToggle.textContent = show ? 'Sembunyikan' : 'Tampilkan';
      });
    }
    const tokenInput = $('#token-input');
    if (tokenInput) {
      tokenInput.addEventListener('input', (e) => {
        e.target.removeAttribute('aria-invalid');
        clearConnectError();
      });
    }

    const deployClose = $('#deploy-close');
    if (deployClose) deployClose.addEventListener('click', closeDeployModal);
    const deployModal = $('#deploy-modal');
    if (deployModal) deployModal.addEventListener('click', (e) => { if (e.target === deployModal) closeDeployModal(); });
    document.addEventListener('keydown', onGlobalKeydown);
    window.addEventListener('hashchange', handleRoute);

    const logoutTop = $('#logout-top');
    if (logoutTop) logoutTop.addEventListener('click', () => armConfirm(logoutTop, 'Yakin keluar?', logout));
    const settingsLogout = $('#settings-logout');
    if (settingsLogout) settingsLogout.addEventListener('click', () => armConfirm(settingsLogout, 'Yakin putuskan dan hapus token?', logout));

    const homeRefresh = $('#home-active-refresh');
    if (homeRefresh) homeRefresh.addEventListener('click', () => refreshRuns(true));
    const historyRefresh = $('#history-refresh');
    if (historyRefresh) historyRefresh.addEventListener('click', () => refreshRuns(true));
    const quotaRefresh = $('#quota-refresh');
    if (quotaRefresh) quotaRefresh.addEventListener('click', () => refreshQuota(true));

    const saveRepo = $('#settings-save-repo');
    if (saveRepo) saveRepo.addEventListener('click', saveRepoName);
    const repoInput = $('#settings-repo');
    if (repoInput) {
      repoInput.addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
      repoInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveRepoName(); } });
    }
    const syncBtn = $('#settings-sync');
    if (syncBtn) syncBtn.addEventListener('click', () => runSetupFlow({ force: true }));

    const rdpForm = $('#rdp-form');
    if (rdpForm) {
      rdpForm.addEventListener('input', onRdpFormChange);
      rdpForm.addEventListener('change', onRdpFormChange);
      rdpForm.addEventListener('submit', (e) => e.preventDefault());
    }
    const rdpGen = $('#rdp-genpass');
    if (rdpGen) {
      rdpGen.addEventListener('click', () => {
        const pw = generatePassword(val('#rdp-username').trim());
        const input = $('#rdp-password');
        if (!input) return;
        input.value = pw;
        input.removeAttribute('aria-invalid');
        hideFormAlert('rdp');
        toast('Password acak dibuat: 18 karakter dengan huruf besar, huruf kecil, angka, dan simbol.');
      });
    }
    const rdpDeploy = $('#rdp-deploy');
    if (rdpDeploy) rdpDeploy.addEventListener('click', deployRdp);
    const rdpProfile = $('#rdp-profile');
    if (rdpProfile) rdpProfile.addEventListener('change', onProfilePick);
    const rdpProfileSave = $('#rdp-profile-save');
    if (rdpProfileSave) rdpProfileSave.addEventListener('click', saveProfileFromForm);
    const rdpProfileName = $('#rdp-profile-name');
    if (rdpProfileName) {
      rdpProfileName.addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
      rdpProfileName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveProfileFromForm(); } });
    }

    const vpsForm = $('#vps-form');
    if (vpsForm) {
      vpsForm.addEventListener('input', onVpsFormChange);
      vpsForm.addEventListener('change', onVpsFormChange);
      vpsForm.addEventListener('submit', (e) => e.preventDefault());
    }
    const vpsGen = $('#vps-genpass');
    if (vpsGen) {
      vpsGen.addEventListener('click', () => {
        const input = $('#vps-password');
        if (!input) return;
        input.value = generatePassword(val('#vps-username').trim());
        input.removeAttribute('aria-invalid');
        hideFormAlert('vps');
        toast('Password acak dibuat: 18 karakter dengan huruf besar, huruf kecil, angka, dan simbol.');
      });
    }
    const vpsDeploy = $('#vps-deploy');
    if (vpsDeploy) vpsDeploy.addEventListener('click', deployVps);
  }

  function init() {
    const savedAuth = store.get(STORAGE.auth, null);
    if (savedAuth && typeof savedAuth === 'object' && typeof savedAuth.token === 'string' && savedAuth.token && typeof savedAuth.login === 'string' && savedAuth.login) {
      state.auth = {
        token: savedAuth.token,
        login: savedAuth.login,
        name: savedAuth.name || savedAuth.login,
        avatarUrl: savedAuth.avatarUrl || '',
        scopes: Array.isArray(savedAuth.scopes) ? savedAuth.scopes : [],
        fineGrained: !!savedAuth.fineGrained,
        connectedAt: savedAuth.connectedAt || ''
      };
    }
    const savedRepo = store.get(STORAGE.repo, DEFAULT_REPO);
    if (typeof savedRepo === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(savedRepo) && savedRepo !== '.' && savedRepo !== '..') state.repo = savedRepo;
    loadProfiles();
    loadDeploys();

    bindEvents();

    if (state.auth) {
      enterApp();
      refreshUser();
    } else {
      exitApp();
    }

    setInterval(tickCountdowns, 1000);
    setInterval(autoRefresh, 30000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
