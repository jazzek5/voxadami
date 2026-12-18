// =====================================================
// VOX Adami — Główna logika aplikacji (PWA)
// =====================================================

const CONFIG = {
  // Stały punkt startowy talii — identyczny dla wszystkich użytkowników
  epochDateUTC: Date.UTC(2026, 0, 1),
  deckSeedBase: 20260417,

  // Wklej tutaj adres URL wdrożonego Google Apps Script (Web App),
  // aby włączyć synchronizację kont (nick + PIN) i wysyłanie propozycji cytatów.
  // Gdy pole jest puste, aplikacja działa w 100% lokalnie (offline).
  apiUrl: 'https://script.google.com/macros/s/AKfycbzhoreoLNeI84foDVlmHrQMChsQ-2DDr2kmlDJvQM8vQ8rdMOMaD79wAWuPHL2uvCVx/exec'
};

// =====================================================
// Inicjalizacja bazy cytatów (z quotes.js)
// =====================================================
const ALL_TAGS = window.VOX_ALL_TAGS || ['Neurologia', 'Humor', 'Filozofia', 'Oddział', 'Relacje'];
const RAW_QUOTES = window.VOX_RAW_QUOTES || [];
const QUOTES = RAW_QUOTES.map(([text, tag], i) => ({ index: i, text, tag }));
const MONTHS_PL = [
  'Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec',
  'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'
];

// Klucze localStorage
const KEYS = {
  session: 'voxAdami_session',           // { nickKey, displayName, pinHash }
  theme: 'voxAdami_theme',               // 'light' | 'dark'
  archive: 'voxAdami_archive',           // [{ date, index, text, tag }]
  favorites: 'voxAdami_favorites',       // [index, ...] (w kolejności dodawania)
  streak: 'voxAdami_streak',             // { count, lastDate }
  revealedDate: 'voxAdami_revealedDate', // 'YYYY-MM-DD'
  pendingProposals: 'voxAdami_pendingProposals',
  updatedAt: 'voxAdami_updatedAt'
};

// =====================================================
// Stan aplikacji
// =====================================================
let currentTab = 'today';
let todayDateKey = '';
let todayQuote = QUOTES[0] || { index: 0, text: 'Brak cytatów w bazie.', tag: 'Filozofia' };
let archiveFilter = 'all';
let favSort = 'newest';
let proposeSelectedTag = ALL_TAGS[0];
let toastTimer = null;
let syncTimer = null;
let deferredInstallPrompt = null;
let syncStatus = CONFIG.apiUrl ? 'synced' : 'local'; // 'local' | 'syncing' | 'synced' | 'error'

const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// =====================================================
// Deterministyczna talia bez powtórek (Mulberry32 + Fisher-Yates)
// =====================================================
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getShuffledDeck(length, seed) {
  const deck = Array.from({ length }, (_, i) => i);
  const rand = mulberry32(seed);
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function getQuoteForDateKey(dateKey) {
  const n = QUOTES.length;
  if (!n) return { index: 0, text: 'Brak cytatów w bazie.', tag: 'Filozofia' };

  const [y, m, d] = dateKey.split('-').map(Number);
  const dateUTC = Date.UTC(y, m - 1, d);
  const dayNumber = Math.floor((dateUTC - CONFIG.epochDateUTC) / 86400000);

  const cycle = Math.floor(dayNumber / n);
  const pos = ((dayNumber % n) + n) % n;
  const seed = (CONFIG.deckSeedBase + Math.imul(cycle, 2654435761)) >>> 0;
  const deck = getShuffledDeck(n, seed);
  return QUOTES[deck[pos]];
}

// =====================================================
// Narzędzia daty, storage i bezpieczeństwa
// =====================================================
function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateLong(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const formatted = new Intl.DateTimeFormat('pl-PL', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  }).format(dateObj);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function getCurrentMonthName() {
  return MONTHS_PL[new Date().getMonth()];
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

function escapeHTML(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function pluralHasla(n) {
  if (n === 1) return 'hasło';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return 'hasła';
  return 'haseł';
}

function haptic(ms = 14) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {}
}

function debounce(fn, wait = 120) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

// =====================================================
// Hashowanie PIN-u (SHA-256 z bezpiecznym fallbackiem)
// =====================================================
function normalizeNickKey(nick) {
  return nick.trim().toLowerCase().replace(/\s+/g, ' ');
}

function fallbackHash(input) {
  // Prosty deterministyczny hash dla środowisk bez Web Crypto (np. HTTP lokalny)
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

async function hashPin(nickKey, pin) {
  const payload = `vox-adami-v1::${nickKey}::${pin}`;
  if (window.crypto && window.crypto.subtle && window.TextEncoder) {
    try {
      const buf = new TextEncoder().encode(payload);
      const digest = await window.crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {}
  }
  return fallbackHash(payload);
}

// =====================================================
// Toast, Schowek, Udostępnianie
// =====================================================
function showToast(msg) {
  const el = document.getElementById('toast');
  const txt = document.getElementById('toastText');
  if (!el || !txt) return;
  txt.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

async function copyText(text, successMsg = 'Skopiowano do schowka!') {
  haptic(10);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
      return;
    } catch {}
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast(successMsg);
  } catch {
    showToast('Nie udało się skopiować tekstu');
  }
}

function shareQuote(text) {
  haptic(10);
  const full = `${text}\n— VOX Adami`;
  if (navigator.share) {
    navigator.share({ title: 'VOX Adami', text: full }).catch(() => {});
  } else {
    copyText(full);
  }
}

function shareApp() {
  haptic(10);
  const url = window.location.href.split('#')[0];
  const msg = 'Sprawdź aplikację VOX Adami — codzienne hasło z cytatów Adama!';
  if (navigator.share) {
    navigator.share({ title: 'VOX Adami', text: msg, url }).catch(() => {});
  } else {
    copyText(`${msg}\n${url}`, 'Skopiowano link do aplikacji!');
  }
}

// =====================================================
// Efekty cząsteczek (Sparkles)
// =====================================================
function spawnSparkles(x, y, color = '#e8c78a', count = 14) {
  if (prefersReducedMotion) return;
  const palette = [color, '#a5b4fc', '#f6e0b3', '#ffffff'];
  for (let i = 0; i < count; i++) {
    const dot = document.createElement('span');
    dot.className = 'sparkle-particle';
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
    const dist = 36 + Math.random() * 68;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist;
    dot.style.left = `${x}px`;
    dot.style.top = `${y}px`;
    dot.style.setProperty('--dx', `${dx.toFixed(1)}px`);
    dot.style.setProperty('--dy', `${dy.toFixed(1)}px`);
    dot.style.setProperty('--p-color', palette[i % palette.length]);
    document.body.appendChild(dot);
    setTimeout(() => dot.remove(), 780);
  }
}

// =====================================================
// Stan użytkownika, Archiwum, Ulubione, Seria
// =====================================================
function getSession() {
  return loadJSON(KEYS.session, null);
}

function getArchive() {
  const raw = loadJSON(KEYS.archive, []);
  return Array.isArray(raw) ? raw : [];
}

function getFavorites() {
  const raw = loadJSON(KEYS.favorites, []);
  return Array.isArray(raw) ? raw : [];
}

function getLocalUserState() {
  return {
    theme: localStorage.getItem(KEYS.theme) === 'light' ? 'light' : 'dark',
    archive: getArchive(),
    favorites: getFavorites(),
    streak: loadJSON(KEYS.streak, { count: 1, lastDate: todayDateKey }),
    revealedDate: localStorage.getItem(KEYS.revealedDate) || '',
    updatedAt: localStorage.getItem(KEYS.updatedAt) || new Date().toISOString()
  };
}

function mergeUserState(remote) {
  if (!remote || typeof remote !== 'object') return false;
  let changed = false;

  // Archiwum: unia wpisów po dacie
  if (Array.isArray(remote.archive)) {
    const map = new Map();
    for (const item of getArchive()) {
      if (item && item.date && Number.isInteger(item.index)) map.set(item.date, item);
    }
    for (const item of remote.archive) {
      if (item && item.date && Number.isInteger(item.index) && QUOTES[item.index]) {
        if (!map.has(item.date)) {
          const q = QUOTES[item.index];
          map.set(item.date, { date: item.date, index: q.index, text: q.text, tag: q.tag });
          changed = true;
        }
      }
    }
    const mergedArchive = Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
    saveJSON(KEYS.archive, mergedArchive);
  }

  // Ulubione: jeśli chmura ma nowszy znacznik czasu, preferujemy kolejność z chmury, inaczej unia
  const localUpdated = localStorage.getItem(KEYS.updatedAt) || '';
  const remoteUpdated = typeof remote.updatedAt === 'string' ? remote.updatedAt : '';
  const remoteNewer = remoteUpdated && remoteUpdated > localUpdated;

  if (Array.isArray(remote.favorites)) {
    const validRemote = remote.favorites.filter((idx) => Number.isInteger(idx) && QUOTES[idx]);
    if (remoteNewer) {
      saveJSON(KEYS.favorites, Array.from(new Set(validRemote)));
      changed = true;
    } else {
      const mergedFavs = Array.from(new Set([...getFavorites(), ...validRemote]));
      saveJSON(KEYS.favorites, mergedFavs);
    }
  }

  // Motyw: jeśli chmura jest nowsza, zastosuj motyw z chmury
  if (remoteNewer && (remote.theme === 'light' || remote.theme === 'dark')) {
    localStorage.setItem(KEYS.theme, remote.theme);
    applyTheme(remote.theme === 'light', false);
    changed = true;
  }

  // Seria dni: zachowaj wyższą serię lub nowszą datę
  if (remote.streak && typeof remote.streak === 'object') {
    const localStreak = loadJSON(KEYS.streak, { count: 0, lastDate: '' });
    const rc = Number(remote.streak.count) || 0;
    const lc = Number(localStreak.count) || 0;
    const bestDate = (remote.streak.lastDate || '') > (localStreak.lastDate || '')
      ? remote.streak.lastDate
      : localStreak.lastDate;
    saveJSON(KEYS.streak, { count: Math.max(rc, lc, 1), lastDate: bestDate || todayDateKey });
    changed = true;
  }

  // Odkryte dzisiaj hasło
  if (remote.revealedDate === todayDateKey) {
    localStorage.setItem(KEYS.revealedDate, todayDateKey);
    changed = true;
  }

  if (remoteUpdated && remoteUpdated > localUpdated) {
    localStorage.setItem(KEYS.updatedAt, remoteUpdated);
  }
  return changed;
}

function touchUpdatedAt() {
  localStorage.setItem(KEYS.updatedAt, new Date().toISOString());
}

// =====================================================
// Synchronizacja z Google Apps Script
// =====================================================
function setSyncStatus(status) {
  syncStatus = status;
  const dot = document.getElementById('syncDot');
  const text = document.getElementById('syncStatusText');
  if (!dot || !text) return;

  dot.classList.remove('synced', 'syncing', 'error');
  if (!CONFIG.apiUrl) {
    text.textContent = 'Tryb lokalny (brak API)';
    return;
  }
  if (status === 'syncing') {
    dot.classList.add('syncing');
    text.textContent = 'Synchronizuję…';
  } else if (status === 'synced') {
    dot.classList.add('synced');
    text.textContent = 'Synchronizacja aktywna';
  } else if (status === 'error') {
    dot.classList.add('error');
    text.textContent = 'Offline — zapisano lokalnie';
  } else {
    text.textContent = 'Tryb lokalny';
  }
}

async function apiPost(payload) {
  if (!CONFIG.apiUrl) return { ok: false, reason: 'NO_API' };
  const res = await fetch(CONFIG.apiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function scheduleSync() {
  touchUpdatedAt();
  if (!CONFIG.apiUrl || !getSession()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncToCloud();
  }, 800);
}

async function syncToCloud() {
  const session = getSession();
  if (!CONFIG.apiUrl || !session) return;

  setSyncStatus('syncing');
  try {
    const resp = await apiPost({
      action: 'sync',
      nick: session.displayName,
      pinHash: session.pinHash,
      state: getLocalUserState()
    });
    if (resp && resp.ok) {
      setSyncStatus('synced');
    } else {
      console.warn('VOX Adami sync error:', resp);
      setSyncStatus('error');
    }
  } catch (err) {
    console.warn('VOX Adami sync error:', err);
    setSyncStatus('error');
  }
}

async function pullFromCloud() {
  const session = getSession();
  if (!CONFIG.apiUrl || !session) return;

  setSyncStatus('syncing');
  try {
    const resp = await apiPost({
      action: 'auth',
      nick: session.displayName,
      pinHash: session.pinHash
    });
    if (resp && resp.ok) {
      if (resp.state) {
        mergeUserState(resp.state);
        renderToday();
        if (currentTab === 'archive') renderArchive();
        if (currentTab === 'favorites') renderFavorites();
        if (currentTab === 'profile') renderProfile();
      }
      setSyncStatus('synced');
    } else if (resp && resp.error === 'INVALID_PIN') {
      // PIN został zmieniony lub jest niezgodny — wyloguj dla bezpieczeństwa
      localStorage.removeItem(KEYS.session);
      openAuthModal('Sesja wygasła. Wpisz swój nick i poprawny PIN.');
      setSyncStatus('error');
    } else {
      console.warn('VOX Adami sync error:', resp);
      setSyncStatus('error');
    }
  } catch (err) {
    console.warn('VOX Adami sync error:', err);
    setSyncStatus('error');
  }
}

// =====================================================
// Odblokowywanie hasła dnia i seria (streak)
// =====================================================
function unlockTodayQuote(dateKey) {
  const q = getQuoteForDateKey(dateKey);
  const archive = getArchive();
  if (!archive.some((item) => item.date === dateKey)) {
    archive.push({ date: dateKey, index: q.index, text: q.text, tag: q.tag });
    archive.sort((a, b) => b.date.localeCompare(a.date));
    saveJSON(KEYS.archive, archive);
  }
  updateStreak(dateKey);
  return q;
}

function updateStreak(dateKey) {
  const data = loadJSON(KEYS.streak, { count: 0, lastDate: '' });
  if (data.lastDate === dateKey) return;
  if (!data.lastDate) {
    data.count = 1;
  } else {
    const prev = new Date(`${data.lastDate}T00:00:00`);
    const curr = new Date(`${dateKey}T00:00:00`);
    const diffDays = Math.round((curr - prev) / 86400000);
    data.count = diffDays === 1 ? data.count + 1 : 1;
  }
  data.lastDate = dateKey;
  saveJSON(KEYS.streak, data);
}

function toggleFavorite(quoteIndex, eventOrigin) {
  const favs = getFavorites();
  const pos = favs.indexOf(quoteIndex);
  if (pos === -1) {
    favs.push(quoteIndex);
    showToast('Dodano do ulubionych');
    haptic(18);
    if (eventOrigin) {
      const rect = eventOrigin.getBoundingClientRect();
      spawnSparkles(rect.left + rect.width / 2, rect.top + rect.height / 2, '#a78bfa', 10);
    }
  } else {
    favs.splice(pos, 1);
    showToast('Usunięto z ulubionych');
    haptic(10);
  }
  saveJSON(KEYS.favorites, favs);
  scheduleSync();
  renderTodayBookmark();
  if (currentTab === 'archive') renderArchive();
  if (currentTab === 'favorites') renderFavorites();
  if (currentTab === 'profile') renderProfile();
}

// =====================================================
// Render: DZISIAJ + Rytuał odkrywania
// =====================================================
function renderToday() {
  const now = new Date();
  todayDateKey = getLocalDateKey(now);
  todayQuote = unlockTodayQuote(todayDateKey);

  document.getElementById('todayDate').textContent = formatDateLong(todayDateKey);
  document.getElementById('todayBadge').textContent = `#${todayQuote.index + 1} / ${QUOTES.length}`;

  const card = document.getElementById('todayCard');
  card.dataset.tag = todayQuote.tag;

  const tagEl = document.getElementById('todayTag');
  tagEl.textContent = todayQuote.tag;
  tagEl.dataset.tag = todayQuote.tag;

  const qt = document.getElementById('todayQuoteText');
  qt.textContent = todayQuote.text;
  qt.classList.remove('is-long', 'is-very-long');
  if (todayQuote.text.length > 130) qt.classList.add('is-very-long');
  else if (todayQuote.text.length > 65) qt.classList.add('is-long');

  const isRevealed = localStorage.getItem(KEYS.revealedDate) === todayDateKey;
  card.classList.toggle('is-locked', !isRevealed);
  document.getElementById('revealOverlay').classList.toggle('is-hidden', isRevealed);

  renderTodayBookmark();
}

function revealTodayQuote(event) {
  const card = document.getElementById('todayCard');
  const overlay = document.getElementById('revealOverlay');
  if (!card.classList.contains('is-locked')) return;

  localStorage.setItem(KEYS.revealedDate, todayDateKey);
  card.classList.remove('is-locked');
  overlay.classList.add('is-hidden');

  const body = document.getElementById('todayBody');
  body.classList.remove('quote-reveal-anim');
  void body.offsetWidth;
  body.classList.add('quote-reveal-anim');

  haptic(25);
  const meta = (window.VOX_TAG_META && window.VOX_TAG_META[todayQuote.tag]) || { accent: '#e8c78a' };
  const cx = event && event.clientX ? event.clientX : window.innerWidth / 2;
  const cy = event && event.clientY ? event.clientY : window.innerHeight / 2;
  spawnSparkles(cx, cy, meta.accent, 18);

  scheduleSync();
}

function renderTodayBookmark() {
  const isSaved = getFavorites().includes(todayQuote.index);
  const btn = document.getElementById('bookmarkTodayBtn');
  const icon = document.getElementById('todayBookmarkIcon');
  btn.classList.toggle('is-saved', isSaved);
  icon.setAttribute('fill', isSaved ? 'currentColor' : 'none');
}

function updateCountdown() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);

  const pct = Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
  document.getElementById('dayProgress').style.width = `${pct}%`;

  const sec = Math.max(0, Math.floor((end - now) / 1000));
  const h = String(Math.floor(sec / 3600)).padStart(2, '0');
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  document.getElementById('countdown').textContent = `${h}:${m}:${s}`;

  if (getLocalDateKey(now) !== todayDateKey) {
    renderToday();
    if (currentTab === 'archive') renderArchive();
    if (currentTab === 'profile') renderProfile();
  }
}

// =====================================================
// Efekt 3D i połysku karty dnia
// =====================================================
function initCard3DEffect() {
  if (prefersReducedMotion) return;
  const card = document.getElementById('todayCard');
  if (!card) return;

  let targetRx = 0;
  let targetRy = 0;
  let targetGx = 50;
  let targetGy = 50;
  let targetGlare = 0;

  let curRx = 0;
  let curRy = 0;
  let curGx = 50;
  let curGy = 50;
  let curGlare = 0;

  let rafId = null;
  let gyroActive = false;
  let gyroStarted = false;
  let gyroPermissionAsked = false;
  let baseBeta = null;
  let baseGamma = null;

  function renderTiltFrame() {
    if (document.hidden || currentTab !== 'today') {
      rafId = null;
      return;
    }

    const lerp = 0.16;
    curRx += (targetRx - curRx) * lerp;
    curRy += (targetRy - curRy) * lerp;
    curGx += (targetGx - curGx) * lerp;
    curGy += (targetGy - curGy) * lerp;
    curGlare += (targetGlare - curGlare) * lerp;

    const settled =
      Math.abs(targetRx - curRx) < 0.03 &&
      Math.abs(targetRy - curRy) < 0.03 &&
      Math.abs(targetGlare - curGlare) < 0.01;

    if (settled) {
      curRx = targetRx;
      curRy = targetRy;
      curGx = targetGx;
      curGy = targetGy;
      curGlare = targetGlare;
    }

    card.style.transform = `perspective(900px) rotateX(${curRx.toFixed(2)}deg) rotateY(${curRy.toFixed(2)}deg)`;
    card.style.setProperty('--gx', `${curGx.toFixed(1)}%`);
    card.style.setProperty('--gy', `${curGy.toFixed(1)}%`);
    card.style.setProperty('--glare-opacity', curGlare.toFixed(3));

    if (!settled) {
      rafId = requestAnimationFrame(renderTiltFrame);
    } else {
      rafId = null;
      if (targetGlare === 0) card.classList.remove('is-tilting');
    }
  }

  function scheduleTilt(rx, ry, gx, gy, glareOpacity) {
    targetRx = rx;
    targetRy = ry;
    targetGx = gx;
    targetGy = gy;
    targetGlare = glareOpacity;
    if (glareOpacity > 0) card.classList.add('is-tilting');
    if (!rafId && !document.hidden && currentTab === 'today') {
      rafId = requestAnimationFrame(renderTiltFrame);
    }
  }

  function resetTilt() {
    if (!gyroActive) {
      scheduleTilt(0, 0, 50, 50, 0);
    }
  }

  // Dotyk + mysz (działa od razu na każdym telefonie i komputerze)
  function handlePointerInput(e) {
    if (e.target && e.target.closest('button')) return;
    const rect = card.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const strength = e.pointerType === 'touch' ? 11 : 9;
    const rx = (0.5 - y) * strength * 2;
    const ry = (x - 0.5) * strength * 2;
    scheduleTilt(rx, ry, x * 100, y * 100, 1);
  }

  card.addEventListener('pointerdown', handlePointerInput, { passive: true });
  card.addEventListener('pointermove', handlePointerInput, { passive: true });
  card.addEventListener('pointerup', resetTilt, { passive: true });
  card.addEventListener('pointercancel', resetTilt, { passive: true });
  card.addEventListener('pointerleave', resetTilt, { passive: true });

  // Żyroskop (Android + iOS 13+ z automatyczną kalibracją kąta trzymania telefonu)
  function startGyroListener() {
    if (gyroStarted) return;
    gyroStarted = true;
    window.addEventListener('deviceorientation', (e) => {
      if (document.hidden || currentTab !== 'today' || e.beta === null || e.gamma === null) return;
      if (baseBeta === null || baseGamma === null) {
        baseBeta = e.beta;
        baseGamma = e.gamma;
      }
      gyroActive = true;
      const dGamma = e.gamma - baseGamma;
      const dBeta = e.beta - baseBeta;
      const ry = Math.max(-10, Math.min(10, dGamma * 0.42));
      const rx = Math.max(-10, Math.min(10, -dBeta * 0.38));
      const gx = 50 + (ry / 10) * 38;
      const gy = 50 - (rx / 10) * 38;
      const glare = Math.min(0.92, 0.25 + (Math.abs(rx) + Math.abs(ry)) * 0.045);
      scheduleTilt(rx, ry, gx, gy, glare);
    }, { passive: true });
  }

  function maybeRequestIOSGyroPermission() {
    if (gyroPermissionAsked) return;
    gyroPermissionAsked = true;
    if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
      DeviceOrientationEvent.requestPermission()
        .then((res) => {
          if (res === 'granted') startGyroListener();
        })
        .catch(() => {});
    }
  }

  if (window.DeviceOrientationEvent) {
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      // iOS 13+: wymagane wywołanie w reakcji na pierwszy gest użytkownika
      const revealBtn = document.getElementById('revealOverlay');
      if (revealBtn) revealBtn.addEventListener('click', maybeRequestIOSGyroPermission, { once: true });
      card.addEventListener('pointerdown', maybeRequestIOSGyroPermission, { once: true, passive: true });
    } else {
      startGyroListener();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    } else if (!document.hidden) {
      // Ponowna kalibracja po powrocie do aplikacji
      baseBeta = null;
      baseGamma = null;
    }
  });
}

// =====================================================
// Render: ARCHIWUM
// =====================================================
function renderArchiveFilters() {
  const container = document.getElementById('archiveFilters');
  const filters = [
    { id: 'all', label: 'Wszystkie' },
    { id: 'saved', label: 'Zapisane' },
    { id: 'month', label: getCurrentMonthName() },
    ...ALL_TAGS.map((t) => ({ id: `tag:${t}`, label: t }))
  ];

  container.innerHTML = filters.map((f) =>
    `<button class="filter-pill ${archiveFilter === f.id ? 'active' : ''}" data-filter="${escapeHTML(f.id)}" type="button">${escapeHTML(f.label)}</button>`
  ).join('');
}

function renderArchive() {
  const listEl = document.getElementById('archiveList');
  const query = document.getElementById('archiveSearch').value.trim().toLowerCase();
  const favs = getFavorites();
  const currentMonthIdx = new Date().getMonth() + 1;
  const currentYear = new Date().getFullYear();

  let items = getArchive();

  if (archiveFilter === 'saved') {
    items = items.filter((it) => favs.includes(it.index));
  } else if (archiveFilter === 'month') {
    items = items.filter((it) => {
      const [y, m] = it.date.split('-').map(Number);
      return y === currentYear && m === currentMonthIdx;
    });
  } else if (archiveFilter.startsWith('tag:')) {
    const t = archiveFilter.slice(4);
    items = items.filter((it) => it.tag === t);
  }

  if (query) {
    items = items.filter((it) =>
      it.text.toLowerCase().includes(query) ||
      it.tag.toLowerCase().includes(query) ||
      `#${it.index + 1}`.includes(query)
    );
  }

  if (!items.length) {
    listEl.innerHTML = `<div class="empty-state">Brak odkrytych haseł spełniających wybrane kryteria.<br/>Wracaj codziennie, aby odblokować kolejne cytaty Adama.</div>`;
    return;
  }

  listEl.innerHTML = items.map((it) => {
    const saved = favs.includes(it.index);
    return `
      <article class="list-card">
        <div class="list-card-top">
          <span class="list-card-date">${escapeHTML(formatDateLong(it.date))}</span>
          <span class="pill-badge">#${it.index + 1} / ${QUOTES.length}</span>
        </div>
        <p class="list-card-text">„${escapeHTML(it.text)}”</p>
        <div class="list-card-bottom">
          <span class="tag-pill" data-tag="${escapeHTML(it.tag)}">${escapeHTML(it.tag)}</span>
          <div class="list-card-actions">
            <button class="mini-btn icon-only" data-copy="${it.index}" type="button" aria-label="Kopiuj">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
              </svg>
            </button>
            <button class="mini-btn icon-only" data-share="${it.index}" type="button" aria-label="Udostępnij">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/>
                <path d="M8.3 10.7l7.4-4.4M8.3 13.3l7.4 4.4"/>
              </svg>
            </button>
            <button class="mini-btn icon-only ${saved ? 'is-saved' : ''}" data-fav="${it.index}" type="button" aria-label="Zapisz">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="${saved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v17l-7-4-7 4V4z"/>
              </svg>
            </button>
          </div>
        </div>
      </article>`;
  }).join('');
}

// =====================================================
// Render: ULUBIONE (poprawione sortowanie!)
// =====================================================
function renderFavorites() {
  const listEl = document.getElementById('favoritesList');
  const query = document.getElementById('favSearch').value.trim().toLowerCase();
  const favs = getFavorites(); // [najstarsze, ..., najnowsze]
  const archiveMap = new Map(getArchive().map((a) => [a.index, a.date]));

  let orderedFavs = favSort === 'newest' ? [...favs].reverse() : [...favs];
  let items = orderedFavs
    .map((idx) => {
      const q = QUOTES[idx];
      if (!q) return null;
      return { ...q, date: archiveMap.get(idx) || null };
    })
    .filter(Boolean);

  document.getElementById('favCountLabel').textContent = `Zapisano: ${items.length} ${pluralHasla(items.length)}`;
  document.getElementById('favSortBtn').textContent = favSort === 'newest' ? 'Najnowsze ↓' : 'Najstarsze ↑';

  if (query) {
    items = items.filter((it) =>
      it.text.toLowerCase().includes(query) ||
      it.tag.toLowerCase().includes(query) ||
      `#${it.index + 1}`.includes(query)
    );
  }

  if (!items.length) {
    listEl.innerHTML = `<div class="empty-state">Nie masz jeszcze żadnych ulubionych haseł.<br/>Kliknij ikonę zakładki przy haśle dnia lub w archiwum, aby je zapisać.</div>`;
    return;
  }

  listEl.innerHTML = items.map((it) => `
    <article class="list-card">
      <div class="list-card-top">
        <span class="list-card-date">${it.date ? escapeHTML(formatDateLong(it.date)) : 'Ulubione hasło'}</span>
        <span class="pill-badge">#${it.index + 1} / ${QUOTES.length}</span>
      </div>
      <p class="list-card-text">„${escapeHTML(it.text)}”</p>
      <div class="list-card-bottom">
        <span class="tag-pill" data-tag="${escapeHTML(it.tag)}">${escapeHTML(it.tag)}</span>
        <div class="list-card-actions">
          <button class="mini-btn icon-only is-saved" data-fav="${it.index}" type="button" aria-label="Usuń z ulubionych">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v17l-7-4-7 4V4z"/>
            </svg>
          </button>
          <button class="mini-btn icon-only" data-share="${it.index}" type="button" aria-label="Udostępnij">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/>
              <path d="M8.3 10.7l7.4-4.4M8.3 13.3l7.4 4.4"/>
            </svg>
          </button>
          <button class="mini-btn" data-copy="${it.index}" type="button">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
            <span>Kopiuj</span>
          </button>
        </div>
      </div>
    </article>`).join('');
}

function handleListClick(e) {
  const favBtn = e.target.closest('[data-fav]');
  if (favBtn) {
    toggleFavorite(Number(favBtn.dataset.fav), favBtn);
    return;
  }
  const shareBtn = e.target.closest('[data-share]');
  if (shareBtn) {
    const q = QUOTES[Number(shareBtn.dataset.share)];
    if (q) shareQuote(q.text);
    return;
  }
  const copyBtn = e.target.closest('[data-copy]');
  if (copyBtn) {
    const q = QUOTES[Number(copyBtn.dataset.copy)];
    if (q) copyText(q.text);
  }
}

// =====================================================
// Render: PROFIL (poprawiony licznik unikalnych haseł)
// =====================================================
function renderProfile() {
  const session = getSession();
  const displayName = (session && session.displayName) || 'Użytkownik';
  document.getElementById('userNameText').textContent = displayName;
  document.getElementById('userAvatar').textContent = displayName.trim().charAt(0).toUpperCase() || 'V';
  setSyncStatus(syncStatus);

  const archive = getArchive();
  const uniqueDiscovered = Math.min(QUOTES.length, new Set(archive.map((a) => a.index)).size);
  const saved = getFavorites().length;
  const total = QUOTES.length || 1;
  const pct = Math.min(100, Math.round((uniqueDiscovered / total) * 100));

  const circumference = 2 * Math.PI * 62;
  const offset = circumference * (1 - uniqueDiscovered / total);
  document.getElementById('progressRingCircle').style.strokeDashoffset = offset.toFixed(2);
  document.getElementById('ringCount').textContent = `${uniqueDiscovered} / ${QUOTES.length}`;
  document.getElementById('ringPct').textContent = `${pct}%`;

  const streak = loadJSON(KEYS.streak, { count: 1 }).count || 1;
  document.getElementById('streakText').textContent = `${streak} ${streak === 1 ? 'dzień' : 'dni'} z rzędu`;
  document.getElementById('statSaved').textContent = String(saved);
  document.getElementById('statRead').textContent = String(archive.length);

  document.getElementById('aboutStatsLine').textContent = `${QUOTES.length} unikalnych cytatów · tryb offline PWA`;
}

// =====================================================
// Nawigacja między zakładkami
// =====================================================
function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
  document.getElementById(`view-${tab}`).classList.add('active');

  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.tab === tab);
  });

  if (tab === 'archive') {
    renderArchiveFilters();
    renderArchive();
  } else if (tab === 'favorites') {
    renderFavorites();
  } else if (tab === 'profile') {
    renderProfile();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// =====================================================
// Motyw (Dark / Light) + dynamiczny theme-color
// =====================================================
function applyTheme(isLight, shouldSync = false) {
  document.documentElement.classList.toggle('light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  document.querySelectorAll('.icon-moon').forEach((el) => el.classList.toggle('hidden', isLight));
  document.querySelectorAll('.icon-sun').forEach((el) => el.classList.toggle('hidden', !isLight));

  const meta = document.getElementById('metaThemeColor');
  if (meta) meta.setAttribute('content', isLight ? '#f5f6fb' : '#0b0e1a');

  if (shouldSync) {
    localStorage.setItem(KEYS.theme, isLight ? 'light' : 'dark');
    scheduleSync();
  }
}

function toggleTheme() {
  haptic(10);
  const nextLight = !document.documentElement.classList.contains('light');
  applyTheme(nextLight, true);
}

// =====================================================
// Eksport / Import JSON
// =====================================================
function exportDataJSON() {
  const session = getSession();
  const payload = {
    app: 'Vox Adami',
    version: 2,
    exportedAt: new Date().toISOString(),
    userName: (session && session.displayName) || 'Użytkownik',
    theme: localStorage.getItem(KEYS.theme) === 'light' ? 'light' : 'dark',
    archive: getArchive(),
    favorites: getFavorites(),
    streak: loadJSON(KEYS.streak, { count: 1, lastDate: todayDateKey }),
    pendingProposals: loadJSON(KEYS.pendingProposals, [])
  };
  downloadJSON(payload, `vox-adami-backup-${todayDateKey}.json`);
  showToast('Wyeksportowano dane JSON');
}

function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importDataJSON(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result || '{}'));
      if (!data || (typeof data !== 'object') || (!Array.isArray(data.archive) && !Array.isArray(data.favorites))) {
        showToast('Nieprawidłowy plik kopii zapasowej');
        return;
      }
      mergeUserState({
        ...data,
        updatedAt: new Date().toISOString()
      });
      if (data.theme === 'light' || data.theme === 'dark') {
        localStorage.setItem(KEYS.theme, data.theme);
        applyTheme(data.theme === 'light', false);
      }
      scheduleSync();
      renderToday();
      renderArchive();
      renderFavorites();
      renderProfile();
      showToast('Zaimportowano kopię danych!');
    } catch {
      showToast('Nie udało się odczytać pliku JSON');
    }
  };
  reader.readAsText(file);
}

// =====================================================
// Modal logowania / rejestracji (Nick + 4-cyfrowy PIN)
// =====================================================
function openAuthModal(errorMsg = '') {
  const modal = document.getElementById('authModal');
  document.getElementById('authError').textContent = errorMsg;
  modal.classList.add('open');
  const note = document.getElementById('authModeNote');
  note.textContent = CONFIG.apiUrl
    ? 'Nowy nick automatycznie założy Twoje prywatne konto w chmurze. Widzisz wyłącznie własne dane.'
    : 'Tryb lokalny: konto i ustawienia zapisują się na tym telefonie. Po podpięciu Google Apps Script dane zsynchronizują się między urządzeniami.';
  setTimeout(() => document.getElementById('authNickInput').focus(), 120);
}

function closeAuthModal() {
  document.getElementById('authModal').classList.remove('open');
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const nickInput = document.getElementById('authNickInput');
  const pinInput = document.getElementById('authPinInput');
  const errEl = document.getElementById('authError');
  const submitBtn = document.getElementById('authSubmitBtn');

  const displayName = nickInput.value.trim();
  const pin = pinInput.value.trim();
  errEl.textContent = '';

  if (displayName.length < 2) {
    errEl.textContent = 'Wpisz nick (co najmniej 2 znaki).';
    nickInput.focus();
    return;
  }
  if (!/^\d{4}$/.test(pin)) {
    errEl.textContent = 'PIN musi składać się z dokładnie 4 cyfr.';
    pinInput.focus();
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Logowanie…';

  try {
    const nickKey = normalizeNickKey(displayName);
    const pinHash = await hashPin(nickKey, pin);

    if (CONFIG.apiUrl) {
      try {
        const resp = await apiPost({
          action: 'auth',
          nick: displayName,
          pinHash
        });
        if (!resp || !resp.ok) {
          if (resp && resp.error === 'INVALID_PIN') {
            errEl.textContent = 'Ten nick już istnieje, ale wpisany PIN jest nieprawidłowy.';
            pinInput.value = '';
            pinInput.focus();
            return;
          }
          errEl.textContent = 'Nie udało się połączyć z serwerem. Spróbuj ponownie.';
          return;
        }
        if (resp.state) {
          mergeUserState(resp.state);
        }
        setSyncStatus('synced');
      } catch {
        setSyncStatus('error');
        showToast('Brak internetu — zalogowano lokalnie');
      }
    } else {
      setSyncStatus('local');
    }

    saveJSON(KEYS.session, { nickKey, displayName, pinHash });
    pinInput.value = '';
    closeAuthModal();
    renderToday();
    renderProfile();
    scheduleSync();
    showToast(`Cześć, ${displayName}!`);
    haptic(20);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Wejdź do VOX Adami';
  }
}

// =====================================================
// Modal propozycji nowego cytatu Adama
// =====================================================
function renderProposeTagPicker() {
  const wrap = document.getElementById('proposeTagPicker');
  wrap.innerHTML = ALL_TAGS.map((t) =>
    `<button type="button" class="tag-choice ${proposeSelectedTag === t ? 'active' : ''}" data-tag="${escapeHTML(t)}" role="radio" aria-checked="${proposeSelectedTag === t}">${escapeHTML(t)}</button>`
  ).join('');
}

function openProposeModal() {
  document.getElementById('proposeError').textContent = '';
  document.getElementById('proposeTextInput').value = '';
  renderProposeTagPicker();

  const pending = loadJSON(KEYS.pendingProposals, []);
  document.getElementById('downloadProposalsBtn').classList.toggle('hidden', pending.length === 0 && Boolean(CONFIG.apiUrl));
  document.getElementById('proposeModal').classList.add('open');
  setTimeout(() => document.getElementById('proposeTextInput').focus(), 100);
}

function closeProposeModal() {
  document.getElementById('proposeModal').classList.remove('open');
}

function downloadProposalsJSON() {
  const list = loadJSON(KEYS.pendingProposals, []);
  if (!list.length) {
    showToast('Brak zapisanych propozycji do pobrania');
    return;
  }
  downloadJSON(list, `vox-adami-propozycje-${todayDateKey}.json`);
  showToast('Pobrano plik propozycji JSON');
}

async function handleProposeSubmit(e) {
  e.preventDefault();
  const textEl = document.getElementById('proposeTextInput');
  const errEl = document.getElementById('proposeError');
  const submitBtn = document.getElementById('proposeSubmitBtn');

  const text = textEl.value.trim();
  errEl.textContent = '';

  if (text.length < 5) {
    errEl.textContent = 'Wpisz treść cytatu (min. 5 znaków).';
    textEl.focus();
    return;
  }

  const session = getSession();
  const author = (session && session.displayName) || 'Anonim';

  submitBtn.disabled = true;
  submitBtn.textContent = 'Wysyłanie…';

  try {
    if (CONFIG.apiUrl && session) {
      const resp = await apiPost({
        action: 'propose',
        nick: session.displayName,
        pinHash: session.pinHash,
        text,
        tag: proposeSelectedTag
      });
      if (resp && resp.ok) {
        closeProposeModal();
        showToast('Propozycja wysłana do weryfikacji!');
        haptic(20);
        return;
      }
      throw new Error('API_ERROR');
    }

    // Fallback lokalny: zapisz w kolejce JSON
    const pending = loadJSON(KEYS.pendingProposals, []);
    pending.push({
      id: Date.now(),
      createdAt: new Date().toISOString(),
      author,
      text,
      tag: proposeSelectedTag,
      status: 'pending'
    });
    saveJSON(KEYS.pendingProposals, pending);
    downloadJSON(pending, `vox-adami-propozycje-${todayDateKey}.json`);
    closeProposeModal();
    showToast('Zapisano i pobrano propozycję (JSON)');
    haptic(18);
  } catch {
    const pending = loadJSON(KEYS.pendingProposals, []);
    pending.push({
      id: Date.now(),
      createdAt: new Date().toISOString(),
      author,
      text,
      tag: proposeSelectedTag,
      status: 'pending'
    });
    saveJSON(KEYS.pendingProposals, pending);
    document.getElementById('downloadProposalsBtn').classList.remove('hidden');
    errEl.textContent = 'Brak połączenia — zapisano lokalnie. Możesz pobrać JSON.';
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Wyślij propozycję';
  }
}

// =====================================================
// PWA: Service Worker & Install Prompt
// =====================================================
function initPWA() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const installRow = document.getElementById('installAppRow');
  const installSub = document.getElementById('installAppSub');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    installRow.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installRow.classList.add('hidden');
    showToast('Zainstalowano VOX Adami!');
  });

  // Wskazówka instalacji dla iOS Safari (gdy nie jest jeszcze zainstalowana)
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (isIOS && !isStandalone) {
    installRow.classList.remove('hidden');
    installSub.textContent = 'Safari → Udostępnij → Do ekranu głównego';
  }

  installRow.addEventListener('click', async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch {}
      deferredInstallPrompt = null;
      installRow.classList.add('hidden');
    } else {
      showToast('Użyj: Udostępnij → Do ekranu głównego');
    }
  });
}

// =====================================================
// Inicjalizacja aplikacji i podpięcie zdarzeń
// =====================================================
function init() {
  applyTheme(localStorage.getItem(KEYS.theme) === 'light', false);
  renderToday();
  renderProfile();
  updateCountdown();
  setInterval(updateCountdown, 1000);
  initCard3DEffect();
  initPWA();

  // Sesja użytkownika (Nick + 4-cyfrowy PIN)
  const session = getSession();
  if (!session) {
    openAuthModal();
  } else if (CONFIG.apiUrl) {
    pullFromCloud();
  }

  // Nawigacja dolna i powrót
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.querySelectorAll('.back-to-today').forEach((btn) => {
    btn.addEventListener('click', () => switchTab('today'));
  });

  // Motyw Dark/Light
  document.querySelectorAll('.themeToggleBtn').forEach((btn) => {
    btn.addEventListener('click', toggleTheme);
  });

  // Dzisiaj: rytuał odkrywania + akcje
  document.getElementById('revealOverlay').addEventListener('click', revealTodayQuote);
  document.getElementById('copyTodayBtn').addEventListener('click', () => copyText(todayQuote.text));
  document.getElementById('shareTodayBtn').addEventListener('click', () => shareQuote(todayQuote.text));
  document.getElementById('bookmarkTodayBtn').addEventListener('click', (e) => toggleFavorite(todayQuote.index, e.currentTarget));
  document.getElementById('cardPngTodayBtn').addEventListener('click', async () => {
    const btn = document.getElementById('cardPngTodayBtn');
    btn.disabled = true;
    haptic(12);
    try {
      const res = await window.VoxCardGenerator.shareOrDownloadQuoteCard({
        quote: todayQuote,
        totalCount: QUOTES.length,
        dateFormatted: formatDateLong(todayDateKey),
        isLight: document.documentElement.classList.contains('light')
      });
      if (res === 'downloaded') showToast('Pobrano kartę PNG!');
      else if (res === 'shared') showToast('Gotowe do wysłania!');
    } catch {
      showToast('Nie udało się wygenerować karty PNG');
    } finally {
      btn.disabled = false;
    }
  });

  // Archiwum: delegacja filtrów, listy i debounce wyszukiwarki
  document.getElementById('archiveFilters').addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    archiveFilter = btn.dataset.filter;
    renderArchiveFilters();
    renderArchive();
  });
  document.getElementById('archiveList').addEventListener('click', handleListClick);
  document.getElementById('archiveSearch').addEventListener('input', debounce(renderArchive, 120));
  document.getElementById('archiveMonthShortcut').addEventListener('click', () => {
    archiveFilter = 'month';
    renderArchiveFilters();
    renderArchive();
  });
  document.getElementById('archiveResetFilter').addEventListener('click', () => {
    archiveFilter = 'all';
    document.getElementById('archiveSearch').value = '';
    renderArchiveFilters();
    renderArchive();
  });

  // Ulubione: delegacja listy, wyszukiwarka i sortowanie
  document.getElementById('favoritesList').addEventListener('click', handleListClick);
  document.getElementById('favSearchToggle').addEventListener('click', () => {
    const wrap = document.getElementById('favSearchWrap');
    wrap.classList.toggle('hidden');
    if (!wrap.classList.contains('hidden')) document.getElementById('favSearch').focus();
  });
  document.getElementById('favSearch').addEventListener('input', debounce(renderFavorites, 120));
  document.getElementById('favSortBtn').addEventListener('click', () => {
    favSort = favSort === 'newest' ? 'oldest' : 'newest';
    renderFavorites();
  });

  // Profil: akcje
  document.getElementById('proposeQuoteRow').addEventListener('click', openProposeModal);
  document.getElementById('shareAppRow').addEventListener('click', shareApp);
  document.getElementById('exportDataRow').addEventListener('click', exportDataJSON);

  const importFileInput = document.getElementById('importFileInput');
  document.getElementById('importDataRow').addEventListener('click', () => importFileInput.click());
  importFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) importDataJSON(file);
    e.target.value = '';
  });

  document.getElementById('logoutRow').addEventListener('click', () => {
    // Wyczyść dane bieżącej sesji z urządzenia, aby kolejny użytkownik widział wyłącznie swoje konto
    [KEYS.session, KEYS.archive, KEYS.favorites, KEYS.streak, KEYS.revealedDate, KEYS.updatedAt].forEach((k) => {
      localStorage.removeItem(k);
    });
    applyTheme(false, false);
    renderToday();
    renderProfile();
    openAuthModal();
  });

  // Auth modal
  document.getElementById('authForm').addEventListener('submit', handleAuthSubmit);
  document.getElementById('authPinInput').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4);
  });

  // Propose modal
  const proposeModal = document.getElementById('proposeModal');
  document.getElementById('proposeTagPicker').addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-choice');
    if (!btn) return;
    proposeSelectedTag = btn.dataset.tag;
    renderProposeTagPicker();
  });
  document.getElementById('proposeForm').addEventListener('submit', handleProposeSubmit);
  document.getElementById('downloadProposalsBtn').addEventListener('click', downloadProposalsJSON);
  document.getElementById('closeProposeBtn').addEventListener('click', closeProposeModal);
  proposeModal.addEventListener('click', (e) => { if (e.target === proposeModal) closeProposeModal(); });

  // About modal
  const aboutModal = document.getElementById('aboutModal');
  document.getElementById('menuBtn').addEventListener('click', () => aboutModal.classList.add('open'));
  document.getElementById('profileAboutBtn').addEventListener('click', () => aboutModal.classList.add('open'));
  document.getElementById('closeAboutBtn').addEventListener('click', () => aboutModal.classList.remove('open'));
  aboutModal.addEventListener('click', (e) => { if (e.target === aboutModal) aboutModal.classList.remove('open'); });

  // Reset modal
  const resetModal = document.getElementById('resetModal');
  document.getElementById('resetDataRow').addEventListener('click', () => resetModal.classList.add('open'));
  document.getElementById('cancelResetBtn').addEventListener('click', () => resetModal.classList.remove('open'));
  document.getElementById('confirmResetBtn').addEventListener('click', () => {
    Object.values(KEYS).forEach((k) => localStorage.removeItem(k));
    resetModal.classList.remove('open');
    applyTheme(false, false);
    renderToday();
    renderProfile();
    showToast('Dane lokalne zostały zresetowane');
    openAuthModal();
  });
  resetModal.addEventListener('click', (e) => { if (e.target === resetModal) resetModal.classList.remove('open'); });

  // Klawisz Escape zamyka zamykalne modale
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    aboutModal.classList.remove('open');
    proposeModal.classList.remove('open');
    resetModal.classList.remove('open');
  });
}

window.addEventListener('DOMContentLoaded', init);
