import QRCode from 'qrcode';
import * as firebase from './firebase.js';
import { parseFirebaseConfig, encodeJoinCode, decodeJoinCode, findTeam, newSecret } from './joincode.js';
import { scanCode, BARCODES } from './scanner.js';
import { codeKey, findProduct, searchCatalog, catalogSuppliers, catalogSize, catalogLoaded, catalogImage } from './catalog.js';
import { printLabels, printSheet, LABEL_SHEET_URL, LABEL_STYLES, SHEET_STYLES } from './labels.js';
import { toCsv, parseCsv } from './csv.js';
import { BACKUP_COLLECTIONS, makeBackup, readBackup } from './backup.js';
import { startStatusBanners, checkRules } from './status.js';
import { hasUnseenNews, whatsNewHtml } from './whatsnew.js';
import { RULES, consolePage, AUTH_PAGE, RULES_PAGE, AUTH_OFF_CODES, authProblem, databaseProblem } from './setup.js';
import { CUBE, CUBE_MARK, morphCube } from './cube.js';
import { KITS } from './kits.js';
import { openApp, prefetchApps } from './switching.js';
import { PROGRAMS, recordTeam, recordDeletedTeam, findTeamProject, teamProject, sendBugReport, sendFeatureRequest } from './hub.js';

const WEB_URL = 'https://huskerthecat.github.io/FTC_Ultimate_Inventory/';
const PRIVACY_URL = 'https://huskerthecat.github.io/FTC_Ultimate_Inventory/privacy.html';
const SETUP_URL = 'https://huskerthecat.github.io/FTC_Ultimate_Inventory/setup.html';
const HELP_URL = 'https://huskerthecat.github.io/FTC_Ultimate_Inventory/docs/how-to.html';
const GUIDES_URL = 'https://huskerthecat.github.io/FTC_Ultimate_Inventory/guides.html';
// Top right of the first screens (before signing in), where the ☰ menu's Help isn't there yet.
const GUIDES_LINK = `<a class="guides-link" href="${GUIDES_URL}" target="_blank" rel="noopener">Guides</a>`;
// The cube on the home page and the inventory screen: a menu of the FTC Ultimate apps (see openSuiteApp).
const APP_SWITCHER = `<div class="menuwrap">
  <button id="apps-toggle" aria-label="FTC Ultimate apps" title="FTC Ultimate apps" aria-haspopup="true" aria-expanded="false" aria-controls="apps-menu">${CUBE}<svg class="chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
  <div id="apps-menu" class="menu" hidden>
    <h3>FTC Ultimate</h3>
    <button class="menu-item" aria-current="true"><span class="app-icon inventory"></span>Inventory</button>
    <a class="menu-item" href="https://huskerthecat.github.io/FTC_Ultimate_Competition/" data-app="competition" data-android="io.github.huskerthecat.ftccompetition"><span class="app-icon competition"></span>Competition</a>
    <a class="menu-item" href="https://huskerthecat.github.io/FTC_Ultimate_Design/" data-app="design" data-android="io.github.huskerthecat.ftcdesign"><span class="app-icon design"></span>Design</a>
  </div>
</div>`;
// The cube beside the name in Orbitron, "Inventory" under it in blue: the home page, the other first screens and the inventory header.
// Screens with a title of their own pass tag 'div', so each screen has one h1.
const lockup = (name, tag = 'h1') => `<div class="lockup">
  ${APP_SWITCHER}
  <${tag} class="brand"><span class="name">${name}</span><span class="app-name">Inventory</span></${tag}>
</div>`;
// The AGPL license asks anyone hosting a version of the app to offer its source; forks should point this at their own code.
const SOURCE_URL = 'https://github.com/HuskerTheCat/FTC_Ultimate_Inventory';
const STORAGE_KEY = 'ftc-inventory-connection';
// The project ID of a team created on this device whose getting-started checklist isn't done yet.
const STARTED_KEY = 'ftc-inventory-getting-started';
// What's typed on Set up a new team, kept for this tab until the team is made.
const SETUP_DRAFT_KEY = 'ftc-inventory-setup-draft';
// Opening the app with ?demo runs it on sample data instead of a team's Firebase project (see demo.js).
const DEMO = new URLSearchParams(location.search).has('demo');
// Pain and suffering mode is the light theme. The choice is saved on this device only.
const THEME_KEY = 'ftc-inventory-theme';
// The QR label style last picked, remembered on this device only.
const LABEL_STYLE_KEY = 'ftc-inventory-label-style';
// The table print style last picked, remembered on this device only.
const SHEET_STYLE_KEY = 'ftc-inventory-sheet-style';
const THEME_COLORS = { light: '#eef1f7', dark: '#151b30' };
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = THEME_COLORS[theme];
}
setTheme(localStorage.getItem(THEME_KEY) ?? 'dark');
const FIELDS = [
  ['name', 'Item'],
  ['partNumber', 'Part #'],
  ['quantity', 'Qty'],
  ['location', 'Location'],
  ['supplier', 'Supplier'],
  ['category', 'Category'],
];
// Part fields edited in the part dialog but not shown as their own table columns.
const DETAIL_FIELDS = [
  ['unit', 'Unit'],
  ['condition', 'Condition'],
  ['notes', 'Notes'],
];
const UNITS = ['pcs', 'pack', 'box', 'm', 'ft'];
const CONDITIONS = { '': 'Condition not set', new: 'New', damaged: 'Damaged', broken: 'Broken' };
// Used is no longer offered. A part saved with it keeps and shows it until someone picks another condition.
const CONDITION_LABELS = { ...CONDITIONS, used: 'Used' };
// For a part the team has more than one of: how many are damaged and how many broken. Stored only when above 0.
const UNIT_CONDITIONS = [['damaged', 'damaged'], ['broken', 'broken']];
// How a part the team makes itself is made. Parts without `made` are bought.
const MADE = { '3d-print': '3D printed', cnc: 'CNC machined', laser: 'Laser cut', other: 'Other' };

const SEARCH_KEYS = ['name', 'partNumber', 'barcode', 'supplier', 'location', 'spot', 'category', 'condition', 'material', 'notes'];
// Small line icons that take the button's text color.
const icon = (paths) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const ICON_EDIT = icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>');
const ICON_CHEVRON = icon('<path d="m6 9 6 6 6-6"/>');
const ICON_SCAN = icon('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10"/>');
const ICON_MENU = icon('<path d="M4 6h16M4 12h16M4 18h16"/>');
const ICON_MORE = icon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>');
const ICON_FILTER = icon('<path d="M4 6h16M7 12h10M10 18h4"/>');
const ICON_PLUS = icon('<path d="M12 5v14M5 12h14"/>');
// A grid with a small pen, for editing a grid's size.
const ICON_GRID = icon('<path d="M12 17H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v8M3 7.7h14M3 12.3h9M7.7 3v14M12.3 3v9"/><path d="M19.3 13.2a1.9 1.9 0 0 1 2.7 2.7L16.5 21.4l-3.6.9.9-3.6Z"/>');
const ICON_QR = icon('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M17 20h4M20 17v3M14 20v.01"/>');
const ICON_TRASH = icon('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>');
// A truck for "Ordered" (it's on its way) and a box for "Arrived" (it's in stock), like the inventory badges.
const ICON_TRUCK = icon('<path d="M2 5h12v11H2zM14 9h4l4 4v3h-8"/><circle cx="6.5" cy="18.5" r="2"/><circle cx="17.5" cy="18.5" r="2"/>');
const ICON_BOX = icon('<path d="M19.79 7.5 12 3 4.21 7.5v9L12 21l7.79-4.5Z"/><path d="M4.21 7.5 12 12l7.79-4.5M12 12v9"/>');
// A play triangle for "Start" and a check for "Made" on the make list.
const ICON_PLAY = icon('<path d="M7 4v16l13-8Z"/>');
const ICON_CHECK = icon('<path d="M20 6 9 17l-5-5"/>');
// Menu icons.
const ICON_CART = icon('<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2 2h2.5l2.7 12.4a2 2 0 0 0 2 1.6h9.6a2 2 0 0 0 2-1.6L22 7H5.59"/>');
const ICON_HAMMER = icon('<path d="m15 12-8.5 8.5a2.12 2.12 0 0 1-3-3L12 9"/><path d="M17.64 15 22 10.64"/><path d="m20.91 11.7-1.25-1.25a2 2 0 0 1-.59-1.42V7.83l-2.44-2.44A6 6 0 0 0 12.4 3.6h-.8l.88.88A6 6 0 0 1 14 8.1v1.56l2 2h1.17a2 2 0 0 1 1.41.59l1.25 1.25"/>');
const ICON_HISTORY = icon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/>');
const ICON_DOWNLOAD = icon('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>');
const ICON_UPLOAD = icon('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>');
const ICON_USERS = icon('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>');
const ICON_BUG = icon('<path d="M9 7.13v-1a3 3 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6zM12 20v-9M6 13H2M22 13h-4M3 21c0-2.1 1.7-3.9 3.8-4M21 21c0-2.1-1.7-3.9-3.8-4M3 5c0 2.1 1.6 3.8 3.5 4M21 5c0 2.1-1.6 3.8-3.5 4"/>');
const ICON_BULB = icon('<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4"/>');
const ICON_MEGAPHONE = icon('<path d="m3 11 18-5v12L3 14z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>');
const ICON_HELP = icon('<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>');
const ICON_SUN = icon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>');
const ICON_SIGNOUT = icon('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>');
const ICON_SELECT = icon('<path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>');
const ICON_PRINT = icon('<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>');
const ICON_PIN = icon('<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>');
const ICON_KEYBOARD = icon('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M10 13h4M7 16h10"/>');
const ICON_REFRESH = icon('<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>');
const ICON_SEARCH = icon('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>');

// An empty list's drawing: its icon in a soft blue disc with one faint ring around it. Then what to do, and a button when
// there's one clear next step: `click` is the selector of the control it presses (see the listener below).
const EMPTY_RINGS = `<svg class="rings" viewBox="0 0 72 72" aria-hidden="true">
  <circle cx="36" cy="36" r="35"/>
  <circle cx="36" cy="36" r="26"/>
</svg>`;
const emptyState = (iconSvg, html, button = null) => `<div class="empty-state">
  <span class="empty-art" aria-hidden="true">${EMPTY_RINGS}${iconSvg}</span>
  <p>${html}</p>
  ${button ? `<button type="button" class="secondary accent" data-click="${esc(button.click)}">${button.label}</button>` : ''}
</div>`;
// An empty state's button presses the control it names. A closed details (an Add form) opens, and its first field gets the keyboard.
document.addEventListener('click', (e) => {
  const selector = e.target.closest('[data-click]')?.dataset.click;
  const target = selector && document.querySelector(selector);
  if (!target) return;
  if (!(target.localName === 'summary' && target.parentElement.open)) target.click();
  target.closest('details')?.querySelector('input:not([hidden])')?.focus();
});

// Every project is an inventory (holds its own parts), a project or a packing list (both use parts from inventories).
const TYPES = {
  inventory: {
    label: 'Inventory', plural: 'Inventories',
    icon: icon('<path d="M21 8v13H3V8M1 3h22v5H1zM10 12h4"/>'),
    about: 'Holds its own parts. Projects and packing lists can use parts from any inventory.',
  },
  project: {
    label: 'Project', plural: 'Projects',
    icon: icon('<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z"/>'),
    about: 'Lists the parts a robot or build uses, from any inventory. Those parts show as in use in their inventory.',
  },
  packing: {
    label: 'Packing list', plural: 'Packing lists',
    icon: icon('<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/><path d="m9 14 2 2 4-4"/>'),
    about: 'Lists parts to pack, from any inventory. Each part shows as in use once it’s checked off as packed.',
  },
};

// The tabs under the header. Inventories is the parts list; the others open their page in its place.
const TABS = [
  { id: 'inventories', label: 'Inventories', icon: TYPES.inventory.icon },
  { id: 'orders', label: 'Orders', icon: ICON_CART, open: openOrdersPage },
  { id: 'builds', label: 'Make list', icon: ICON_HAMMER, open: openBuildsPage },
  { id: 'locations', label: 'Locations', icon: ICON_PIN, open: openLocationsPage },
];
// The tab open last on this device.
const TAB_KEY = 'ftc-inventory-tab';

// The unfiltered view that "Reset filters" returns to.
const DEFAULT_FILTERS = { search: '', category: '', location: '', tag: '', made: '', low: false, sort: 'name', sortDir: 1, group: '' };

let fb = firebase;
const app = document.getElementById('app');
// A supplier photo that can't load (offline, or taken down) shows the same faint box as a part without one.
app.addEventListener('error', (e) => {
  if (e.target.matches?.('img.row-photo')) e.target.outerHTML = '<span class="row-photo no-photo"></span>';
}, true);
const state = {
  connection: null, user: null, parts: [], projects: [], uses: [], members: [], locations: [], orders: [], builds: [], printed: new Set(), loaded: new Set(), pendingLink: null, picker: null, newProjectId: null,
  projectId: fb.MAIN_PROJECT, ...DEFAULT_FILTERS, selected: null,
};

// ---------- helpers ----------

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// People are shown by their username; accounts made before usernames existed fall back to their email.
const nameOf = (member) => member?.name || member?.email.split('@')[0].slice(0, 40) || 'Someone';
const me = () => ({ uid: state.user.uid, name: nameOf(state.members.find((m) => m.uid === state.user.uid) ?? { email: state.user.email }) });
const nameByEmail = (email) => nameOf(state.members.find((m) => m.email === email) ?? { email });
const nameByUid = (uid, fallback) => state.members.find((m) => m.uid === uid)?.name || fallback;

const sorted = (values) => [...new Set(values)].filter(Boolean).sort((a, b) => a.localeCompare(b));
const unique = (rows, key) => sorted(rows.map((p) => p[key]));
const allTags = (rows) => sorted(rows.flatMap((p) => p.tags));
// Every word of the search has to be in some field or tag, so "m4 screw" finds "M4 x 8mm socket head screw". A word of 4
// letters or more also finds a word one typo away (two for 8 or more), or the start of one, so "servoo" still finds servos.
const matches = (part, query) => {
  const text = [...SEARCH_KEYS.map((key) => String(part[key] ?? '')), ...part.tags].join(' ').toLowerCase();
  return query.split(/\s+/).filter(Boolean).every((word) => text.includes(word) || words(text).some((w) => near(word, w)));
};
const words = (text) => text.match(/[\p{L}\p{N}]+/gu) ?? [];
// Whether `typed` is a typo or two away from `word`, or from its start. Both lowercase.
function near(typed, word) {
  if (typed.length < 4) return false;
  const most = typed.length >= 8 ? 2 : 1;
  return [word, word.slice(0, typed.length)].some((w) => Math.abs(w.length - typed.length) <= most && typos(typed, w) <= most);
}
// How many letters to add, drop, change or swap with the next to turn a into b (optimal string alignment distance).
function typos(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
// `text` as HTML with what the search found in it marked: each searched word, or the words a typo away when it isn't there.
function highlight(text, query) {
  text = String(text ?? '');
  const lower = text.toLowerCase();
  const marked = new Array(text.length).fill(false);
  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    if (lower.includes(word)) {
      for (let i = lower.indexOf(word); i >= 0; i = lower.indexOf(word, i + 1)) marked.fill(true, i, i + word.length);
    } else {
      for (const m of lower.matchAll(/[\p{L}\p{N}]+/gu)) if (near(word, m[0])) marked.fill(true, m.index, m.index + m[0].length);
    }
  }
  let html = '';
  for (let i = 0; i < text.length;) {
    let j = i;
    while (j < text.length && marked[j] === marked[i]) j++;
    html += marked[i] ? `<mark>${esc(text.slice(i, j))}</mark>` : esc(text.slice(i, j));
    i = j;
  }
  return html;
}

// A "/" in a category separates levels, so "Hardware/Screws" also lists (and filters as) "Hardware".
// Capitalization is ignored, so "electronics" and "Electronics" are one category (the first spelling wins).
const categoryPaths = (rows) => {
  const paths = new Map();
  for (const path of sorted(rows.flatMap((p) => p.category.split('/').map((_, i, levels) => levels.slice(0, i + 1).join('/'))))) {
    if (!paths.has(path.toLowerCase())) paths.set(path.toLowerCase(), path);
  }
  return [...paths.values()];
};
const inCategory = (part, category) => {
  const own = part.category.toLowerCase();
  return own === category.toLowerCase() || own.startsWith(category.toLowerCase() + '/');
};
// How a category is shown: "Hardware › Screws" for "Hardware/Screws".
const categoryLabel = (category) => category.split('/').join(' › ');
const cleanCategory = (text) => text.split('/').map((level) => level.trim()).filter(Boolean).join('/');
// Spells a typed category the way the team already spells it, level by level.
function canonicalCategory(text) {
  const known = new Map(categoryPaths(state.parts).map((path) => [path.toLowerCase(), path]));
  return cleanCategory(text).split('/').reduce((path, level) => {
    const next = path ? `${path}/${level}` : level;
    return known.get(next.toLowerCase()) ?? next;
  }, '');
}

const parseTags = (text) =>
  [...new Set(text.split(',').map((tag) => tag.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 20);
// The × on a removable tag chip.
const TAG_X = '<span class="x" aria-hidden="true">×</span>';
// A part's status badges and its tag chips share one row under its name.
const partChips = (badges, tags) => badges || tags.length
  ? `<div class="tags">${badges}${tags.map((t) => `<button type="button" class="tag" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</div>`
  : '';

const project = (id) => state.projects.find((p) => p.id === id);
const currentProject = () => project(state.projectId);
const inventoryParts = (projectId) => state.parts.filter((p) => p.projectId === projectId);
const useOf = (projectId, partId) => state.uses.find((u) => u.projectId === projectId && u.partId === partId);
const usesOfPart = (partId) => state.uses.filter((u) => u.partId === partId);
const isPacking = (projectId) => project(projectId)?.kind === 'packing';
const typeOf = (p) => (!p.source ? 'inventory' : p.kind === 'packing' ? 'packing' : 'project');
const inventories = () => state.projects.filter((p) => !p.source);
// Which inventory a part is in, worth showing only once the team has more than one.
const inventoryNote = (part) => (inventories().length > 1 ? project(part.projectId)?.name ?? '' : '');
// A packing list only holds a part once it's checked off as packed.
const holdsPart = (use) => use.packed !== false;
const inUse = (partId) => usesOfPart(partId).filter(holdsPart).reduce((sum, u) => sum + u.quantity, 0);
// An order is to be ordered (no status, like every order from before statuses), ordered, or arrived.
const orderStatus = (order) => order.status ?? 'need';
const ORDER_TABS = [['need', 'To order'], ['ordered', 'Ordered'], ['arrived', 'Arrived']];
// Orders still to come: arrived ones are already in the inventory.
const openOrders = () => state.orders.filter((o) => orderStatus(o) !== 'arrived');
// How many of a part are on the order list with this status.
const ordering = (partId, status) => state.orders.filter((o) => o.partId === partId && orderStatus(o) === status).reduce((sum, o) => sum + o.quantity, 0);
// How many of a part the team is waiting on from the order list.
const onOrder = (partId) => ordering(partId, 'need') + ordering(partId, 'ordered');
// None of the part has arrived yet: the team has none and some are on order.
const waiting = (partId) => onOrder(partId) > 0 && !state.parts.find((p) => p.id === partId).quantity;
// A make list item is to make (no status), being made, or made.
const buildStatus = (build) => build.status ?? 'need';
const BUILD_TABS = [['need', 'Not started'], ['making', 'In progress'], ['made', 'Complete']];
// How many of a part are on the make list with this status.
const making = (partId, status) => state.builds.filter((b) => b.partId === partId && buildStatus(b) === status).reduce((sum, b) => sum + b.quantity, 0);
// The Made by filter: bought parts, every made part, or one way of making them.
const madeMatches = (part, filter) => (filter === 'bought' ? !part.made : filter === 'made' ? Boolean(part.made) : part.made === filter);
// The inventory part's free count (what projects and packed lists aren't using) is down to its "Low stock at" quantity
// or below. Parts without one are never low.
const lowStock = (partId) => {
  const part = state.parts.find((p) => p.id === partId);
  return part.minQuantity != null && part.quantity - inUse(partId) <= part.minQuantity;
};
// Numeric so "Bin 2" sorts before "Bin 10".
const naturalCompare = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Firebase errors only say "Error (auth/…)" or "Missing or insufficient permissions", so these get their own words.
const ERROR_MESSAGES = {
  'auth/invalid-credential': 'Wrong email or password.',
  'auth/wrong-password': 'Wrong email or password.',
  'auth/user-not-found': 'Wrong email or password.',
  'auth/invalid-email': 'That email address isn’t valid.',
  'auth/email-already-in-use': 'There’s already an account with that email. Sign in instead.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
  'auth/network-request-failed': 'Can’t reach the server. Check your internet connection.',
  // Firestore's code for something it can't do offline, like reading what this device hasn't stored yet.
  unavailable: 'That needs an internet connection. Try again once you’re back online.',
  // Usually a new version of the app that needs the new firestore.rules.
  'permission-denied': 'The server didn’t allow that change. If the app was just updated, ask your team admin to publish the latest firestore.rules (see SETUP.md).',
};

const ERROR_MS = 10000;
let errorTimer;

// Shows a message at the top of the screen, over any dialog, for a few seconds, so it doesn't stay up after the problem is fixed.
// × hides it sooner. A notice (good news) is drawn plain instead of red.
function showBanner(text, { link, linkText, notice = false } = {}) {
  const banner = document.getElementById('error');
  banner.textContent = text;
  banner.classList.toggle('notice', notice);
  if (link) banner.append(' ', Object.assign(document.createElement('a'), { href: link, target: '_blank', rel: 'noopener', textContent: linkText }));
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'close', textContent: '×', onclick: () => hideBanner(banner) });
  close.setAttribute('aria-label', 'Dismiss');
  banner.append(close);
  clearTimeout(banner.closeTimer);
  banner.classList.remove('closing');
  // A popover sits above open dialogs; showing it again puts it above one opened since.
  if (banner.matches(':popover-open')) banner.hidePopover();
  banner.showPopover();
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => hideBanner(banner), ERROR_MS);
}

// The banner lifts away (.closing in style.css) before it's hidden.
function hideBanner(banner) {
  if (!banner.matches(':popover-open') || banner.classList.contains('closing')) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return banner.hidePopover();
  banner.classList.add('closing');
  banner.closeTimer = setTimeout(() => {
    banner.classList.remove('closing');
    banner.hidePopover();
  }, 200);
}

function showError(error) {
  showBanner(ERROR_MESSAGES[error.code] ?? error.message.replace(/^Firebase: /, '').replace(/\s*\(.*\)\.?$/, ''), error);
}

const showNotice = (text) => showBanner(text, { notice: true });

// A field left empty or filled in wrong is outlined red with the app's banner, instead of the browser's bubble.
// Only the first such field of a form gets focus and the message.
document.addEventListener('invalid', (e) => {
  e.preventDefault();
  const field = e.target;
  field.classList.add('invalid');
  field.addEventListener('input', () => field.classList.remove('invalid'), { once: true });
  if (field.form && [...field.form.elements].find((f) => !f.validity.valid) !== field) return;
  field.focus();
  showError(new Error(field.validity.valueMissing ? 'Fill in the field marked in red.' : 'Check the field marked in red.'));
}, true);

// An error that links to where it can be fixed, like a page of the team's Firebase project.
const errorWithLink = (message, link, linkText) => Object.assign(new Error(message), { link, linkText });

// Asks for a line of text over whatever dialog is open. The Windows app has no prompt(), so the app uses this instead.
// Resolves with the trimmed text, or '' when cancelled. `value` fills the box to start with.
function ask(question, value = '') {
  const dialog = document.getElementById('ask');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <label>${esc(question)}<input name="answer" value="${esc(value)}" /></label>
      <div class="row">
        <button value="ok">OK</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  dialog.returnValue = ''; // Escape keeps the last returnValue
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok' ? dialog.querySelector('input').value.trim() : ''), { once: true });
  });
}

// Asks a yes or no question over whatever dialog is open, in place of the browser's confirm(). Resolves true for `yes`.
// `danger` draws the yes button red, for things that delete or remove. `no` names the other button.
function askConfirm(question, yes, { danger = false, no = 'Cancel' } = {}) {
  const dialog = document.getElementById('ask');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <p>${esc(question)}</p>
      <div class="row">
        <button value="yes" ${danger ? 'class="danger"' : ''}>${esc(yes)}</button>
        <button value="no" class="secondary">${esc(no)}</button>
      </div>
    </form>`;
  dialog.returnValue = ''; // Escape keeps the last returnValue
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

// A heading and a paragraph of HTML with an OK button, over whatever dialog is open.
function showMessage(heading, html) {
  const dialog = document.getElementById('ask');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>${esc(heading)}</h2>
      <p>${html}</p>
      <div class="row"><button value="ok">OK</button></div>
    </form>`;
  dialog.showModal();
}

function saveConnection(connection) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(connection));
  state.connection = connection;
}

// A team picked on the first screens opens without reloading the page: the screen stays until Firebase says whether this device
// is signed in to the team, then the sign-in form (or the inventory) takes over, with no loading screen in between.
function openNewTeam(connection) {
  if (state.connection) return; // a second click while the first was still finding the team
  sessionStorage.removeItem(SETUP_DRAFT_KEY);
  saveConnection(connection);
  openTeam();
}

// The join secret is only needed to join. Once in, this device forgets it, so the next person to use it can't join with it.
function forgetSecret() {
  if (!state.connection.secret) return;
  delete state.connection.secret;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.connection));
}

function forgetConnection() {
  localStorage.removeItem(STORAGE_KEY);
  location.hash = '';
  // Starting over takes a reload. First what's on the screen fades out, leaving its cards, which then glide into the welcome
  // screen's once it's back (showScreen).
  const main = app.querySelector(':scope > main');
  if (!main?.dataset.screen || matchMedia('(prefers-reduced-motion: reduce)').matches) return location.reload();
  sessionStorage.setItem(SCREEN_IN_KEY, JSON.stringify(screenPlaces(main)));
  const content = [...main.children].flatMap((el) => (el.matches('.card[data-glide]') ? [...el.children] : el.matches('.guides-link') ? [] : [el]));
  const fades = content.map((el) => el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 120, easing: 'ease-in', fill: 'forwards' }));
  Promise.all(fades.map((fade) => fade.finished)).then(() => location.reload());
}
const SCREEN_IN_KEY = 'ftc-inventory-screen-in';

// ---------- screens ----------

// Grey placeholder rows built like part rows (rowHtml), with the same cells and controls, so nothing jumps when the parts
// arrive: photo, name and a tag, the − count + stepper, Add to, and on phones the card's location and part # lines.
const skeletonRows = () => [70, 45, 60, 80, 50, 65].map((width) => `
  <tr class="loading" aria-hidden="true">
    <td class="name"><div class="with-photo">
      <div class="skeleton row-photo"></div>
      <div><div class="skeleton line" style="width: ${width * 2}px; max-width: 100%"></div><div class="tags"><div class="skeleton pill"></div></div></div>
    </div></td>
    <td class="card-meta"><span><div class="skeleton" style="width: ${width + 10}%"></div></span><span><div class="skeleton" style="width: 45%"></div></span></td>
    <td data-label="Part #"><div class="skeleton"></div><div class="skeleton short"></div></td>
    <td data-label="Qty" class="qty"><span class="skeleton step"></span><span class="skeleton count"></span><span class="skeleton step"></span></td>
    <td data-label="In use"><div class="skeleton add-to"></div></td>
    <td data-label="Location"><div class="skeleton"></div></td>
    <td data-label="Supplier"><div class="skeleton"></div></td>
    <td data-label="Category"><div class="skeleton"></div></td>
  </tr>`).join('');

// The main inventory's column headers, shown while the real ones wait for the parts.
const skeletonHead = ['Item', 'Part #', 'Qty', 'In use', 'Location', 'Supplier', 'Category'].map((label) => `<th>${label}</th>`).join('');

// Shown while signing in and joining the team: the inventory screen with its controls disabled and grey bars for the data.
function renderLoading() {
  app.innerHTML = `<main aria-busy="true" aria-label="Loading inventory">
    <header>
      ${lockup(esc(state.connection.teamName))}
      <div class="row">
        <button class="secondary" disabled>${ICON_SCAN}<span>Scan</span></button>
        <button class="icon" disabled aria-label="Menu">${ICON_MENU}</button>
      </div>
    </header>
    <div class="projectpick">
      <div class="projectmenu"><button id="project" class="secondary" disabled><span class="skeleton"></span></button></div>
    </div>
    <div class="toolbar">
      <input type="search" placeholder="Search parts…" disabled />
      <button class="secondary" disabled>${ICON_FILTER}<span>Filters</span></button>
      <button class="icon" disabled aria-label="More">${ICON_MORE}</button>
      <button disabled>${ICON_PLUS}<span>Add part</span></button>
    </div>
    <table>
      <thead><tr>${skeletonHead}</tr></thead>
      <tbody>${skeletonRows()}</tbody>
    </table>
  </main>`;
}

// The team's program and number, as on the welcome screen's forms.
const teamFields = () => `
  <div class="teamid">
    <select name="program" aria-label="Program">${PROGRAMS.map((p) => `<option>${p}</option>`).join('')}</select>
    <input name="teamNumber" required inputmode="numeric" pattern="[1-9][0-9]{0,5}" placeholder="Team number, e.g. 12345" />
  </div>`;

// The join QR code holds the join link (…#join=CODE); anything else is taken as a typed join code.
const joinCodeFrom = (text) => new URLSearchParams(text.split('#')[1]).get('join') ?? text;

function renderWelcome() {
  showScreen('welcome', `
    <main class="center wide">
      ${lockup('FTC Ultimate')}
      <p id="error" class="error" role="alert" popover="manual"></p>
      <div class="card split" data-glide="team">
        <form id="signin">
          <h2>Sign in to your team</h2>
          ${teamFields()}
          <p id="unregistered" class="field-note" role="alert" hidden></p>
          <button>Next</button>
        </form>
        <form id="join">
          <h2>New to the team?</h2>
          <input name="code" required autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="Paste your join code" aria-label="Join code" />
          <div class="row">
            <button>Join team</button>
            <button type="button" id="scan-join" class="secondary">Scan QR</button>
          </div>
        </form>
      </div>
      <div class="card" data-glide="setup">
        <h2>Set up a new team</h2>
        <button id="setup" class="secondary">Start setup</button>
      </div>
      <div class="card">
        <h2>Just looking?</h2>
        <button id="demo" class="secondary">Try the demo</button>
      </div>
      ${GUIDES_LINK}
    </main>
    <dialog id="dialog"></dialog>`);

  app.querySelector('#demo').onclick = () => { location.search = 'demo'; };
  app.querySelector('#setup').onclick = renderSetup;
  app.querySelector('#signin').onsubmit = async (e) => {
    e.preventDefault();
    const note = e.target.querySelector('#unregistered');
    const { program, teamNumber } = e.target;
    note.hidden = true;
    try {
      const number = Number(teamNumber.value);
      openNewTeam({ ...await findTeam(await findTeamProject(program.value, number)), program: program.value, teamNumber: number, role: 'member' });
    } catch (error) {
      if (error.code !== 'team-unregistered') return showError(error);
      // Not on the hub's list: say so right under the number box, outlined red until it changes.
      note.innerHTML = `Team ${Number(teamNumber.value)} isn’t registered yet.<br>Use <strong>Set up a new team</strong> below, or a join code.`;
      note.hidden = false;
      teamNumber.classList.add('invalid');
      teamNumber.focus();
      teamNumber.addEventListener('input', () => { teamNumber.classList.remove('invalid'); note.hidden = true; }, { once: true });
    }
  };
  app.querySelector('#join').onsubmit = async (e) => {
    e.preventDefault();
    try {
      openNewTeam({ ...await decodeJoinCode(e.target.code.value), role: 'member' });
    } catch (error) {
      showError(error);
    }
  };
  app.querySelector('#scan-join').onclick = () => scanCode(app.querySelector('#dialog'), 'Scan the join QR code', 'Point the camera at your team’s join QR code.')
    .then((text) => {
      if (!text) return;
      const form = app.querySelector('#join');
      form.code.value = joinCodeFrom(text);
      form.requestSubmit();
    }).catch(showError);
}

// The setup steps in short, with the details in SETUP.md. Creating the team first checks the Firebase project (see setup.js).
function renderSetup() {
  showScreen('setup', `
    <main class="center wide">
      ${lockup('FTC Ultimate', 'div')}
      <h1>Set up a new team</h1>
      <p id="error" class="error" role="alert" popover="manual"></p>
      <div class="card" data-glide="setup">
        <ol class="steps">
          <li>Create a free project at <a href="https://console.firebase.google.com" target="_blank" rel="noopener">console.firebase.google.com</a>.</li>
          <li>In Authentication, turn on <strong>Email/Password</strong> sign-in.</li>
          <li>Create a <strong>Firestore</strong> database in production mode. In its <strong>Rules</strong> tab, replace everything with the app’s rules and click <strong>Publish</strong>.
            <button type="button" id="copy-rules" class="secondary">Copy rules</button></li>
          <li>In Project settings, add a web app (<code>&lt;/&gt;</code>) and copy its <code>firebaseConfig</code>.</li>
        </ol>
        <p class="muted small"><a href="${SETUP_URL}" target="_blank" rel="noopener">Detailed setup steps</a></p>
      </div>
      <form id="create" class="card" data-glide="team">
        <h2>Create your team</h2>
        <input name="teamName" required maxlength="200" placeholder="Team name, e.g. 12345 Example Team" />
        ${teamFields()}
        <textarea name="config" rows="6" required placeholder="Paste your firebaseConfig here"></textarea>
        <p id="config-note" class="field-note" role="status" hidden></p>
        <ul id="checks" class="checks" aria-live="polite" hidden></ul>
        <button>Create team</button>
      </form>
      <button id="back" class="link">Back</button>
      ${GUIDES_LINK}
    </main>`);

  copyButton(app.querySelector('#copy-rules'), RULES);
  const form = app.querySelector('#create');
  app.querySelector('#back').onclick = () => {
    clearInterval(form.recheck);
    sessionStorage.removeItem(SETUP_DRAFT_KEY);
    renderWelcome();
  };
  // The logo shows the team name as it's typed, the way the team's own screens will, so it slides straight on to the sign-in.
  const logoName = app.querySelector('.lockup .name');
  form.teamName.oninput = () => { logoName.textContent = form.teamName.value.trim() || 'FTC Ultimate'; };
  const list = app.querySelector('#checks');
  const note = app.querySelector('#config-note');
  // A pasted config is read straight away: green with its project, or red with what's missing. Checking it against Firebase
  // waits for Create team. Any change hides the last check's ticks, which no longer match.
  form.config.oninput = () => {
    clearInterval(form.recheck);
    list.hidden = true;
    const text = form.config.value.trim();
    note.hidden = !text;
    if (!text) return;
    try {
      note.innerHTML = `${ICON_TICK}<span>Found project <strong>${esc(parseFirebaseConfig(text).projectId)}</strong></span>`;
      note.classList.add('ok');
    } catch (error) {
      note.textContent = error.message;
      note.classList.remove('ok');
    }
  };
  // What's typed stays until the team is made, through a refresh or a trip to the Firebase console in this tab (see start).
  const fields = ['teamName', 'program', 'teamNumber', 'config'];
  const draft = JSON.parse(sessionStorage.getItem(SETUP_DRAFT_KEY) ?? 'null');
  if (draft) {
    for (const name of fields) form[name].value = draft[name] ?? '';
    form.teamName.oninput();
    form.config.oninput();
  }
  form.addEventListener('input', () => sessionStorage.setItem(SETUP_DRAFT_KEY, JSON.stringify(Object.fromEntries(fields.map((name) => [name, form[name].value])))));
  form.onsubmit = async (e) => {
    e.preventDefault();
    clearInterval(form.recheck);
    const button = e.submitter;
    button.disabled = true;
    button.textContent = 'Checking your Firebase project…';
    let creating = false;
    try {
      const config = parseFirebaseConfig(form.config.value);
      note.hidden = true; // the first tick says the same
      const team = { program: form.program.value, teamNumber: Number(form.teamNumber.value) };
      const problems = await runSetupChecks(list, config);
      if (problems.some((problem) => problem.step)) recheckSetup(form, config, problems, button);
      const signInExisting = list.querySelector('#signin-existing');
      if (signInExisting) signInExisting.onclick = () => (signInExisting.hasAttribute('data-deleted')
        // Its join info was blanked, so the pasted config opens it; the admin's sign-in puts the join info back (see openTeam).
        ? openNewTeam({ config, teamName: form.teamName.value.trim() || 'Your team', ...team, role: 'owner', restoring: true })
        : findTeam(config.projectId).then((found) => openNewTeam({ ...found, ...team, role: 'member' })).catch(showError));
      if (problems.length) return;
      // Every step ticked: the ticks pulse in a wave and there's a moment to see them all green, then on to the admin account.
      creating = true;
      list.classList.add('all-ok');
      button.textContent = 'Creating your team…';
      await pause(900);
      openNewTeam({ config, secret: newSecret(), teamName: form.teamName.value.trim(), ...team, role: 'owner' });
    } catch (error) {
      list.hidden = true;
      showError(error);
    } finally {
      if (!creating) {
        button.disabled = false;
        button.textContent = 'Create team';
      }
    }
  };
}

const ICON_TICK = '<svg class="tick-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 10.5l3 3 6-7" /></svg>';
const ICON_CROSS = '<svg class="tick-icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 6.5l7 7M13.5 6.5l-7 7" /></svg>';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms));

// The setup steps Create team checks, in order. A step after a failed one in the same check can't be known yet.
const SETUP_CHECKS = [
  { name: 'project', waiting: 'Finding your Firebase project', done: (config) => `Found project <strong>${esc(config.projectId)}</strong>`, later: '' },
  { name: 'auth', waiting: 'Checking Email/Password sign-in', done: () => 'Email/Password sign-in is on', later: 'Email/Password sign-in: checked once the project is found' },
  { name: 'database', waiting: 'Looking for the Firestore database', done: () => 'Firestore database is ready', later: '' },
  { name: 'rules', waiting: 'Checking the rules', done: () => 'The app’s rules are published', later: 'The app’s rules: checked once there’s a database' },
];

// Shows each setup step with a spinner, then ticks them off in order as Firebase answers, a beat apart so each one is seen.
// Resolves with the problems found (empty when the project is ready).
async function runSetupChecks(list, config) {
  list.innerHTML = SETUP_CHECKS.map(({ name, waiting }) => `<li data-check="${name}" data-state="wait"><span class="tick"></span><span>${waiting}…</span></li>`).join('');
  list.classList.remove('all-ok');
  list.hidden = false;
  const auth = authProblem(config);
  const database = databaseProblem(config.projectId);
  // A failure is thrown where it's awaited; this keeps the other check's from going unhandled meanwhile.
  [auth, database].forEach((check) => check.catch(() => {}));
  const start = performance.now();
  const problems = [];
  for (const [i, check] of SETUP_CHECKS.entries()) {
    const problem = await (i < 2 ? auth : database);
    await pause(start + 500 + i * 450 - performance.now());
    const row = list.querySelector(`[data-check="${check.name}"]`);
    const before = problem && SETUP_CHECKS.findIndex((c) => c.name === problem.check) < i;
    const state = !problem || (problem.check !== check.name && !before) ? 'ok' : before ? 'later' : problem.existingTeam ? 'team' : 'bad';
    row.dataset.state = state;
    if (state === 'bad' || state === 'team') problems.push(problem);
    row.innerHTML = `<span class="tick">${state === 'ok' || state === 'team' ? ICON_TICK : state === 'bad' ? ICON_CROSS : ''}</span><span>${
      state === 'ok' ? check.done(config)
        : state === 'later' ? check.later
          : `${problem.step ? `<strong>Step ${problem.step}:</strong> ` : ''}${esc(problem.text)}
            ${problem.page ? `<a href="${esc(consolePage(config.projectId, problem.page))}" target="_blank" rel="noopener">Fix it in Firebase</a>` : ''}
            ${problem.existingTeam ? `<button type="button" id="signin-existing" class="link inline"${problem.deleted ? ' data-deleted' : ''}>${problem.deleted ? 'Bring it back (its admin)' : 'Sign in to it'}</button>` : ''}`}</span>`;
  }
  if (problems.some((problem) => problem.step)) list.insertAdjacentHTML('beforeend', '<li class="muted again">Fix the steps in red. They’re checked again every few seconds, so this list updates by itself.</li>');
  return problems;
}

const RECHECK_MS = 5000;

// While a step is red, the setup is checked again quietly every few seconds. Once Firebase answers differently (a step was fixed,
// or a new database or rules finally show up), the checks run again on screen, and go on to make the team if all pass.
function recheckSetup(form, config, problems, button) {
  const key = (list) => list.map((problem) => problem.text).join('\n');
  const was = key(problems);
  let busy = false;
  clearInterval(form.recheck);
  form.recheck = setInterval(async () => {
    if (!form.isConnected) return clearInterval(form.recheck);
    if (document.hidden || busy) return;
    busy = true;
    try {
      const now = (await Promise.all([authProblem(config), databaseProblem(config.projectId)])).filter(Boolean);
      if (form.isConnected && !button.disabled && key(now) !== was) {
        clearInterval(form.recheck);
        form.requestSubmit(button);
      }
    } catch {
      // Offline for a moment: the next check tries again.
    } finally {
      busy = false;
    }
  }, RECHECK_MS);
}

function renderSignIn() {
  const owner = state.connection.role === 'owner';
  // Signing in by team number brings no join code, so there's no account to create.
  const canJoin = Boolean(state.connection.secret);
  showScreen('signin', `
    <main class="center">
      ${lockup(esc(state.connection.teamName))}
      <p class="muted">${!canJoin ? 'Sign in with your email and password.' : owner ? 'Create the admin account for your team.' : 'Sign in, or create an account if this is your first time.'}</p>
      <p id="error" class="error" role="alert" popover="manual"></p>
      <form id="auth" class="card" data-glide="team">
        ${canJoin ? '<input name="username" maxlength="40" autocomplete="nickname" placeholder="Your name (for new accounts)" />' : ''}
        <input name="email" type="email" required autocomplete="email" placeholder="Email" />
        <div class="password">
          <input name="password" type="password" required autocomplete="current-password" placeholder="Password" />
          <button type="button" id="toggle-password" class="secondary" aria-label="Show password">Show</button>
        </div>
        ${canJoin ? `<label class="check"><input name="privacy" type="checkbox" /><span>I accept the <a href="${PRIVACY_URL}" target="_blank" rel="noopener">privacy policy</a> (first time on this team)</span></label>` : ''}
        ${canJoin ? `<div class="row">
          <button name="action" value="up">Create account</button>
          <button name="action" value="in" class="secondary">Sign in</button>
        </div>` : '<button name="action" value="in">Sign in</button>'}
        <button type="button" id="reset" class="link">Forgot password?</button>
      </form>
      <button id="switch" class="link">Use a different team</button>
      ${GUIDES_LINK}
    </main>`);
  if (state.signInError) showError(state.signInError);
  state.signInError = null;

  const form = app.querySelector('#auth');
  app.querySelector('#toggle-password').onclick = (e) => {
    const hidden = form.password.type === 'password';
    form.password.type = hidden ? 'text' : 'password';
    e.target.textContent = hidden ? 'Hide' : 'Show';
    e.target.setAttribute('aria-label', hidden ? 'Hide password' : 'Show password');
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { username, email, password } = form;
    state.acceptedPrivacy = Boolean(form.privacy?.checked);
    try {
      if (e.submitter.value === 'up') {
        if (!username.value.trim()) throw new Error('Enter your name so teammates know who you are.');
        if (password.value.length < 8) throw new Error('Use a password with at least 8 characters.');
        if (!form.privacy.checked) throw new Error('Accept the privacy policy to create an account.');
        state.newName = username.value.trim();
        const { user } = await fb.signUp(email.value, password.value);
        await fb.sendVerification(user);
      }
      else await fb.signIn(email.value, password.value);
    } catch (error) {
      showError(AUTH_OFF_CODES.includes(error.code)
        ? errorWithLink('Email sign-in isn’t turned on in this team’s Firebase project. The team admin needs to turn it on (setup step 2).',
          consolePage(state.connection.config.projectId, AUTH_PAGE), 'Open Authentication')
        : error);
    }
  };
  app.querySelector('#reset').onclick = async () => {
    if (!form.email.value) return showError(new Error('Enter your email first.'));
    try {
      await fb.resetPassword(form.email.value);
      showNotice('Password reset email sent.');
    } catch (error) {
      showError(error);
    }
  };
  app.querySelector('#switch').onclick = forgetConnection;
}

const VERIFY_CHECK_MS = 3000;

// Shown to someone joining with an email they haven't confirmed yet. Members who already joined never see it.
// Checks every few seconds while the app is on screen, and moves on by itself once the link is opened.
function renderVerify(user, onVerified) {
  showScreen('verify', `
    <main id="verify" class="center">
      ${lockup('FTC Ultimate', 'div')}
      <h1>Check your email</h1>
      <p>We sent a link to <strong class="email">${esc(user.email)}</strong>. Open it to confirm it’s your email. This screen moves on by itself once you have.</p>
      <p class="muted">Not there? Check your spam or junk folder.</p>
      <p id="error" class="error" role="alert" popover="manual"></p>
      <div class="card" data-glide="team">
        <button id="resend" class="secondary">Send it again</button>
      </div>
      <button id="different" class="link">Use a different email</button>
      ${GUIDES_LINK}
    </main>`);
  let checking = false;
  const timer = setInterval(async () => {
    if (!app.querySelector('#verify')) return clearInterval(timer);
    if (document.hidden || checking) return;
    checking = true;
    try {
      if (await fb.checkVerified(user)) {
        clearInterval(timer);
        // A moment to see it worked before the team opens.
        const main = app.querySelector('#verify');
        main.classList.add('confirmed');
        main.querySelector('h1').innerHTML = `<span class="done-tick">${ICON_TICK}</span>Email confirmed`;
        main.querySelector('p').textContent = `Thanks! Taking you to ${state.connection.teamName}…`;
        main.querySelectorAll('#resend, #different').forEach((button) => { button.disabled = true; });
        await pause(1400);
        onVerified();
      }
    } catch (error) {
      showError(error);
    } finally {
      checking = false;
    }
  }, VERIFY_CHECK_MS);
  app.querySelector('#resend').onclick = async () => {
    try {
      await fb.sendVerification(user);
      showNotice(`Sent again to ${user.email}.`);
    } catch (error) {
      showError(error);
    }
  };
  app.querySelector('#different').onclick = () => fb.logOut();
}

// The first time someone is on the team, over the inventory: the cube builds itself with a burst, then the team's name.
// The admin who just created the team gets its first steps; someone who just joined is welcomed by name.
function showArrival(kind, name) {
  const created = kind === 'created';
  const teammates = () => {
    const others = state.members.filter((m) => m.uid !== state.user.uid).length;
    return !others ? '' : others === 1 ? '1 teammate is already here.' : `${others} teammates are already here.`;
  };
  const dialog = Object.assign(document.createElement('dialog'), { className: 'arrival' });
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <div class="arrival-cube" aria-hidden="true">${CUBE}${'<i></i>'.repeat(12)}</div>
      <p class="eyebrow">${created ? 'Team created' : 'You’re in'}</p>
      <h2>${created ? esc(state.connection.teamName) : `Welcome to the team, ${esc(name)}`}</h2>
      ${created ? `<p class="muted">You’re the admin. Teammates can scan this to join:</p>
        <div class="arrival-qr"><canvas width="240" height="240" aria-label="Join QR code"></canvas></div>
        <div class="arrival-steps">
          <button type="button" id="arrival-link" disabled>Copy join link</button>
          <button value='[data-tab="locations"]' class="secondary">Add locations</button>
          <button value="#add" class="secondary">${ICON_PLUS}<span>Add parts</span></button>
        </div>
        <button value="" class="link">Look around first</button>`
    : `<p class="muted">You’re on <strong>${esc(state.connection.teamName)}</strong>.<span class="teammates"> ${teammates()}</span></p>
        <button value="">Let’s go</button>
        <button value="tour" class="secondary">Take a quick tour</button>`}
    </form>`;
  // The join QR, big enough to scan from across the table. The join code's secret comes from the team, since this device
  // has already forgotten the one it was set up with (see forgetSecret).
  if (created && !DEMO) fb.getTeam().then(async (team) => {
    const link = `${WEB_URL}#join=${encodeJoinCode({ projectId: state.connection.config.projectId, secret: team.secret })}`;
    await QRCode.toCanvas(dialog.querySelector('canvas'), link, { width: 240, margin: 2 });
    const copy = dialog.querySelector('#arrival-link');
    copyButton(copy, link);
    copy.disabled = false;
  }).catch(showError);
  dialog.querySelectorAll('.arrival-cube i').forEach((dot, i) => dot.style.setProperty('--a', `${i * 30}deg`));
  app.append(dialog);
  // The count fills in once the team's members arrive.
  state.onMembersChange = () => { const span = dialog.querySelector('.teammates'); if (span) span.textContent = ` ${teammates()}`; };
  dialog.addEventListener('close', () => {
    state.onMembersChange = null;
    const next = dialog.returnValue;
    // After its closing fade has copied it (see fadeClosedDialog), so the next dialog opens over the inventory.
    setTimeout(() => dialog.remove());
    if (next === 'tour') startTour();
    else if (next) app.querySelector(next)?.click();
  }, { once: true });
  playWelcome(created, name).then(() => {
    dialog.classList.add('after-welcome');
    dialog.showModal();
  });
}

// The first sign-in's welcome, over the whole screen, before the arrival card: the contour map ripples out from the middle,
// the cube's three faces fly together and light up with a burst, then "Welcome to" and the team's name letter by letter.
// About 5 s (the finished screen stays up about 2 s), and it can't be skipped by accident: it only ever plays once. Left out for people who prefer reduced motion.
const WELCOME_MS = 4800;

function playWelcome(created, name) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  const letters = (text) => Array.from(text).map((c, i) => `<span style="--i: ${i}">${c === ' ' ? '&nbsp;' : esc(c)}</span>`).join('');
  const intro = Object.assign(document.createElement('div'), { id: 'welcome', className: 'welcome' });
  intro.setAttribute('role', 'status');
  intro.innerHTML = `
    <div class="welcome-map" aria-hidden="true"></div>
    <div class="welcome-rings" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="welcome-cube" aria-hidden="true">${CUBE_MARK}${'<b></b>'.repeat(24)}</div>
    <p class="welcome-eyebrow">${created ? 'Your team is ready' : 'Welcome to'}</p>
    <h1 class="welcome-team" aria-label="${esc(state.connection.teamName)}">${letters(state.connection.teamName)}</h1>
    <p class="welcome-hello">${created ? `You’re the admin, ${esc(name)}` : `Glad you’re here, ${esc(name)}`}</p>`;
  intro.querySelectorAll('.welcome-cube b').forEach((spark, i) => {
    spark.style.setProperty('--a', `${i * 15 + (i % 2) * 7}deg`);
    spark.style.setProperty('--d', `${90 + (i * 37) % 70}px`);
  });
  // It starts held on its first frame (the plain map) until the page is calm, a dozen smooth frames in a row (at most 3 s),
  // so the inventory loading under it can't make it jump past its start.
  intro.classList.add('held');
  document.body.append(intro);
  return new Promise((done) => {
    const play = () => {
      intro.classList.remove('held');
      setTimeout(() => {
        intro.classList.add('leaving');
        setTimeout(() => intro.remove(), 450);
        done();
      }, WELCOME_MS);
    };
    const start = performance.now();
    const settle = (calm, last) => requestAnimationFrame((now) => {
      calm = now - last < 34 ? calm + 1 : 0;
      if (calm >= 12 || now - start > 3000) play();
      else settle(calm, now);
    });
    settle(0, start);
  });
}

// A new member's quick tour: a spotlight moves over each main control in turn, with a line about it. A step with a menu
// opens that menu and points at an item in it.
const TOUR = [
  ['#search', 'Search', 'Find any part by its name, part number or tag.'],
  ['#add', 'Add part', 'Add a part to the inventory. Pick it from the built-in catalog of FTC parts, or type your own.'],
  ['#scan', 'Scan', 'Scan a part’s QR label or a package’s barcode to jump straight to it.'],
  ['.tabs', 'Tabs', 'Switch between the inventories, orders, the make list and locations.'],
  ['#main-menu-toggle', 'Menu', 'Your team, the change log, backups and the light theme are in here.'],
  ['#help', 'Help', 'The full guide to everything in the app, step by step with pictures. It’s always here in the menu.', '#main-menu-toggle'],
];

function startTour() {
  // Only what's on screen at this size, so a step never points at nothing.
  const steps = TOUR.filter(([selector, , , menu]) => app.querySelector(menu ?? selector)?.getClientRects().length);
  if (!steps.length) return;
  const dialog = Object.assign(document.createElement('dialog'), { className: 'tour' });
  dialog.innerHTML = `
    <div class="tour-spot" aria-hidden="true"></div>
    <form method="dialog" class="tour-bubble card">
      <p class="eyebrow"></p>
      <h2></h2>
      <p class="tour-text"></p>
      <div class="tour-actions">
        <button value="skip" class="link">Skip tour</button>
        <button type="button" id="tour-back" class="secondary">Back</button>
        <button type="button" id="tour-next">Next</button>
      </div>
    </form>`;
  app.append(dialog);
  const spot = dialog.querySelector('.tour-spot');
  const bubble = dialog.querySelector('.tour-bubble');
  let at = 0;
  const place = () => {
    const target = app.querySelector(steps[at][0]);
    target.scrollIntoView({ block: 'nearest' });
    const r = target.getBoundingClientRect();
    const pad = 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    // Below the control when there's room, else above it, kept inside the screen and clear of the spotlight.
    const gap = 14;
    const below = r.bottom + pad + gap + bubble.offsetHeight < innerHeight;
    const left = Math.min(Math.max(12, r.left + r.width / 2 - bubble.offsetWidth / 2), innerWidth - bubble.offsetWidth - 12);
    Object.assign(bubble.style, { left: `${left}px`, top: `${below ? r.bottom + pad + gap : r.top - pad - gap - bubble.offsetHeight}px` });
  };
  const show = async () => {
    const [, title, text, menu] = steps[at];
    // Its menu open (a tap on Back or Next closes menus), once it has finished opening, so the spotlight lands on the item.
    closeMenus();
    if (menu) {
      const button = app.querySelector(menu);
      showMenu(button, true);
      const list = app.querySelector(`#${button.getAttribute('aria-controls')}`);
      await Promise.all(list.getAnimations().map((a) => a.finished.catch(() => {})));
    }
    bubble.querySelector('.eyebrow').textContent = `${at + 1} of ${steps.length}`;
    bubble.querySelector('h2').textContent = title;
    bubble.querySelector('.tour-text').textContent = text;
    bubble.querySelector('#tour-back').hidden = at === 0;
    bubble.querySelector('#tour-next').textContent = at === steps.length - 1 ? 'Done' : 'Next';
    place();
    bubble.querySelector('#tour-next').focus();
  };
  bubble.querySelector('#tour-next').onclick = () => (at === steps.length - 1 ? dialog.close() : (at++, show()));
  bubble.querySelector('#tour-back').onclick = () => { at--; show(); };
  addEventListener('resize', place);
  dialog.addEventListener('close', () => {
    removeEventListener('resize', place);
    closeMenus();
    setTimeout(() => dialog.remove());
  }, { once: true });
  dialog.showModal();
  show();
  requestAnimationFrame(() => dialog.classList.add('ready')); // glides from the first step on, not in from the corner
}

function renderInventory() {
  app.innerHTML = `<main>
    <header>
      ${lockup(esc(state.connection.teamName))}
      <div class="row">
        <button id="scan" class="secondary">${ICON_SCAN}<span>Scan</span></button>
        <div class="menuwrap">
          <button id="main-menu-toggle" class="icon" aria-label="Menu" title="Menu" aria-haspopup="true" aria-expanded="false" aria-controls="main-menu">${ICON_MENU}<span class="new-dot" hidden></span></button>
          <div id="main-menu" class="menu right" hidden>
            <h3>History</h3>
            <button id="log" class="menu-item">${ICON_HISTORY}Change log</button>
            <button id="trash" class="menu-item">${ICON_TRASH}Trash</button>
            <h3>Backup</h3>
            <button id="export-backup" class="menu-item">${ICON_DOWNLOAD}Export backup</button>
            <button id="restore-backup" class="menu-item">${ICON_UPLOAD}Restore backup</button>
            <h3>Team and help</h3>
            <button id="invite" class="menu-item">${ICON_USERS}Team</button>
            <button id="bug" class="menu-item">${ICON_BUG}Report bug</button>
            <button id="feature" class="menu-item">${ICON_BULB}Request feature</button>
            <button id="whats-new" class="menu-item">${ICON_MEGAPHONE}What’s new<span class="new-dot" hidden></span></button>
            <a id="help" class="menu-item" href="${HELP_URL}" target="_blank" rel="noopener">${ICON_HELP}Help</a>
            <button id="shortcuts" class="menu-item keyboard-only">${ICON_KEYBOARD}Keyboard shortcuts</button>
            <hr />
            <button id="theme" class="menu-item" role="switch" aria-checked="${document.documentElement.dataset.theme === 'light'}">${ICON_SUN}Pain and suffering mode<span class="switch" aria-hidden="true"></span></button>
            <button id="signout" class="menu-item">${ICON_SIGNOUT}Sign out</button>
            <p class="menu-version">Version ${esc(__APP_VERSION__)}</p>
          </div>
        </div>
      </div>
    </header>
    <nav class="tabs" aria-label="Sections">
      ${TABS.map((tab) => `<button class="tab" data-tab="${tab.id}">${tab.icon}<span>${tab.label}</span></button>`).join('')}
    </nav>
    <p id="error" class="error" role="alert" popover="manual"></p>
    <dialog id="tabpage" class="tabpage"></dialog>
    <div id="inventory-page">
      <div class="projectpick">
        <div class="projectmenu menuwrap">
          <button id="project" class="secondary" aria-haspopup="true" aria-expanded="false" aria-controls="project-menu"><span class="skeleton"></span></button>
          <div id="project-menu" class="menu" hidden></div>
        </div>
      </div>
      <p id="packed-count" class="muted small" role="status" hidden></p>
      <div class="toolbar">
        <input id="search" type="search" placeholder="Search parts…" />
        <button id="filters-toggle" class="secondary" aria-expanded="false" aria-controls="filters">${ICON_FILTER}<span>Filters</span><b id="filter-count" hidden></b></button>
        <div class="menuwrap">
          <button id="more-toggle" class="icon" aria-label="More" title="More" aria-haspopup="true" aria-expanded="false" aria-controls="more-menu">${ICON_MORE}</button>
          <div id="more-menu" class="menu right" hidden>
            <button id="select" class="menu-item">${ICON_SELECT}Select parts</button>
            <button id="print-labels" class="menu-item">${ICON_QR}Print QR labels</button>
            <button id="print-inventory" class="menu-item">${ICON_PRINT}Print inventory</button>
            <button id="unpack-all" class="menu-item" hidden>${ICON_BOX}Unpack all</button>
            <button id="export-csv" class="menu-item">${ICON_DOWNLOAD}Export CSV</button>
            <button id="import" class="menu-item">${ICON_UPLOAD}Import spreadsheet</button>
          </div>
        </div>
        <button id="add" disabled>${ICON_PLUS}<span>Add part</span></button>
      </div>
      <div id="filters" class="filters" hidden>
        <div id="stats" class="stats" hidden></div>
        <div class="row">
          <span class="muted small">Filter</span>
          <select id="category" aria-label="Filter by category"></select>
          <select id="location" aria-label="Filter by location"></select>
          <select id="tag" aria-label="Filter by tag"></select>
          <select id="made" aria-label="Filter by made by"></select>
          <button id="low" class="secondary" aria-pressed="false">Low stock</button>
        </div>
        <div class="row">
          <span class="muted small">Sort</span>
          <select id="sort" aria-label="Sort by"></select>
          <button id="sort-dir" class="secondary" aria-label="Reverse sort order">Ascending</button>
          <select id="group" aria-label="Group by">
            <option value="">No grouping</option>
            <option value="category">Group by category</option>
            <option value="location">Group by location</option>
            <option value="supplier">Group by supplier</option>
          </select>
          <button id="reset-filters" class="link" hidden>Reset filters</button>
        </div>
      </div>
      <div id="bulkbar" class="viewbar" hidden>
        <span id="selected-count"></span>
        <button id="select-shown" class="secondary">Select all shown</button>
        <button id="select-none" class="secondary">Clear</button>
        <button id="bulk-edit">Edit selected</button>
        <button id="select-done" class="secondary">Done</button>
      </div>
      <table aria-busy="true">
        <thead><tr>${skeletonHead}</tr></thead>
        <tbody id="rows">${skeletonRows()}</tbody>
      </table>
      <button id="add-more" class="secondary accent" hidden></button>
      <div id="empty" hidden></div>
      <p id="elsewhere" class="muted center-text" hidden></p>
      <div id="getting-started" class="card getting-started" hidden>
        <div class="gs-head"><h2>Get your team started</h2><span id="gs-count" class="muted small"></span></div>
        <div class="gs-bar" aria-hidden="true"><span></span></div>
        <ul class="checks gs">
          <li data-step="parts" data-state="todo"><span class="tick"></span><div>
            <strong>Add your first parts</strong>
            <div class="row">
              <button data-start="#add">${ICON_PLUS}<span>Add part</span></button>
              <button data-start="#scan" class="secondary">Scan a package</button>
              <button data-start="#import" class="secondary">Import spreadsheet</button>
              <button id="add-kit" class="secondary">Add a starter kit</button>
            </div>
          </div></li>
          <li data-step="locations" data-state="todo"><span class="tick"></span><div>
            <strong>Add your locations</strong>
            <p class="muted small">Bins, shelves and boxes, so everyone knows where parts go.</p>
            <div class="row"><button data-start='[data-tab="locations"]' class="secondary">Add locations</button></div>
          </div></li>
          ${DEMO ? '' : `<li data-step="team" data-state="todo"><span class="tick"></span><div>
            <strong>Invite your team</strong>
            <p class="muted small">Teammates join with a code or QR from Team.</p>
            <div class="row"><button data-start="#invite" class="secondary">${ICON_USERS}<span>Invite your team</span></button></div>
          </div></li>`}
        </ul>
        <p id="gs-done" class="gs-done" hidden><span class="done-tick">${ICON_TICK}</span>You’re all set. Nice work!</p>
      </div>
    </div>
    <div id="toasts" class="toasts" role="status"></div>
    <dialog id="dialog"></dialog>
  </main>`;

  const dialog = app.querySelector('#dialog');
  wireMenus();
  app.querySelector('#project-menu').onclick = (e) => {
    if (e.target.closest('#new-project')) return openProjectDialog();
    const more = e.target.closest('[data-more]')?.dataset.more;
    if (more) return openListDialog(state.projects.find((p) => p.id === more));
    const id = e.target.closest('[data-project]')?.dataset.project;
    if (id) swapProject(id);
  };
  app.querySelector('#filters-toggle').onclick = toggleFilters;
  app.querySelector('.tabs').onclick = (e) => {
    const id = e.target.closest('[data-tab]')?.dataset.tab;
    if (id) leaveTab(id, () => { scrollTo(0, 0); showTab(id); });
  };
  // Tab widths shift as fonts load and the window resizes, so the sliding bar follows them.
  const tabsObserver = new ResizeObserver(placeTabBar);
  for (const button of app.querySelectorAll('.tabs [data-tab]')) tabsObserver.observe(button);
  app.querySelector('#trash').onclick = openTrashDialog;
  app.querySelector('#export-backup').onclick = () => exportBackup().catch(showError);
  app.querySelector('#restore-backup').onclick = chooseBackup;
  app.querySelector('#search').oninput = (e) => { state.search = e.target.value; renderRows(); };
  app.querySelector('#elsewhere').onclick = (e) => {
    const id = e.target.dataset.searchIn;
    if (id) swapProject(id, state.search);
  };
  app.querySelector('#category').onchange = (e) => reorderRows(() => { state.category = e.target.value; });
  app.querySelector('#location').onchange = (e) => reorderRows(() => { state.location = e.target.value; });
  app.querySelector('#tag').onchange = (e) => reorderRows(() => { state.tag = e.target.value; });
  app.querySelector('#made').onchange = (e) => reorderRows(() => { state.made = e.target.value; });
  app.querySelector('#low').onclick = () => reorderRows(() => { state.low = !state.low; });
  app.querySelector('#reset-filters').onclick = resetFilters;
  app.querySelector('#print-labels').onclick = openLabelsDialog;
  app.querySelector('#sort').onchange = (e) => reorderRows(() => Object.assign(state, { sort: e.target.value, sortDir: 1 }));
  app.querySelector('#sort-dir').onclick = () => reorderRows(() => { state.sortDir = -state.sortDir; });
  app.querySelector('#group').onchange = (e) => reorderRows(() => { state.group = e.target.value; });
  app.querySelector('#print-inventory').onclick = printInventory;
  app.querySelector('#unpack-all').onclick = unpackAll;
  app.querySelector('#export-csv').onclick = exportCsv;
  app.querySelector('#import').onclick = openImportDialog;
  app.querySelector('#select').onclick = () => { state.selected = new Set(); renderRows(); };
  app.querySelector('#select-shown').onclick = () => { visibleRows().forEach((p) => state.selected.add(p.id)); renderRows(); };
  app.querySelector('#select-none').onclick = () => { state.selected.clear(); renderRows(); };
  app.querySelector('#bulk-edit').onclick = openBulkEditDialog;
  app.querySelector('#select-done').onclick = () => { state.selected = null; renderRows(); };
  app.querySelector('#add').onclick = () => (currentProject().source ? openPicker() : openPartDialog(null, { location: state.location }));
  // The button after the last part adds another, the same way as the Add button at the top.
  app.querySelector('#add-more').onclick = () => app.querySelector('#add').click();
  app.querySelector('#scan').onclick = () => scanCode(dialog).then((text) => text && openScanned(text)).catch(showError);
  app.querySelector('#invite').onclick = () => openTeamDialog().catch(showError);
  app.querySelector('#log').onclick = openLogDialog;
  app.querySelector('#whats-new').onclick = () => openWhatsNewDialog().catch(showError);
  hasUnseenNews().then(showNewDots).catch(console.error);
  app.querySelector('#bug').onclick = () => openSendDialog({
    title: 'Report bug', label: 'What went wrong?', placeholder: 'What you did, what you expected, and what happened instead',
    goal: 'fix your issue', sent: 'Report submitted', send: sendBugReport,
  });
  app.querySelector('#feature').onclick = openFeatureRequest;
  app.querySelector('#shortcuts').onclick = openShortcuts;
  app.querySelector('#theme').onclick = (e) => {
    const theme = (localStorage.getItem(THEME_KEY) ?? 'dark') === 'light' ? 'dark' : 'light'; // the page's may not have changed yet
    localStorage.setItem(THEME_KEY, theme);
    // The whole screen crossfades into the other theme, unless motion is reduced.
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) setTheme(theme);
    else document.startViewTransition(() => setTheme(theme)).ready.catch(() => {}); // a quick second tap skips the first fade
    e.currentTarget.setAttribute('aria-checked', String(theme === 'light'));
  };
  // Restarts the app, since wiping the data kept on this device shuts down its connection to Firebase.
  app.querySelector('#signout').onclick = () => fb.logOut().then(fb.clearDeviceData)
    .then(() => location.assign(location.pathname), showError);
  // The rules banners (see status.js) open the steps here, where the rules can be copied.
  document.getElementById('rules-banner').onclick = (e) => { e.preventDefault(); openRulesDialog(false); };
  document.getElementById('open-rules-banner').onclick = (e) => { e.preventDefault(); openRulesDialog(true); };
  app.querySelector('#invite').hidden = DEMO;
  app.querySelector('#bug').hidden = DEMO;
  app.querySelector('#feature').hidden = DEMO;
  // Each getting-started button does what the same button or menu item does.
  app.querySelector('#getting-started').onclick = (e) => {
    const target = e.target.closest('[data-start]')?.dataset.start;
    if (target) app.querySelector(target).click();
  };
  app.querySelector('#add-kit').onclick = () => openKitDialog().catch(showError);
  app.querySelector('thead').onclick = (e) => {
    const key = e.target.closest('th')?.querySelector('[data-sort]')?.dataset.sort;
    if (!key) return;
    // Tapping the sorted column again reverses it.
    reorderRows(() => Object.assign(state, { sort: key, sortDir: key === state.sort ? -state.sortDir : 1 }));
  };
  // A photo that can't load (offline) leaves an empty space, so the names stay lined up.
  app.querySelector('#rows').addEventListener('error', (e) => (e.target.style.visibility = 'hidden'), true);
  wireTouchGestures();
  app.querySelector('#rows').onclick = (e) => {
    if (e.target.closest('a') || performance.now() - swipedAt < 400) return;
    if (e.target.dataset.project) return swapProject(e.target.dataset.project);
    const row = e.target.closest('tr[data-id]');
    if (!row) return;
    if (state.selected) return toggleSelected(row.dataset.id);
    const goto = e.target.closest('[data-goto]')?.dataset.goto;
    const orderPart = e.target.closest('[data-order-part]') && state.parts.find((p) => p.id === row.dataset.id);
    if (goto) return openListTab(...goto.split(':'), orderPart);
    if (e.target.closest('[data-add-to]')) return openAddToDialog(state.parts.find((p) => p.id === row.dataset.id));
    if (e.target.closest('[data-find]')) return findPart(state.parts.find((p) => p.id === row.dataset.id));
    if (e.target.dataset.packed) return setPacked(useOf(state.projectId, row.dataset.id), e.target.checked);
    if (e.target.dataset.tag) {
      state.tag = e.target.dataset.tag;
      return renderRows();
    }
    const delta = Number(e.target.dataset.delta);
    const current = currentProject();
    if (current.source) {
      const use = useOf(current.id, row.dataset.id);
      if (delta) buzz();
      if (delta) setUse(current.id, use.partId, use.quantity + delta);
      else openUseDialog(use);
    } else {
      if (delta) buzz();
      if (delta) changeQuantity(state.parts.find((p) => p.id === row.dataset.id), delta);
      else openPartDialog(state.parts.find((p) => p.id === row.dataset.id));
    }
  };

  wirePeek(app.querySelector('#rows'));
  renderRows();
  showTab(TABS.some((tab) => tab.id === localStorage.getItem(TAB_KEY)) ? localStorage.getItem(TAB_KEY) : 'inventories');
}

// ---------- hover preview ----------
// On desktops, resting the mouse on a part's name shows a small card beside it: a big photo, where it is, and all its notes.
const PEEK_DELAY = 450;

function wirePeek(rows) {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const peek = document.getElementById('peek') ?? document.body.appendChild(Object.assign(document.createElement('div'), { id: 'peek', className: 'peek card' }));
  peek.setAttribute('aria-hidden', 'true');
  peek.hidden = true;
  let timer = 0;
  let shown = null;
  const hide = () => {
    clearTimeout(timer);
    shown = null;
    peek.hidden = true;
  };
  rows.addEventListener('mouseover', (e) => {
    const cell = e.target.closest('tr[data-id] td.name');
    const id = cell?.parentElement.dataset.id;
    if (id === shown) return;
    hide();
    if (!cell) return;
    timer = setTimeout(() => {
      const part = state.parts.find((p) => p.id === id);
      const image = part && catalogImage(part.partNumber);
      if (!part || !cell.isConnected || state.selected || (!image && !part.notes && !placeText(part))) return;
      shown = id;
      peek.innerHTML = `${image ? catalogPhoto(image, 'peek-photo') : ''}
        <strong>${esc(part.name)}</strong>
        ${placeText(part) ? `<span class="peek-place">${ICON_PIN}${esc(placeText(part))}</span>` : ''}
        ${part.notes ? `<p class="muted small">${esc(part.notes)}</p>` : ''}`;
      peek.hidden = false;
      // Beside the name, or under it when there's no room on the right; never off the bottom of the window.
      const box = cell.getBoundingClientRect();
      const room = innerWidth - box.right - 12 >= peek.offsetWidth;
      const left = room ? box.right + 8 : Math.max(8, box.left);
      const top = room ? box.top : box.bottom + 6;
      peek.style.left = `${left}px`;
      peek.style.top = `${Math.max(8, Math.min(top, innerHeight - peek.offsetHeight - 8))}px`;
    }, PEEK_DELAY);
  });
  rows.addEventListener('mouseleave', hide);
  // Clicking, scrolling or typing means the person has moved on.
  for (const type of ['mousedown', 'keydown']) rows.addEventListener(type, hide);
  addEventListener('scroll', hide, { passive: true });
}

// ---------- phone gestures ----------
// A tiny buzz on phones that can (Android; iPhones' browsers ignore it), for +/−, a swipe passing the point where letting go acts, and delete.
const buzz = (ms = 10) => matchMedia('(pointer: coarse)').matches && navigator.vibrate?.(ms);

// Pulling down from the top of the screen reconnects to the server (fb.reconnect). Swiping a part's card right edits it, left
// deletes it (after asking, and with Undo). Only on touch screens, and swipes only on an inventory's own parts.
const PULL_MAX = 88;
const PULL_GO = 64;
const SWIPE_GO = 0.35; // of the card's width
let swipedAt = 0;

function wireTouchGestures() {
  const main = app.querySelector(':scope > main');
  main.insertAdjacentHTML('afterbegin', `<div id="pull" class="pull" aria-hidden="true">${ICON_REFRESH}</div>`);
  const pull = main.querySelector('#pull');
  let start = null;
  let row = null;
  let mode = null; // 'pull' or 'swipe' once the finger has clearly gone one way
  let dx = 0;
  let dy = 0;
  const swipeable = (tr) => tr && !state.selected && !currentProject()?.source && matchMedia('(max-width: 700px)').matches;
  main.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || document.querySelector('dialog[open]:not(.tabpage)') || pull.classList.contains('busy')) return (start = null);
    const touch = e.touches[0];
    start = { x: touch.clientX, y: touch.clientY, top: scrollY <= 0 };
    row = e.target.closest('#rows tr[data-id]');
    mode = null;
    dx = dy = 0;
  }, { passive: true });
  main.addEventListener('touchmove', (e) => {
    if (!start) return;
    const touch = e.touches[0];
    dx = touch.clientX - start.x;
    dy = touch.clientY - start.y;
    if (!mode) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5 && swipeable(row)) mode = 'swipe';
      else if (dy > 12 && dy > Math.abs(dx) && start.top && !e.target.closest('.menu, dialog:not(.tabpage)')) mode = 'pull';
      else if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return (start = null); // an ordinary scroll
      else return;
      if (mode === 'swipe') startSwipe(row);
    }
    if (mode === 'pull') {
      const distance = Math.min(PULL_MAX, dy * 0.5);
      pull.style.setProperty('--pull', `${distance}px`);
      pull.style.setProperty('--turn', `${distance * 4}deg`);
      pull.classList.toggle('ready', distance >= PULL_GO);
      pull.classList.add('pulling');
    } else {
      moveSwipe(row, dx);
    }
  }, { passive: true });
  const end = () => {
    if (!start || !mode) return (start = null);
    start = null;
    if (mode === 'pull') {
      pull.classList.remove('pulling');
      if (!pull.classList.contains('ready')) return pull.style.setProperty('--pull', '0px');
      pull.classList.replace('ready', 'busy');
      pull.style.setProperty('--pull', `${PULL_GO}px`);
      // At least long enough to see it spin, so a quick reconnect doesn't look like nothing happened.
      Promise.all([Promise.resolve(fb.reconnect?.()), new Promise((done) => setTimeout(done, 700))]).catch(showError).finally(() => {
        pull.classList.remove('busy');
        pull.style.setProperty('--pull', '0px');
      });
      return;
    }
    swipedAt = performance.now();
    const part = state.parts.find((p) => p.id === row.dataset.id);
    const go = Math.abs(dx) >= row.offsetWidth * SWIPE_GO;
    endSwipe(row);
    if (!go || !part) return;
    if (dx > 0) openPartDialog(part);
    else askConfirm(deleteMessage(part), 'Delete', { danger: true }).then((yes) => yes && deletePart(part));
  };
  main.addEventListener('touchend', end);
  main.addEventListener('touchcancel', () => {
    if (mode === 'swipe') endSwipe(row);
    if (mode === 'pull' && !pull.classList.contains('busy')) pull.style.setProperty('--pull', '0px');
    pull.classList.remove('pulling', 'ready');
    start = null;
  });
}

// While a card is swiped, what letting go does shows under it: Edit on the left, Delete on the right.
function startSwipe(row) {
  row.parentElement.querySelector(':scope > .swipe-under')?.remove();
  const under = Object.assign(document.createElement('div'), { className: 'swipe-under' });
  under.innerHTML = `<span class="edit">${ICON_EDIT}Edit</span><span class="delete">Delete${ICON_TRASH}</span>`;
  Object.assign(under.style, { top: `${row.offsetTop}px`, height: `${row.offsetHeight}px` });
  row.before(under);
  row.classList.add('swiping');
}

const swipeUnder = (row) => (row.previousElementSibling?.matches('.swipe-under') ? row.previousElementSibling : null);

function moveSwipe(row, dx) {
  const under = swipeUnder(row);
  row.style.translate = `${dx}px 0`;
  under?.classList.toggle('left', dx > 0);
  const ready = Math.abs(dx) >= row.offsetWidth * SWIPE_GO;
  if (under && ready !== under.classList.contains('ready')) buzz(); // when letting go would now edit or delete, or no longer would
  under?.classList.toggle('ready', ready);
}

// The card slides back into place, and what was under it goes once it's there.
function endSwipe(row) {
  const under = swipeUnder(row);
  const from = row.style.translate || '0px 0';
  row.style.translate = '';
  row.classList.remove('swiping');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return under?.remove();
  const back = row.animate([{ translate: from }, { translate: '0px 0' }], { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
  back.finished.then(() => under?.remove(), () => under?.remove());
}

// Moves the bar under the current tab (desktop). It jumps into place the first time, then slides.
function placeTabBar() {
  const nav = app.querySelector('.tabs');
  const current = nav?.querySelector('[aria-current]');
  if (!current) return;
  nav.style.setProperty('--bar-x', `${current.offsetLeft}px`);
  nav.style.setProperty('--bar-w', `${current.offsetWidth}px`);
  requestAnimationFrame(() => nav.classList.add('slide'));
}

// Shows a tab's page: the parts list for Inventories, or the tab's page in its place.
function showTab(id) {
  const from = TABS.findIndex((tab) => tab.id === localStorage.getItem(TAB_KEY));
  const to = TABS.findIndex((tab) => tab.id === id);
  localStorage.setItem(TAB_KEY, id);
  for (const button of app.querySelectorAll('.tabs [data-tab]')) {
    if (button.dataset.tab === id) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  placeTabBar();
  const page = app.querySelector('#tabpage');
  const inventoryPage = app.querySelector('#inventory-page');
  const oldPage = inventoryPage.hidden ? page : inventoryPage;
  const oldHeight = oldPage.getBoundingClientRect().height;
  const oldCard = pageCard(oldPage)?.getBoundingClientRect();
  if (page.open) page.close();
  // The old page stops following changes here, not on its close event: that comes later, once the next page already follows.
  Object.assign(state, { onOrdersChange: null, onBuildsChange: null, onLocationsPageChange: null });
  inventoryPage.hidden = id !== 'inventories';
  TABS.find((tab) => tab.id === id).open?.();
  // Switching tabs, the cards and bars of the new page stay solid and reshape (below), and what's on them fades in once the
  // card has started moving: each piece rises a few pixels, one after another from the top, like settling into place.
  if (from < 0 || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const shown = id === 'inventories' ? inventoryPage : page;
  const content = pageContent(shown);
  const settle = [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }];
  content.forEach((el, i) => el.animate(settle, { duration: 280, delay: 75 + Math.min(i, 6) * 30, easing: 'cubic-bezier(0.33, 1, 0.68, 1)', fill: 'backwards' }));
  const timing = { duration: 360, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' };
  const card = pageCard(shown);
  if (oldCard && card) glideCard(shown, card, oldCard, timing);
  // It also stretches or shrinks from the old page's height, counted only down to the bottom of the screen since a change
  // further down can't be seen. On Orders, Make list and Locations the card itself does, so a shorter card visibly shrinks;
  // the parts list grows by being uncovered. Only up and down is clipped, which keeps the shadows at the sides.
  const box = id === 'inventories' ? shown : page.querySelector('.card');
  if (!box) return;
  const { top, height: newHeight } = box.getBoundingClientRect();
  const startHeight = Math.min(oldHeight - (top - shown.getBoundingClientRect().top), innerHeight - top);
  if (!(startHeight > 0) || Math.abs(newHeight - startHeight) < 2) return;
  box.heightAnimation?.cancel(); // a quick second switch starts from wherever the first one got to
  Object.assign(box.style, { overflowY: 'clip', boxSizing: 'border-box' });
  const grow = box.animate([{ height: `${startHeight}px` }, { height: `${newHeight}px` }], timing);
  box.heightAnimation = grow;
  const done = () => { if (box.heightAnimation === grow) Object.assign(box.style, { overflowY: '', boxSizing: '' }); };
  grow.finished.then(done, done);
}

// The page's card (Orders, Make list and Locations) or parts table (Inventories), when it has a background: a phone's parts
// list has none.
function pageCard(page) {
  const card = page.id === 'inventory-page' ? page.querySelector(':scope > table') : page.querySelector('.card');
  return card && getComputedStyle(card).backgroundColor !== 'rgba(0, 0, 0, 0)' ? card : null;
}

// Switching tabs, the card behind the new page glides from where the old one was: a stand-in background moves its top and
// bottom edges there while the real card, see-through meanwhile, sits above it with its content. (Under the page it would
// go behind the background's lines.)
function glideCard(container, card, from, timing) {
  const style = getComputedStyle(card);
  const to = card.getBoundingClientRect();
  const ghost = document.createElement('div');
  ghost.style.position = 'absolute';
  card.glide?.(); // a quick second switch starts over
  container.prepend(ghost);
  // Placed against whatever it's positioned in, so nothing else on the screen (like the Guides link) moves meanwhile.
  const anchor = ghost.offsetParent;
  const box = anchor && getComputedStyle(anchor).position !== 'static' ? anchor.getBoundingClientRect() : { top: -scrollY, left: -scrollX };
  Object.assign(ghost.style, { position: 'absolute', top: '0', left: `${to.left - box.left}px`, width: `${to.width}px`,
    background: style.backgroundColor, borderRadius: style.borderRadius, boxShadow: style.boxShadow, pointerEvents: 'none' });
  Object.assign(card.style, { background: 'transparent', boxShadow: 'none', position: 'relative', zIndex: '1' });
  const fromBottom = Math.min(from.bottom, innerHeight);
  const glide = ghost.animate([
    { transform: `translate(${from.left - to.left}px, ${from.top - box.top}px)`, width: `${from.width}px`, height: `${fromBottom - from.top}px` },
    { transform: `translate(0, ${to.top - box.top}px)`, width: `${to.width}px`, height: `${to.height}px` }], timing);
  card.glide = () => {
    card.glide = null;
    ghost.remove();
    Object.assign(card.style, { background: '', boxShadow: '', position: '', zIndex: '' });
  };
  const done = () => { if (ghost.isConnected) card.glide?.(); };
  glide.finished.then(done, done);
}

// What's on a page, without the cards and bars it sits on: what fades when switching tabs.
function pageContent(page) {
  return page.id === 'inventory-page'
    ? page.querySelectorAll(':scope > :is(.projectpick, #packed-count, #add-more, #empty, #elsewhere), :scope > .toolbar > *, :scope > table > *')
    : page.querySelectorAll('.card > :not(.row:last-child), .card > .row:last-child > *');
}

// Before switching tabs, what's on the current page fades out quickly (its card stays), so it doesn't just vanish. A second
// click meanwhile switches straight away.
function leaveTab(id, show) {
  const switchNow = () => {
    clearTimeout(leaveTab.timer);
    leaveTab.fades?.forEach((fade) => fade.cancel());
    leaveTab.fades = null;
    show();
  };
  if (leaveTab.fades || id === localStorage.getItem(TAB_KEY) || matchMedia('(prefers-reduced-motion: reduce)').matches) return switchNow();
  const inventoryPage = app.querySelector('#inventory-page');
  const page = inventoryPage.hidden ? app.querySelector('#tabpage') : inventoryPage;
  leaveTab.fades = [...pageContent(page)].map((el) => el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }],
    { duration: 120, easing: 'ease-in', fill: 'forwards' }));
  leaveTab.timer = setTimeout(switchNow, 120);
}

// The first screens (welcome, setup, sign-in, email check) change the way tabs do: the old screen fades out, its cards
// glide to the new one's places and sizes, and the new screen's pieces settle in. The logo, when it's the same, slides over.
// Across a reload (Use a different team), where the old screen was comes from sessionStorage (see forgetConnection).
function showScreen(name, html) {
  const old = app.querySelector(':scope > main');
  const saved = old ? null : JSON.parse(sessionStorage.getItem(SCREEN_IN_KEY) ?? 'null');
  sessionStorage.removeItem(SCREEN_IN_KEY);
  const before = old ? screenPlaces(old) : saved;
  const moving = before && before.name !== name && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const copy = old && moving ? fadingCopy(old) : null;
  app.innerHTML = html;
  const main = app.querySelector(':scope > main');
  main.dataset.screen = name;
  wireMenus(); // every first screen has the app switcher
  if (!moving) return;
  // Cards with the same data-glide on both screens turn into each other.
  const oldCards = new Map(before.cards);
  const cards = [...main.querySelectorAll(':scope > .card[data-glide]')].filter((c) => oldCards.has(c.dataset.glide));
  for (const card of cards) {
    const was = copy?.querySelector(`:scope > .card[data-glide="${card.dataset.glide}"]`);
    if (was) was.style.cssText += 'background: none; box-shadow: none;';
  }
  const lockup = main.querySelector(':scope > .lockup');
  const lockupStays = lockup && before.lockup && lockup.textContent.trim() === before.lockup.text;
  if (lockupStays && copy) copy.querySelector(':scope > .lockup').style.visibility = 'hidden';
  const pieces = [...main.children].flatMap((el) => (cards.includes(el) ? [...el.children] : (lockupStays && el.matches('.lockup')) || el.matches('.guides-link') ? [] : [el]));
  const timing = { duration: 360, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' };
  // The cards set off once the old screen's text has faded, so it never hangs where a card just left.
  const glide = { ...timing, delay: 100, fill: 'backwards' };
  for (const card of cards) glideCard(main, card, oldCards.get(card.dataset.glide), glide);
  if (lockupStays) {
    const from = before.lockup.rect;
    const to = lockup.getBoundingClientRect();
    lockup.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }], glide);
  }
  // What's on a gliding card waits until the card has nearly arrived, so it never shows outside the card on its way; a card
  // without a partner waits too, so the gliding ones don't pass over it.
  const late = (el) => cards.length && (cards.includes(el.parentElement) || el.matches('.card'));
  pieces.forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
    { duration: 280, delay: (late(el) ? 340 : 75) + Math.min(i, 6) * 30, easing: timing.easing, fill: 'backwards' }));
}

// Which screen this is and where its gliding cards and logo are, as showScreen needs them (plain values, so they can be saved).
function screenPlaces(main) {
  const place = (el) => { const { left, top, width, height, bottom } = el.getBoundingClientRect(); return { left, top, width, height, bottom }; };
  const lockup = main.querySelector(':scope > .lockup');
  return {
    name: main.dataset.screen,
    cards: [...main.querySelectorAll(':scope > .card[data-glide]')].map((c) => [c.dataset.glide, place(c)]),
    lockup: lockup && { rect: place(lockup), text: lockup.textContent.trim() },
  };
}


// A see-through, unclickable copy of a screen, left where it was and faded out, while the next screen takes its place.
function fadingCopy(main) {
  const rect = main.getBoundingClientRect();
  const copy = main.cloneNode(true);
  const fields = main.querySelectorAll('input, select, textarea');
  copy.querySelectorAll('input, select, textarea').forEach((field, i) => {
    field.value = fields[i].value;
    if ('checked' in field) field.checked = fields[i].checked;
  });
  copy.querySelectorAll('[popover], .guides-link').forEach((el) => el.remove()); // the Guides link stays where it is
  copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  copy.inert = true;
  Object.assign(copy.style, { position: 'fixed', zIndex: '2', top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, margin: '0', pointerEvents: 'none' });
  document.body.append(copy);
  const fade = copy.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 120, easing: 'ease-in', fill: 'forwards' });
  fade.finished.then(() => copy.remove(), () => copy.remove());
  return copy;
}

// Switching between To order, Ordered and Arrived (or the make list's tabs): the chosen tab lights up at once and the list
// under the tabs swaps (swapContent).
function switchListTab(card, button, change) {
  for (const tab of card.querySelectorAll('.order-tabs [data-tab]')) tab.setAttribute('aria-pressed', String(tab === button));
  swapContent(card, () => [...card.querySelector(':scope > .order-tabs + ul').children,
    ...card.querySelectorAll(':scope > .order-tabs + ul ~ :not(:last-child, [hidden])')], change);
}

// Swaps what's in a box: its pieces fade out quickly, change() redraws, the box stretches or shrinks to the new size (from
// no further down than the bottom of the screen, since a change below can't be seen) and the new pieces settle in. A second
// swap meanwhile happens straight away.
function swapContent(box, pieces, change) {
  const finish = () => {
    clearTimeout(box.swapTimer);
    box.swapFades?.forEach((fade) => fade.cancel());
    box.swapFades = null;
  };
  if (box.swapFades || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    finish();
    return change();
  }
  box.swapFades = pieces().map((el) => el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-4px)' }],
    { duration: 120, easing: 'ease-in', fill: 'forwards' }));
  box.swapTimer = setTimeout(() => {
    finish();
    const { top, height } = box.getBoundingClientRect();
    const before = Math.min(height, innerHeight - top);
    change();
    pieces().forEach((el, i) => el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
      { duration: 280, delay: Math.min(i, 6) * 30, easing: 'cubic-bezier(0.33, 1, 0.68, 1)', fill: 'backwards' }));
    growBox(box, before);
  }, 120);
}

// Stretches or shrinks a box from the height it had before a redraw to the height it has now.
function growBox(box, before) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  box.heightAnimation?.cancel(); // before measuring, or one still playing would give its own height
  const after = box.getBoundingClientRect().height;
  if (!(before > 0) || Math.abs(after - before) < 2) return;
  Object.assign(box.style, { overflowY: 'clip', boxSizing: 'border-box' });
  const grow = box.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 360, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' });
  box.heightAnimation = grow;
  const done = () => { if (box.heightAnimation === grow) Object.assign(box.style, { overflowY: '', boxSizing: '' }); };
  grow.finished.then(done, done);
}

// Opening an inventory, project or packing list (from a link, a scan or a search) shows it in Inventories, straight away:
// what opens it often goes on to filter it or open a part in it.
function switchProject(id, search = '') {
  const page = app.querySelector('#inventory-page');
  clearTimeout(page.swapTimer); // a swap still fading out would switch back to its own list
  page.swapFades?.forEach((fade) => fade.cancel());
  page.swapFades = null;
  showTab('inventories');
  Object.assign(state, { projectId: id, search, category: '', location: '', tag: '', made: '', low: false, sort: 'name', sortDir: 1, selected: null });
  app.querySelector('#search').value = search;
  renderRows();
}

// The same from a tap on Inventories (the picker, a badge, "Also found in") or for a list just made: the old list fades out
// and the new one settles in, while the picker and toolbar stay put.
function swapProject(id, search = '') {
  const page = app.querySelector('#inventory-page');
  if (page.hidden || id === state.projectId || state.loaded.size < 4) return switchProject(id, search);
  swapContent(page, () => [...page.querySelectorAll(':scope > :is(#packed-count, #add-more, #empty, #elsewhere, #getting-started):not([hidden]), :scope > table > *')],
    () => switchProject(id, search));
}

function resetFilters() {
  reorderRows(() => {
    Object.assign(state, DEFAULT_FILTERS);
    app.querySelector('#search').value = '';
  });
}

function renderFilter(id, label, values, selected, text = (v) => v) {
  const select = app.querySelector(`#${id}`);
  select.innerHTML = `<option value="">All ${label}</option>` +
    values.map((v) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(text(v))}</option>`).join('');
}

// A button showing the current project, which opens a menu of every project grouped by type.
function renderProjectPicker() {
  const current = currentProject();
  const type = TYPES[typeOf(current)];
  const button = app.querySelector('#project');
  button.innerHTML = `${type.icon}<span>${esc(current.name)}</span>${ICON_CHEVRON}`;
  button.setAttribute('aria-label', `${type.label}: ${current.name}`);
  app.querySelector('#project-menu').innerHTML = Object.entries(TYPES).map(([key, { plural, icon: typeIcon }]) => {
    const items = state.projects.filter((p) => typeOf(p) === key);
    return items.length ? `<h3>${plural}</h3>` + items.map((p) =>
      `<div class="menu-row"><button type="button" class="menu-item" data-project="${esc(p.id)}" ${p === current ? 'aria-current="true"' : ''}>${typeIcon}<span>${esc(p.name)}</span></button>` +
      `<button type="button" class="icon" data-more="${esc(p.id)}" aria-label="Rename or delete ${esc(p.name)}">${ICON_MORE}</button></div>`).join('') : '';
  }).join('') + `<hr /><button type="button" id="new-project" class="menu-item">${ICON_PLUS}<span>New inventory, project or list</span></button>`;
}

// Menus (the project picker, the header menu and More) open from their button.
// Menu buttons open their menus, and choosing anything in a menu closes it.
function wireMenus() {
  app.querySelectorAll('[aria-haspopup]').forEach((button) => {
    button.onclick = () => showMenu(button, button.getAttribute('aria-expanded') !== 'true');
  });
  app.querySelectorAll('.menu').forEach((menu) => menu.addEventListener('click', (e) => e.target.closest('a, button:not([role="switch"])') && closeMenus()));
  app.querySelector('#apps-menu').addEventListener('click', openSuiteApp);
}

function showMenu(button, open) {
  showDropDown(app.querySelector(`#${button.getAttribute('aria-controls')}`), open);
  button.setAttribute('aria-expanded', String(open));
  // The app switcher's cube turns into the suite cube while its menu is open.
  if (button.id !== 'apps-toggle') return;
  morphCube(button.querySelector('.cube'), open ? 'suite' : 'inventory');
  if (open && import.meta.env.MODE !== 'app') prefetchApps(app.querySelector('#apps-menu'));
}

// Closes every open menu except the one inside `keep`.
function closeMenus(keep) {
  app.querySelectorAll('[aria-haspopup][aria-expanded="true"]').forEach((button) => {
    if (button.closest('.menuwrap') !== keep) showMenu(button, false);
  });
}

// A menu closes on a tap anywhere else or on Escape. Escape from inside a menu puts the keyboard back on its button.
document.addEventListener('pointerdown', (e) => closeMenus(e.target.closest('.menuwrap')));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const wrap = document.activeElement.closest('.menu')?.closest('.menuwrap');
  closeMenus();
  wrap?.querySelector('[aria-haspopup]').focus();
});

// Keyboard shortcuts on the inventory screen, while nothing is being typed and no dialog is open. ☰ → Keyboard shortcuts and ?
// list them.
const SHORTCUTS = [['/', 'Search parts'], ['N', 'Add a part, order or part to make'], ['F', 'Show or hide filters'],
  ['1 – 4', 'Inventories, Orders, Make list, Locations'], ['Esc', 'Close a menu or dialog'], ['?', 'Show these shortcuts']];
const openShortcuts = () => showMessage('Keyboard shortcuts',
  `<span class="keys">${SHORTCUTS.map(([keys, what]) => `<kbd>${keys}</kbd><span>${what}</span>`).join('')}</span>`);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !app.querySelector('#inventory-page')) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]:not(.tabpage)')) return;
  const onInventory = !app.querySelector('#inventory-page').hidden;
  const tab = TABS[Number(e.key) - 1];
  const press = (selector) => {
    e.preventDefault();
    closeMenus();
    app.querySelector(selector)?.click();
  };
  if (e.key === '?') {
    e.preventDefault();
    openShortcuts();
  } else if (tab) press(`.tabs [data-tab="${tab.id}"]`);
  else if (e.key === '/') {
    if (!onInventory) press('.tabs [data-tab="inventories"]');
    e.preventDefault();
    // After the tab switch, if there was one.
    setTimeout(() => app.querySelector('#search').focus(), onInventory ? 0 : 150);
  } else if (e.key.toLowerCase() === 'n') {
    if (onInventory) return press('#add');
    // On Orders and Make list: their Add form opens, with the keyboard in its first field.
    const form = app.querySelector('#tabpage details:is(#order-form, #build-form):not([hidden])');
    if (!form) return;
    e.preventDefault();
    if (!form.open) form.querySelector(':scope > summary').click();
    form.querySelector('input:not([hidden])')?.focus();
  } else if (e.key.toLowerCase() === 'f' && onInventory) press('#filters-toggle');
});

// Competition and Design in the app switcher: the cube turns into the chosen app's cube, then the website fades into that app's
// loading screen and opens it (src/switching.js). The Windows app follows the link to the web page, which it swaps for the
// installed app (electron/main.cjs). The Android app opens the installed app by its
// package id instead, and the web page in the browser when it isn't installed.
// Ctrl, Shift or Cmd and a click opens the link as the browser normally would, without the cube.
async function openSuiteApp(e) {
  const link = e.target.closest('[data-android]');
  if (!link || e.ctrlKey || e.shiftKey || e.metaKey) return;
  e.preventDefault();
  const cube = app.querySelector('#apps-toggle .cube');
  await morphCube(cube, link.dataset.app);
  // Coming back to this page (the other app opened beside it, or the browser's Back button), the cube is Inventory's again.
  setTimeout(() => morphCube(cube, 'inventory'), 2000);
  if (import.meta.env.MODE !== 'app') return openApp(link);
  if (!window.Capacitor?.isNativePlatform()) {
    location.href = link.href;
    return;
  }
  const { AppLauncher } = await import('@capacitor/app-launcher');
  const { completed } = await AppLauncher.openUrl({ url: link.dataset.android });
  if (!completed) location.href = link.href;
}

// The Filters button shows or hides the filter and sort controls.
function toggleFilters(e) {
  const filters = app.querySelector('#filters');
  const open = filters.hidden || filters.classList.contains('closing');
  showDropDown(filters, open);
  e.currentTarget.setAttribute('aria-expanded', String(open));
}

// Shows a menu or the Filters panel, or lifts it away before hiding it (.closing in style.css). Opening drops it down by CSS alone.
// The Filters panel sits in the page, so what's below it slides along: its bottom margin starts (or ends) pulled up by its own height.
function showDropDown(el, open) {
  if (open === !el.hidden && !el.classList.contains('closing')) return; // already so: redraws call this every time
  clearTimeout(el.closeTimer);
  el.flowAnimation?.cancel();
  el.classList.remove('closing');
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (open || el.hidden || !motion) {
    el.hidden = !open;
    if (open && motion) slideFlow(el, 'open');
    return;
  }
  el.classList.add('closing');
  slideFlow(el, 'close');
  el.closeTimer = setTimeout(() => {
    el.flowAnimation?.cancel();
    el.classList.remove('closing');
    el.hidden = true;
  }, 200);
}

// Dialogs close in many ways (buttons, Escape, a form's method="dialog") and some close and reopen at once with new content,
// so the real dialog still closes instantly and a copy of it fades away in its place. The copy has no ids and is inert, so
// nothing can find, click or focus it. It's skipped when another dialog is open by then.
new MutationObserver((records) => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const { target, oldValue } of records) {
    if (target.localName !== 'dialog' || target.open || oldValue === null || target.classList.contains('tabpage')) continue;
    if (target.isConnected && document.querySelector('dialog[open]:not(.tabpage, .dialog-ghost)')) continue;
    fadeClosedDialog(target);
  }
}).observe(document.body, { attributeFilter: ['open'], attributeOldValue: true, subtree: true });

// A details (More details, Add an order...) grows open with its content dropping in, and on a click to close it shrinks back
// with its content lifting away before it really closes. Browsers keep the content rendered while closed, so these run here.
const DROP = [{ opacity: 0, transform: 'translateY(-12px) scale(0.96)' }, { opacity: 1, transform: 'none' }];
document.addEventListener('toggle', (e) => {
  const details = e.target;
  if (details.localName !== 'details' || !details.open || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (performance.now() < (details.quietUntil ?? 0)) return; // a click below toggled it and animates it itself
  animateDetails(details, 'open'); // opened by the app (an order to edit) or drawn open: the content drops in
}, true);
document.addEventListener('click', (e) => {
  const summary = e.target.closest('summary');
  const details = summary?.parentElement;
  if (details?.localName !== 'details' || summary !== details.querySelector(':scope > summary') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  e.preventDefault();
  if (details.closing) return;
  // Its closed height is measured by closing it for a moment (a closed .adder has less padding), before the browser draws.
  details.quietUntil = performance.now() + 100;
  const wasOpen = details.open;
  details.open = false;
  const closed = details.offsetHeight;
  details.open = true;
  if (!wasOpen) return void animateDetails(details, 'open', closed);
  details.closing = true;
  animateDetails(details, 'close', closed).then(() => {
    details.closing = false;
    details.open = false;
  });
}, true);

// Without a closed height (opened by the app), only the content drops in.
function animateDetails(details, how, closed) {
  const opening = how === 'open';
  const timing = opening ? { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' } : { duration: 200, easing: 'ease-in', fill: 'forwards' };
  const fades = [...details.querySelectorAll(':scope > :not(summary)')].map((child) => child.animate(opening ? DROP : [...DROP].reverse(), timing));
  if (closed === undefined) return Promise.resolve();
  const heights = [{ height: `${closed}px` }, { height: `${details.offsetHeight}px` }];
  details.style.overflow = 'clip';
  details.style.boxSizing = 'border-box';
  const grow = details.animate(opening ? heights : heights.reverse(), timing);
  return grow.finished.then(() => {
    grow.cancel();
    fades.forEach((fade) => fade.cancel());
    details.style.overflow = details.style.boxSizing = '';
  }, () => {});
}

function fadeClosedDialog(dialog) {
  const ghost = dialog.cloneNode(true);
  for (const el of [ghost, ...ghost.querySelectorAll('[id]')]) el.removeAttribute('id');
  const fields = dialog.querySelectorAll('input, select, textarea');
  ghost.querySelectorAll('input, select, textarea').forEach((field, i) => {
    field.value = fields[i].value;
    if ('checked' in field) field.checked = fields[i].checked;
  });
  ghost.inert = true;
  ghost.classList.add('dialog-ghost');
  ghost.setAttribute('open', '');
  const backdrop = Object.assign(document.createElement('div'), { className: 'backdrop-ghost' });
  document.body.append(backdrop, ghost);
  ghost.scrollTop = dialog.scrollTop;
  setTimeout(() => {
    ghost.remove();
    backdrop.remove();
  }, 200);
}

function slideFlow(el, how) {
  if (getComputedStyle(el).position !== 'static') return;
  const { marginTop, marginBottom } = getComputedStyle(el);
  const frames = [{ marginBottom: `${-el.offsetHeight - parseFloat(marginTop)}px` }, { marginBottom }];
  el.flowAnimation = el.animate(how === 'open' ? frames : frames.reverse(), how === 'open'
    ? { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' }
    : { duration: 200, easing: 'ease-in', fill: 'forwards' });
}

// Rows for the current project: its own parts, or the inventory parts it uses with how many it uses.
function projectRows() {
  const current = currentProject();
  if (!current.source) return inventoryParts(current.id).map((p) => ({ ...p, inUse: inUse(p.id) }));
  return state.uses
    .filter((u) => u.projectId === current.id)
    .map((u) => ({ ...state.parts.find((p) => p.id === u.partId), quantity: u.quantity, packed: u.packed }))
    .filter((row) => row.id);
}

// These sort by number; "Recently changed" puts the newest first.
const SORT_NUMBERS = { quantity: (p) => p.quantity, inUse: (p) => p.inUse, updatedAt: (p) => -p.updatedAt.toMillis() };

function compareRows(a, b) {
  const number = SORT_NUMBERS[state.sort];
  const order = number ? number(a) - number(b) : String(a[state.sort] ?? '').localeCompare(String(b[state.sort] ?? ''));
  return order * state.sortDir;
}

function visibleRows() {
  const query = state.search.toLowerCase();
  return projectRows()
    .filter((p) => !state.category || inCategory(p, state.category))
    .filter((p) => !state.location || p.location === state.location)
    .filter((p) => !state.tag || p.tags.includes(state.tag))
    .filter((p) => !state.made || madeMatches(p, state.made))
    .filter((p) => !state.low || lowStock(p.id))
    .filter((p) => !query || matches(p, query))
    .sort(compareRows);
}

const GROUPS = { category: (p) => p.category.split('/')[0], location: (p) => p.location, supplier: (p) => p.supplier };

// [[name, rows]] in name order, with parts that have no value last under "None". Rows keep their order.
// Without grouping it's one group with a blank name.
function groupRows(rows) {
  if (!state.group) return [['', rows]];
  const groups = new Map();
  for (const row of rows) {
    const name = GROUPS[state.group](row);
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return [...groups]
    .sort(([a], [b]) => !a - !b || a.localeCompare(b, undefined, { numeric: true }))
    .map(([name, group]) => [name || 'None', group]);
}

const count = (n, word, plural = `${word}s`) => `${n} ${n === 1 ? word : plural}`;
const countParts = (n) => count(n, 'part');
// "A, B, C and 2 more"
const listNames = (names) => `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;

function columnsFor(current) {
  if (!current.source) return [...FIELDS.slice(0, 3), ['inUse', 'In use'], ...FIELDS.slice(3)];
  if (!isPacking(current.id)) return FIELDS.map(([key, label]) => [key, key === 'quantity' ? 'Using' : label]);
  return [['packed', 'Packed'], ...FIELDS.map(([key, label]) => [key, key === 'quantity' ? 'Pack' : label])];
}

function renderViewBar(columns) {
  app.querySelector('#sort').innerHTML = [...columns, ['updatedAt', 'Recently changed']].map(([key, label]) =>
    `<option value="${key}" ${key === state.sort ? 'selected' : ''}>${label}</option>`).join('');
  app.querySelector('#sort-dir').textContent = state.sortDir > 0 ? 'Ascending' : 'Descending';
  app.querySelector('#group').value = state.group;
  const selecting = Boolean(state.selected);
  app.querySelector('#select').hidden = selecting;
  showDropDown(app.querySelector('#bulkbar'), selecting);
  if (!selecting) return;
  app.querySelector('#selected-count').textContent = `${countParts(state.selected.size)} selected`;
  app.querySelector('#bulk-edit').disabled = !state.selected.size;
}

// The Filters button counts the filters that hide parts, so a hidden filter is never forgotten.
function renderFilterCount() {
  const count = ['category', 'location', 'tag', 'made', 'low'].filter((key) => state[key] !== DEFAULT_FILTERS[key]).length;
  const badge = app.querySelector('#filter-count');
  badge.hidden = !count;
  badge.textContent = count;
  app.querySelector('#filters-toggle').classList.toggle('active', count > 0);
}

// A team with no parts yet gets ways to start instead of the empty message, as a checklist that ticks off the first parts,
// locations and teammates. A team created on this device keeps it, parts or not, until all are done, then it says so and goes.
function renderGettingStarted(usesParts) {
  const card = app.querySelector('#getting-started');
  const done = { parts: state.parts.length > 0, locations: state.locations.length > 0, team: state.members.length > 1 };
  const steps = [...card.querySelectorAll('[data-step]')];
  for (const step of steps) {
    const now = done[step.dataset.step] ? 'ok' : 'todo';
    if (step.dataset.state === now) continue; // so a tick only pops in when it's new
    step.dataset.state = now;
    step.querySelector('.tick').innerHTML = now === 'ok' ? ICON_TICK : '';
  }
  const count = steps.filter((step) => step.dataset.state === 'ok').length;
  card.querySelector('#gs-count').textContent = `${count} of ${steps.length} done`;
  card.querySelector('.gs-bar span').style.width = `${(count / steps.length) * 100}%`;
  const fresh = !DEMO && localStorage.getItem(STARTED_KEY) === state.connection.config?.projectId;
  if (fresh && count === steps.length && card.querySelector('#gs-done').hidden) {
    card.querySelector('#gs-done').hidden = false;
    setTimeout(() => {
      localStorage.removeItem(STARTED_KEY);
      renderRows();
    }, 3500);
  }
  card.hidden = usesParts || !(state.parts.length === 0 || fresh);
  return card;
}

function renderRows() {
  // Projects, parts, uses and locations (for spots) must all arrive before rows replace the loading placeholders.
  if (!state.user || !app.querySelector('#rows') || state.loaded.size < 4 || !currentProject()) return;
  app.querySelector('table').removeAttribute('aria-busy');
  const usesParts = Boolean(currentProject().source);
  const columns = columnsFor(currentProject());
  const all = projectRows();

  renderProjectPicker();
  renderFilter('category', 'categories', categoryPaths(all), state.category, categoryLabel);
  renderFilter('location', 'locations', unique(all, 'location'), state.location);
  renderFilter('tag', 'tags', allTags(all), state.tag);
  // Only teams that make parts get the Made by filter.
  const madeFilter = app.querySelector('#made');
  madeFilter.hidden = !state.made && !all.some((p) => p.made);
  madeFilter.innerHTML = Object.entries({ '': 'All makers', bought: 'Vendor', made: 'Custom', '3d-print': '3D printed', laser: 'Laser cut', cnc: 'CNC machined', other: 'Other' })
    .map(([value, label]) => `<option value="${value}" ${value === state.made ? 'selected' : ''}>${label}</option>`).join('');
  app.querySelector('#low').classList.toggle('active', state.low);
  app.querySelector('#low').setAttribute('aria-pressed', String(state.low));
  app.querySelector('#reset-filters').hidden = Object.entries(DEFAULT_FILTERS).every(([key, value]) => state[key] === value);
  renderFilterCount();
  renderViewBar(columns);
  app.querySelector('#add').innerHTML = `${ICON_PLUS}<span>${usesParts ? 'Add parts' : 'Add part'}</span>`;
  app.querySelector('#export-csv').hidden = usesParts;
  app.querySelector('#import').hidden = usesParts;
  app.querySelector('#add').disabled = false;
  // Redrawing replaces the headers and rows, so keyboard focus goes back to the same control afterwards.
  const restoreFocus = focusKeeper(document.activeElement);
  app.querySelector('thead tr').innerHTML = (state.selected ? '<th aria-label="Selected"></th>' : '') + columns.map(([key, label]) =>
    `<th class="${key === state.sort ? `sorted${state.sortDir < 0 ? ' desc' : ''}` : ''}" ${key === state.sort ? `aria-sort="${state.sortDir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" class="sort" data-sort="${key}">${label}</button></th>`).join('');

  const rows = visibleRows();
  // Names line up beside the photos, so every row keeps room for one when any part on screen has a photo.
  const photos = rows.some((p) => catalogImage(p.partNumber));
  app.querySelector('#rows').innerHTML = groupRows(rows).map(([name, group]) =>
    (name ? `<tr class="group" data-group="${esc(name)}"><th colspan="${columns.length + (state.selected ? 1 : 0)}">${esc(name)} <span class="muted small">${countParts(group.length)}</span></th></tr>` : '')
    + group.map((p) => rowHtml(p, columns, photos)).join('')).join('');
  restoreFocus();
  bumpCounts(all);

  const gettingStarted = renderGettingStarted(usesParts);
  const empty = app.querySelector('#empty');
  empty.hidden = rows.length > 0 || !gettingStarted.hidden;
  const emptyNow = all.length ? 'match' : typeOf(currentProject());
  // Only redrawn when it changes, so its button keeps the keyboard.
  if (!empty.hidden && empty.dataset.shows !== emptyNow) {
    empty.dataset.shows = emptyNow;
    empty.innerHTML = emptyNow === 'match'
      ? emptyState(ICON_SEARCH, 'No parts match your search and filters.', { label: 'Show all parts', click: '#reset-filters' })
      : usesParts
        ? emptyState(TYPES[emptyNow].icon, 'No parts yet. Pick the parts this list uses from your inventories.', { label: `${ICON_PLUS}Add parts`, click: '#add' })
        : emptyState(TYPES.inventory.icon, 'No parts here yet. Add the first one, or scan its package.', { label: `${ICON_PLUS}Add part`, click: '#add' });
  }
  const addMore = app.querySelector('#add-more');
  addMore.hidden = !rows.length || !!state.selected;
  addMore.innerHTML = `${ICON_PLUS}<span>${usesParts ? 'Add more parts' : 'Add another part'}</span>`;
  renderElsewhere(usesParts);
  renderPacked();
  renderStats(usesParts ? [] : rows, all.length);
}

// At the top of Filters, for an inventory: how many parts are shown, how many of those are low (tap to show only those) and
// open orders for them (tap for Orders). They follow the search and filters. Not for projects and packing lists.
function renderStats(parts, total) {
  const stats = app.querySelector('#stats');
  stats.hidden = !total;
  if (stats.hidden) return;
  const low = parts.filter((p) => lowStock(p.id)).length;
  const shown = new Set(parts.map((p) => p.id));
  const orders = openOrders().filter((o) => shown.has(o.partId)).length;
  const pieces = `${parts.length}|${total}|${low}|${orders}|${state.low}`;
  if (stats.dataset.shows === pieces) return; // so a button keeps the keyboard
  stats.dataset.shows = pieces;
  stats.innerHTML = `<span><b>${parts.length}</b>${parts.length < total ? ` of ${total}` : ''} ${total === 1 ? 'part' : 'parts'}</span>
    <button type="button" class="stat ${low ? 'warn' : ''}" data-stat="low" aria-pressed="${state.low}" ${low || state.low ? '' : 'disabled'}><b>${low}</b> low stock</button>
    <button type="button" class="stat" data-stat="orders"><b>${orders}</b> ${orders === 1 ? 'open order' : 'open orders'}</button>`;
  stats.onclick = (e) => {
    const stat = e.target.closest('[data-stat]')?.dataset.stat;
    if (stat === 'low') app.querySelector('#low').click();
    if (stat === 'orders') app.querySelector('.tabs [data-tab="orders"]').click();
  };
}

// A count that changed since the last redraw (a tap here, or a teammate's change) gives a little bump: up for more, down for
// fewer. The rows are redrawn again when the server confirms the change, so a bump already playing carries on in the new row.
const shownCounts = new Map();
const bumps = new Map();
const BUMP_MS = 360;
function bumpCounts(rows) {
  const now = performance.now();
  for (const p of rows) {
    const key = `${state.projectId}/${p.id}`;
    const was = shownCounts.get(key);
    shownCounts.set(key, p.quantity);
    if (was !== undefined && was !== p.quantity) bumps.set(key, { start: now, up: p.quantity > was });
    const bump = bumps.get(key);
    if (!bump) continue;
    if (now - bump.start > BUMP_MS || matchMedia('(prefers-reduced-motion: reduce)').matches) { bumps.delete(key); continue; }
    app.querySelector(`#rows tr[data-id="${CSS.escape(p.id)}"] td.qty > span`)?.animate([
      { transform: 'none' },
      { transform: `translateY(${bump.up ? -4 : 4}px) scale(1.28)`, offset: 0.3 },
      { transform: 'none' },
    ], { duration: BUMP_MS, delay: bump.start - now, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
  }
}

// Redraws the parts (after change(), which may sort, group or filter them) with each one gliding to its new place.
function reorderRows(change) {
  // Table rows are see-through, so they get the table's color while they pass over each other. A phone's cards have their own.
  const table = getComputedStyle(app.querySelector('#inventory-page > table')).backgroundColor;
  glideItems(() => [...app.querySelectorAll('#rows tr')], () => { change?.(); renderRows(); },
    table === 'rgba(0, 0, 0, 0)' ? {} : { backgroundColor: table });
}

// Redraws an order or make list after a change, with its items gliding to their new places and its card reshaping.
function glideListItems(card, list, render) {
  const before = card.getBoundingClientRect().height;
  glideItems(() => [...list.children], render);
  growBox(card, before);
}

// Redraws a list with change(). The items (known by data-id, group headings by data-group) that stay on screen glide from
// their old places to their new ones. One that comes from or goes to somewhere off screen fades while it slides a short way in
// that direction, so the list never looks empty. The other items aren't animated at all, so long lists stay smooth. New items
// fade in. The server confirming a change redraws the list again: what's still moving or fading then carries on.
function glideItems(items, change, solid = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  const key = (el) => el.dataset.id ?? (el.dataset.group === undefined ? undefined : `group ${el.dataset.group}`);
  const was = new Map(items().map((el) => [key(el), { from: el.getBoundingClientRect().top, fade: el.fade?.playState === 'running' ? el.fade.currentTime : null }]));
  change();
  const timing = { duration: 420, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' };
  // Every place is read before anything is animated: mixing the two makes the browser lay out the whole list again each time.
  for (const [el, { top, height }] of items().map((item) => [item, item.getBoundingClientRect()])) {
    const onScreen = (y) => y > -height && y < innerHeight;
    const { from, fade } = (key(el) !== undefined && was.get(key(el))) || {};
    if ((from === undefined || fade !== null) && onScreen(top)) {
      el.fade = el.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      el.fade.currentTime = fade ?? 0;
    }
    if (from === undefined || Math.abs(from - top) < 1) continue;
    const slide = Math.sign(top - from) * 90;
    if (onScreen(from) && onScreen(top)) {
      const color = el.dataset.id ? solid : {}; // headings have their own
      el.animate([{ transform: `translateY(${from - top}px)`, ...color }, { transform: 'none', ...color }], timing);
    } else if (onScreen(top)) {
      el.animate([{ opacity: 0, transform: `translateY(${-slide}px)` }, { opacity: 1, transform: 'none' }], timing);
    } else if (onScreen(from)) {
      el.animate([{ opacity: 1, transform: `translateY(${from - top}px)` }, { opacity: 0, transform: `translateY(${from - top + slide}px)` }], { ...timing, duration: 180 });
    }
  }
}

// A packing list shows how much of it is packed.
function renderPacked() {
  const packing = isPacking(state.projectId);
  const rows = packing ? projectRows() : [];
  const packed = rows.filter((row) => row.packed).length;
  const count = app.querySelector('#packed-count');
  count.hidden = !rows.length;
  count.textContent = `Packed ${packed} of ${rows.length}`;
  app.querySelector('#unpack-all').hidden = !packing;
  app.querySelector('#unpack-all').disabled = !packed;
}

// Unchecks every packed item of the packing list on screen, putting them back in the inventory, with one Undo.
async function unpackAll() {
  const list = currentProject();
  const packed = state.uses.filter((u) => u.projectId === list.id && u.packed);
  if (!await askConfirm(`Unpack all ${packed.length} packed items in ${list.name}? They count as back in the inventory.`, 'Unpack all')) return;
  const write = (packedNow, details) => logged(
    Promise.all(packed.map((u) => fb.setUse(u.projectId, u.partId, u.quantity, packedNow))), 'used', list.name, details);
  write(false, `Unpacked all ${packed.length} items`);
  offerUndo(`Unpacked ${packed.length} items`, () => write(true, `Undo: packed ${packed.length} items again`));
}

// While searching an inventory, names the team's other inventories with matching parts. Tapping one opens it with the
// same search.
function renderElsewhere(usesParts) {
  const query = state.search.toLowerCase();
  const others = usesParts || !query.trim() ? [] : state.projects
    .filter((p) => !p.source && p.id !== state.projectId)
    .map((p) => [p, inventoryParts(p.id).filter((part) => matches(part, query)).length])
    .filter(([, count]) => count);
  const elsewhere = app.querySelector('#elsewhere');
  elsewhere.hidden = !others.length;
  elsewhere.innerHTML = 'Also found in ' + others.map(([p, count]) =>
    `<button class="link inline" data-search-in="${esc(p.id)}">${esc(p.name)} (${count})</button>`).join(', ');
}

// Returns a function that focuses the control matching `focused` after the table is redrawn: the same sort header,
// or the same button, link or checkbox in the same part's row.
function focusKeeper(focused) {
  const controls = (row) => [...row.querySelectorAll('button, a, input')];
  const sort = focused.closest('thead') && focused.dataset.sort;
  const row = focused.closest('#rows tr[data-id]');
  const index = row && controls(row).indexOf(focused);
  return () => {
    if (sort) app.querySelector(`thead [data-sort="${sort}"]`).focus();
    const newRow = row && app.querySelector(`#rows tr[data-id="${CSS.escape(row.dataset.id)}"]`);
    if (newRow) controls(newRow)[index]?.focus();
  };
}

function rowHtml(p, columns, photos) {
  const selected = state.selected?.has(p.id);
  const label = (key) => columns.find(([k]) => k === key)?.[1];
  const image = catalogImage(p.partNumber);
  // An inventory's count is tinted red when it's low, and more strongly when there are none (unless some are on the way).
  const stock = !label('inUse') ? '' : p.quantity <= 0 && !waiting(p.id) ? 'out' : lowStock(p.id) ? 'low' : '';
  const name = `<button type="button" class="part-name">${highlight(p.name, state.search)}</button>${partChips(madeBadge(p.made) + lowBadge(p.id, true) + orderBadge(p.id, true) + buildBadge(p.id, true) + conditionBadge(p.condition) + unitsBadge(p), p.tags)}${notesLine(p.notes)}`;
  return `
    <tr data-id="${esc(p.id)}" class="${selected ? 'selected' : ''} ${p.packed ? 'packed' : ''} ${waiting(p.id) ? 'waiting' : ''}">
      ${state.selected ? `<td class="check"><input type="checkbox" aria-label="Select ${esc(p.name)}" ${selected ? 'checked' : ''} /></td>` : ''}
      ${label('packed') ? `<td data-label="Packed" class="packed"><input type="checkbox" data-packed="1" aria-label="Packed" ${p.packed ? 'checked' : ''} /></td>` : ''}
      <td data-label="Item" class="name">${photos ? `<div class="with-photo">${image ? catalogPhoto(image, 'row-photo') : `<span class="row-photo no-photo"${p.made ? ` data-made="${p.made}"` : ''}></span>`}<div>${name}</div></div>` : name}</td>
      <td class="card-meta muted small">${cardMeta(p, !label('inUse'))}</td>
      <td data-label="Part #">${highlight(p.partNumber, state.search)}${partLink(p)}</td>
      <td data-label="${label('quantity')}" class="qty ${stock}">
        <button class="step" data-delta="-1" ${p.quantity > 0 ? '' : 'disabled'} aria-label="Remove one: ${esc(p.name)}">−</button>
        <span>${esc(p.quantity)}</span>${p.unit ? `<small class="unit muted">${esc(p.unit)}</small>` : ''}
        <button class="step" data-delta="1" aria-label="Add one: ${esc(p.name)}">+</button>
      </td>
      ${label('inUse') ? `<td data-label="In use">${usedIn(p)}<button class="add-to" data-add-to="1" aria-label="Add to: ${esc(p.name)}">${ICON_PLUS}<span>Add to</span></button></td>` : ''}
      <td data-label="Location">${esc(p.location)}${findButton(p)}${!label('inUse') && inventoryNote(p) ? `<div class="muted small">${esc(inventoryNote(p))}</div>` : ''}</td>
      <td data-label="Supplier">${p.made ? 'Made by team' : esc(p.supplier)}</td>
      <td data-label="Category">${esc(categoryLabel(p.category))}</td>
    </tr>`;
}

// ---------- printing ----------

// Asks which of SHEET_STYLES to print in, then prints the table with the team's name and today's date under the title.
function printTable(title, headers, groups) {
  const style = localStorage.getItem(SHEET_STYLE_KEY) ?? 'stylized';
  const dialog = document.getElementById('ask');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Print</h2>
      <fieldset class="types">
        <legend>Style</legend>
        ${Object.entries(SHEET_STYLES).map(([value, name]) =>
          `<label><input type="radio" name="style" value="${value}" ${value === style ? 'checked' : ''} />${name}</label>`).join('')}
      </fieldset>
      <div class="row">
        <button value="print">Print</button>
        <button value="cancel" class="secondary">Cancel</button>
      </div>
    </form>`;
  dialog.returnValue = ''; // Escape keeps the last returnValue
  dialog.addEventListener('close', () => {
    if (dialog.returnValue !== 'print') return;
    const picked = dialog.querySelector('input[name="style"]:checked').value;
    localStorage.setItem(SHEET_STYLE_KEY, picked);
    printSheet(title, `${state.connection.teamName} · ${new Date().toLocaleDateString()}`, headers, groups, picked);
  }, { once: true });
  dialog.showModal();
}

// Prints the parts listed right now, grouped like the screen.
function printInventory() {
  const current = currentProject();
  const headers = ['Item', 'Part #', columnsFor(current).find(([key]) => key === 'quantity')[1], 'Location', 'Category'];
  const groups = groupRows(visibleRows()).map(([name, rows]) => [
    name && `${name} (${countParts(rows.length)})`,
    rows.map((p) => [p.name, p.partNumber, `${p.quantity} ${p.unit ?? ''}`.trim(), placeText(p), categoryLabel(p.category)]),
  ]);
  printTable(current.name, headers, groups);
}

// ---------- CSV export and import ----------

// The columns of an export, which an import reads back. Import also guesses a column from the other names teams' own
// spreadsheets give it (written the way columnName() leaves them), trying the names in order.
const CSV_COLUMNS = [
  ['name', 'Item', ['name', 'item name', 'part name', 'part', 'description', 'component', 'product']],
  ['partNumber', 'Part #', ['part number', 'part no', 'pn', 'p n', 'sku', 'item #', 'item number', 'model', 'model #']],
  ['quantity', 'Qty', ['quantity', 'count', 'amount', 'on hand', 'qty on hand', 'in stock', 'stock']],
  ['minQuantity', 'Low stock at', ['minimum', 'min', 'min quantity', 'min qty', 'reorder at']],
  ['unit', 'Unit', []],
  ['location', 'Location', ['bin', 'box', 'drawer', 'shelf', 'storage', 'where']],
  ['spot', 'Spot', ['cell']],
  ['supplier', 'Supplier', ['vendor', 'manufacturer', 'brand', 'store', 'source']],
  ['category', 'Category', ['type', 'group']],
  ['tags', 'Tags', ['tag']],
  ['condition', 'Condition', []],
  ['damaged', 'Damaged', []],
  ['broken', 'Broken', []],
  ['made', 'Made by', ['made', 'method']],
  ['material', 'Material', ['filament']],
  ['barcode', 'Barcode', ['upc']],
  ['link', 'Link', ['url', 'website']],
  ['notes', 'Notes', ['note', 'comments', 'comment', 'description']],
];

// Saves text as a file on the device. The Android app's web view can't save files.
function saveFile(name, text, type) {
  if (window.Capacitor?.isNativePlatform()) return showError(new Error('The Android app can’t save files. Export from the website or the Windows app.'));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name.replace(/[\\/:*?"<>|]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Saves every part of the inventory on screen as a CSV file, as a backup or to open in a spreadsheet.
function exportCsv() {
  const current = currentProject();
  const rows = inventoryParts(current.id).sort((a, b) => naturalCompare(a.name, b.name))
    .map((p) => CSV_COLUMNS.map(([key]) => (key === 'tags' ? p.tags.join(', ') : key === 'spot' ? partSpot(p) : key === 'made' ? MADE[p.made] : p[key])));
  saveFile(`${current.name} ${new Date().toISOString().slice(0, 10)}.csv`, toCsv([CSV_COLUMNS.map(([, label]) => label), ...rows]), 'text/csv');
}

// Asks for the parts to import: cells pasted from any spreadsheet, so nobody has to save it as a CSV file first, or a CSV file.
function openImportDialog() {
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Import spreadsheet</h2>
      <p class="muted small">In Excel, Google Sheets or any spreadsheet, copy your parts along with the row of column names, then paste them here. Or choose a CSV file, like a backup from Export CSV.</p>
      <textarea rows="5" placeholder="Paste here" aria-label="Cells copied from a spreadsheet"></textarea>
      <p class="error" role="alert" hidden></p>
      <div class="row">
        <button type="button" id="choose-csv" class="secondary">Choose CSV file</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  const problem = dialog.querySelector('.error');
  const preview = (source, text, separator) => {
    try {
      openImportPreview(source, parseCsv(text, separator));
    } catch (error) {
      problem.textContent = error.message;
      problem.hidden = false;
    }
  };
  dialog.querySelector('textarea').onpaste = (e) => {
    e.preventDefault();
    preview('pasted cells', e.clipboardData.getData('text/plain'), '\t');
  };
  dialog.querySelector('#choose-csv').onclick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.onchange = () => input.files[0].text().then((text) => preview(input.files[0].name, text)).catch(showError);
    input.click();
  };
  dialog.showModal();
}

// A column name the way CSV_COLUMNS lists it: lowercase words, so "Qty." is qty and "Part#" is part #.
const columnName = (text) => text.toLowerCase().replaceAll('#', ' # ').replace(/[^\p{L}\p{N}#]+/gu, ' ').trim();

// Which CSV_COLUMNS key each column most likely holds, by its name; '' for columns the app doesn't know.
function csvKeys(headers) {
  const names = headers.map(columnName);
  const keys = names.map(() => '');
  for (const [key, label, others] of CSV_COLUMNS) {
    for (const name of [columnName(label), ...others]) {
      const i = names.findIndex((n, j) => n === name && !keys[j]);
      if (i >= 0) {
        keys[i] = key;
        break;
      }
    }
  }
  return keys;
}

// A count from a spreadsheet cell: "1,200", "6.00" and "250 pcs" are whole numbers, "lots" and "2.5" aren't (NaN).
function wholeNumber(text) {
  const number = text.replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/(\d)\s*\p{L}+\.?$/u, '$1');
  return /^\d+(\.0*)?$/.test(number) ? Number(number) : NaN;
}

// A new part from a row of the file, or the reason the row can't be one.
function csvPart(values, projectId) {
  // Every detail but notes is one line, like its box in the part form, so a cell's line breaks become spaces.
  const text = (key, max = 200) => {
    const value = (values[key] ?? '').trim();
    return (key === 'notes' ? value : value.replace(/\s*\n\s*/g, ' ')).slice(0, max);
  };
  if (!text('name')) return { problem: 'no item name' };
  const quantity = text('quantity') ? wholeNumber(text('quantity')) : 0;
  if (!Number.isInteger(quantity) || quantity < 0 || quantity > 1000000) return { problem: 'quantity not a whole number' };
  const minQuantity = text('minQuantity') ? wholeNumber(text('minQuantity')) : null;
  if (minQuantity !== null && (!Number.isInteger(minQuantity) || minQuantity < 0 || minQuantity > 1000000)) {
    return { problem: 'low stock at not a whole number' };
  }
  const counts = UNIT_CONDITIONS.map(([key]) => [key, text(key) ? wholeNumber(text(key)) : 0]);
  if (counts.some(([, n]) => !Number.isInteger(n) || n < 0) || counts.reduce((sum, [, n]) => sum + n, 0) > quantity) {
    return { problem: 'damaged or broken not a whole number up to the quantity' };
  }
  const condition = text('condition').toLowerCase();
  // "3D printed" or "3d-print"; anything else is bought.
  const made = Object.keys(MADE).find((key) => [key, MADE[key].toLowerCase()].includes(text('made').toLowerCase()));
  const link = webLink(text('link', 1000));
  return {
    part: {
      projectId,
      name: text('name'),
      partNumber: text('partNumber'),
      quantity,
      location: text('location'),
      supplier: text('supplier'),
      category: canonicalCategory(text('category')).slice(0, 200),
      unit: text('unit'),
      condition: Object.hasOwn(CONDITION_LABELS, condition) ? condition : '',
      notes: text('notes', 1000),
      tags: parseTags(text('tags')),
      ...(made && { made }),
      ...(made && text('material') && { material: text('material') }),
      ...(text('barcode') && { barcode: text('barcode') }),
      ...(text('spot') && { spot: text('spot').toUpperCase() }),
      ...(link && { link }),
      ...(minQuantity !== null && { minQuantity }),
      ...(quantity > 1 && Object.fromEntries(counts.filter(([, n]) => n))),
    },
  };
}

// What the rows would add to the inventory on screen, with each part detail read from the column columnOf gives it:
// the new parts, the rows left out (reason → their item names) and the locations the team doesn't have yet. Parts
// already there (same name or part number) are left out, so importing the same rows twice adds nothing.
function importPlan(rows, columnOf) {
  const current = currentProject();
  const existing = inventoryParts(current.id);
  const parts = [];
  const skipped = {};
  const skip = (problem, name) => (skipped[problem] ??= []).push(name);
  for (const row of rows) {
    const values = Object.fromEntries([...columnOf].map(([key, i]) => [key, row[i]]));
    const { part, problem } = csvPart(values, current.id);
    if (problem) skip(problem, values.name?.trim() ?? '');
    else if (existing.some((p) => sameName(p.name, part.name) || (part.partNumber && p.partNumber === part.partNumber))) skip(`already in ${current.name}`, part.name);
    else parts.push(part);
  }
  // A location is spelled the way the team (or the first row with it) spells it, ignoring capitals.
  const spellings = new Map(state.locations.map((l) => [l.name.toLowerCase(), l.name]));
  const newLocations = [];
  for (const part of parts.filter((p) => p.location)) {
    const key = part.location.toLowerCase();
    if (!spellings.has(key)) {
      spellings.set(key, part.location);
      newLocations.push(part.location);
    }
    part.location = spellings.get(key);
  }
  // A spot only stays when the part's location is a grid with that spot.
  for (const part of parts.filter((p) => p.spot && !partSpot(p))) delete part.spot;
  return { parts, skipped, newLocations };
}

// Shows what a spreadsheet's rows will add to the inventory on screen, with a menu for each column saying which part
// detail it holds, guessed from the column's name. Changing one updates the preview. Nothing already in the inventory
// is changed.
function openImportPreview(source, rows) {
  const current = currentProject();
  // The column names are the first row with more than one cell filled in, so a title above them is left out.
  const namesAt = Math.max(0, rows.findIndex((row) => row.filter((v) => v.trim()).length > 1));
  const headers = rows[namesAt] ?? [];
  const body = rows.slice(namesAt + 1);
  if (!body.length) throw new Error(`No parts found in ${source}. Include the row of column names and the parts under it.`);
  const keys = csvKeys(headers);
  // Columns with no name and nothing in them, like the empty ones at the end of some files, aren't listed.
  const columns = [...Array(Math.max(...rows.map((row) => row.length))).keys()]
    .filter((i) => headers[i]?.trim() || body.some((row) => row[i]?.trim()));
  const sample = (i) => body.find((row) => row[i]?.trim())?.[i].trim() ?? '';

  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2></h2>
      <p class="muted small">From ${esc(source)} into ${esc(current.name)}. Nothing already in ${esc(current.name)} is changed.</p>
      <div class="import-columns">
        <p class="muted small">What each column holds:</p>
        ${columns.map((i) => `<label><span>${esc(headers[i]?.trim() || `Column ${i + 1}`)}<small>${esc(sample(i))}</small></span>
          <select data-column="${i}"><option value="">Leave out</option>${CSV_COLUMNS.map(([key, label]) =>
            `<option value="${key}" ${keys[i] === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`).join('')}
      </div>
      <div class="import-found"></div>
      <div class="row">
        <button value="import">Import</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const selects = [...form.querySelectorAll('[data-column]')];
  let plan;
  const update = () => {
    const columnOf = new Map(selects.filter((s) => s.value).map((s) => [s.value, Number(s.dataset.column)]));
    plan = importPlan(body, columnOf);
    const notes = [
      ...Object.entries(plan.skipped).map(([problem, names]) => {
        const named = names.filter(Boolean);
        const examples = named.length ? `: ${listNames(named)}` : '';
        return `Skipped ${names.length}, ${problem}${examples}`;
      }),
      ...(plan.newLocations.length ? [`New locations: ${plan.newLocations.join(', ')}`] : []),
    ];
    form.querySelector('h2').textContent = `Import ${countParts(plan.parts.length)}`;
    form.querySelector('.import-found').innerHTML = !columnOf.has('name')
      ? '<p class="muted small">Pick the column with each part’s name as Item.</p>'
      : `${notes.length ? `<ul class="small">${notes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul>` : ''}
        <ul class="members">${plan.parts.slice(0, 5).map((p) => `<li><strong>${esc(p.name)}</strong>
          <span class="muted small">${esc([`qty ${p.quantity}`, p.location, p.partNumber].filter(Boolean).join(' · '))}</span></li>`).join('')}
          ${plan.parts.length > 5 ? `<li class="muted small">and ${plan.parts.length - 5} more</li>` : ''}</ul>`;
    form.querySelector('button[value="import"]').disabled = !plan.parts.length;
  };
  form.querySelector('.import-columns').onchange = (e) => {
    // Each detail comes from one column, so picking it for this one takes it off any other.
    selects.forEach((select) => {
      if (select !== e.target && select.value === e.target.value) select.value = '';
    });
    update();
  };
  form.onsubmit = (e) => {
    if (e.submitter.value === 'import') importParts(plan.parts, plan.newLocations, source);
  };
  update();
  if (!dialog.open) dialog.showModal();
}

// Adds the parts, and the locations they name that the team doesn't have yet. Undo moves the parts to the trash.
function importParts(parts, newLocations, source) {
  newLocations.forEach((name) => fb.addLocation(name).catch(showError));
  const changes = parts.map((part) => [fb.newPartId(), part]);
  const name = countParts(parts.length);
  writeParts(changes, 'added', name, `Imported from ${source}`.slice(0, 1990));
  offerUndo(`Imported ${name}`, () => logged(Promise.all(changes.map(([id, data]) =>
    fb.moveToTrash({ kind: 'part', docId: id, name: data.name, data, uses: [] }, state.user))), 'deleted', name, 'Undo: removed after import'));
}

// A starter kit's parts, filled in from the catalog, into Main Inventory. Parts the team already has are left out, so adding
// a kit twice doesn't double it. Undo takes them back out, like an import.
async function openKitDialog() {
  const dialog = app.querySelector('#dialog');
  const kits = await Promise.all(KITS.map(async (kit) => ({
    name: kit.name,
    parts: (await Promise.all(kit.items.map(async ([partNumber, quantity, name]) => {
      const product = await findProduct(partNumber);
      // A choice on a product page reads "15mm Plastic Brackets ((REV-41-1305-PK8) 15mm Plastic 90 Degree Bracket - 8 Pack)":
      // only the choice is kept.
      if (product) name = product.name.replace(/^.*\(\([^)]*\)\s*(.+)\)$/, '$1');
      const part = {
        ...orderedPart({ name, partNumber, supplier: product?.supplier ?? kit.supplier, link: product?.link }, quantity),
        category: product?.category ? canonicalCategory(product.category) : '',
        unit: /\bpack\b|\bpk\d/i.test(`${name} ${partNumber}`) ? 'pack' : '',
      };
      return state.parts.some((p) => p.projectId === part.projectId && (p.partNumber === partNumber || sameName(p.name, name))) ? null : part;
    }))).filter(Boolean),
  })));
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Add a starter kit</h2>
      <p class="muted">Adds everything in the kit to Main Inventory in one go, with names, links and categories from the part catalog. Change the counts afterward if anything is missing.</p>
      <div class="kits">${kits.map((kit, i) => `
        <button value="${i}" class="secondary"${kit.parts.length ? '' : ' disabled'}><strong>${esc(kit.name)}</strong>
          <span class="muted small">${kit.parts.length ? countParts(kit.parts.length) : 'Already in your inventory'}</span></button>`).join('')}
      </div>
      <div class="row"><button value="" class="secondary">Cancel</button></div>
    </form>`;
  dialog.addEventListener('close', () => {
    const kit = kits[dialog.returnValue];
    if (kit) importParts(kit.parts, [], kit.name);
  }, { once: true });
  dialog.showModal();
}

// ---------- team backup ----------
// Export backup saves everything the team has in one .inv file (see backup.js). Restore backup adds what's in a backup to
// the team, or replaces the team with it. Either way things come back under their ids, so printed QR labels and project
// uses still find their parts, and what Replace removes goes to the trash.

// Every doc of the backed-up collections, read fresh rather than taken from the screen, so a backup made while the
// inventory is still loading isn't missing anything.
async function readTeam() {
  const docs = await Promise.all(BACKUP_COLLECTIONS.map((name) => fb.getCollection(name)));
  return Object.fromEntries(BACKUP_COLLECTIONS.map((name, i) => [name, docs[i]]));
}

async function exportBackup() {
  const { teamName } = state.connection;
  saveFile(`${teamName} backup ${new Date().toISOString().slice(0, 10)}.inv`, makeBackup(teamName, await readTeam()), 'application/octet-stream');
}

// Asks for a backup file. Only computers' file pickers are set to .inv files: Android's can't tell a .inv file's type
// (the Android app's would crash), and other phone and tablet pickers filter by type too, so they list every file.
function chooseBackup() {
  if (!navigator.onLine) return showError(new Error('Restoring a backup needs an internet connection.'));
  const input = document.createElement('input');
  input.type = 'file';
  if (!/Android/.test(navigator.userAgent) && matchMedia('(pointer: fine)').matches) input.accept = '.inv';
  input.onchange = () => openRestoreDialog(input.files[0]).catch(showError);
  input.click();
}

// How describeEdit names what restoring changes besides parts (see RESTORE_PART_FIELDS).
const NAME_FIELDS = [['name', 'Name']];
const USE_FIELDS = [['quantity', 'Using'], ['packed', 'Packed']];
const GRID_FIELDS = [['rows', 'Rows'], ['cols', 'Columns']];
const ORDER_FIELDS = [['name', 'Item'], ['partNumber', 'Part #'], ['quantity', 'Qty'], ['supplier', 'Supplier'], ['link', 'Link'], ['notes', 'Notes'], ['status', 'Status']];
const BUILD_FIELDS = [['name', 'Part'], ['quantity', 'Qty'], ['notes', 'Notes'], ['status', 'Status']];
const useDetails = (use) => ({ quantity: use.quantity, packed: use.packed === undefined ? '' : use.packed ? 'Yes' : 'No' });

// What restoring a backup does: `add` holds what's in it and not in the team. Add mode keeps everything the team has;
// with `duplicates`, parts the team already has are added again as copies, and without it, a part with the same name or
// part number as one in the same inventory is left out. Replace makes the team match the backup: `change` holds what
// differs from it, and `remove` what isn't in it. Something whose inventory or part won't be there goes in Main
// Inventory, or for an order, becomes an order for a new part, like bringing it back from the trash. Uses and make list
// items of a project or part that won't be there are left out.
function restorePlan(backup, team, { replace, duplicates }) {
  const byId = (docs) => new Map(docs.map((d) => [d.id, d]));
  const [projects, parts, uses, orders, builds] = [team.projects, team.parts, team.uses, team.orders, team.builds].map(byId);
  const [backupProjects, backupParts, backupOrders, backupBuilds] = [backup.projects, backup.parts, backup.orders, backup.builds].map((docs) => new Set(docs.map((d) => d.id)));
  const projectIds = new Set([fb.MAIN_PROJECT, ...backupProjects, ...(replace ? [] : projects.keys())]);
  const inventoryOf = (id) => (projectIds.has(id) ? id : fb.MAIN_PROJECT);
  const names = new Map([...team.projects, ...backup.projects].map((p) => [p.id, p.name]));
  const named = (part) => ({ ...part, projectId: names.get(part.projectId) });
  const printed = new Set(team.printed.map((p) => p.id));
  const add = {
    locations: backup.locations.filter((saved) => !team.locations.some((l) => sameName(l.name, saved.name))),
    projects: [], parts: [], uses: [], orders: [], builds: [],
    printed: backup.printed.filter((key) => !printed.has(key)),
  };
  const change = { projects: [], parts: [], uses: [], orders: [], builds: [], locations: [] };
  if (replace) {
    for (const saved of backup.locations) {
      const now = team.locations.find((l) => sameName(l.name, saved.name));
      const how = now && describeEdit(now, saved, GRID_FIELDS);
      if (how) change.locations.push({ id: now.id, grid: gridSize(saved), text: `${now.name}: ${how}` });
    }
  }
  for (const { id, ...project } of backup.projects) {
    const now = projects.get(id);
    if (!now) add.projects.push({ id, ...project, source: project.source && inventoryOf(project.source) });
    else if (replace && now.name !== project.name) change.projects.push({ id, name: project.name, text: `${TYPES[typeOf(now)].label}: ${describeEdit(now, project, NAME_FIELDS)}` });
  }
  const sameItem = (a, b) => a.projectId === b.projectId && (sameName(a.name, b.name) || (b.partNumber && a.partNumber === b.partNumber));
  for (const { id, ...saved } of backup.parts) {
    const part = { ...saved, projectId: inventoryOf(saved.projectId) };
    const now = parts.get(id);
    if (replace && now) {
      const [before, after] = [partData(now), partData(part)];
      const how = describeEdit(named(before), named(after), RESTORE_PART_FIELDS);
      if (how) change.parts.push({ id, fields: changedFields(before, after, RESTORE_PART_FIELDS), text: `${before.name}: ${how}` });
    } else if (now) {
      if (duplicates) add.parts.push({ id: fb.newPartId(), ...part });
    } else if (replace || duplicates || !team.parts.some((p) => sameItem(p, part))) add.parts.push({ id, ...part });
  }
  const partIds = new Set([...(replace ? backupParts : parts.keys()), ...add.parts.map((p) => p.id)]);
  // A use without a quantity is never written, since setUse would delete it.
  for (const use of backup.uses.filter((u) => u.quantity > 0 && projectIds.has(u.projectId) && partIds.has(u.partId))) {
    const now = uses.get(`${use.projectId}_${use.partId}`);
    if (!now) add.uses.push(use);
    else if (replace) {
      const how = describeEdit(useDetails(now), useDetails(use), USE_FIELDS);
      if (how) change.uses.push({ use, text: `${parts.get(use.partId)?.name ?? 'A part'} in ${projects.get(use.projectId)?.name ?? 'a project'}: ${how}` });
    }
  }
  for (const { id, ...saved } of backup.orders) {
    const order = partIds.has(saved.partId) ? saved : { ...saved, partId: '' };
    const now = orders.get(id);
    if (!now) add.orders.push({ id, ...order });
    else if (replace) {
      const how = describeEdit(now, order, ORDER_FIELDS);
      if (how) change.orders.push({ id, order, text: `Order for ${now.name}: ${how}` });
    }
  }
  for (const { id, ...build } of backup.builds.filter((b) => partIds.has(b.partId))) {
    const now = builds.get(id);
    if (!now) add.builds.push({ id, ...build });
    else if (replace) {
      const how = describeEdit(now, build, BUILD_FIELDS);
      if (how) change.builds.push({ id, build, text: `Make list ${now.name}: ${how}` });
    }
  }
  if (!replace) return { add, change, remove: { projects: [], parts: [], uses: [], orders: [], builds: [], locations: [] } };
  const backupUses = new Set(backup.uses.map((u) => `${u.projectId}_${u.partId}`));
  const remove = {
    projects: team.projects.filter((p) => !projectIds.has(p.id)),
    parts: team.parts.filter((p) => !partIds.has(p.id)),
    // Uses of the parts and projects that go to the trash go with them.
    uses: team.uses.filter((u) => projectIds.has(u.projectId) && partIds.has(u.partId) && !backupUses.has(u.id)),
    orders: team.orders.filter((o) => !backupOrders.has(o.id)),
    builds: team.builds.filter((b) => !backupBuilds.has(b.id)),
    locations: team.locations.filter((l) => !backup.locations.some((saved) => sameName(l.name, saved.name))),
  };
  return { add, change, remove };
}

// Lines naming what's in a group of docs, like "2 parts: Speed servo, Color sensor V3".
function planLines({ projects = [], parts = [], uses = [], orders = [], builds = [], locations = [], printed = [] }) {
  return [
    ...Object.entries(TYPES).map(([type, { label, plural }]) => {
      const names = projects.filter((p) => typeOf(p) === type).map((p) => p.name);
      return names.length && `${count(names.length, label.toLowerCase(), plural.toLowerCase())}: ${listNames(names)}`;
    }),
    parts.length && `${countParts(parts.length)}: ${listNames(parts.map((p) => p.name))}`,
    uses.length && `${count(uses.length, 'item')} in projects and packing lists`,
    orders.length && `${count(orders.length, 'order')}: ${listNames(orders.map((o) => o.name))}`,
    builds.length && `${count(builds.length, 'make list item')}: ${listNames(builds.map((b) => b.name))}`,
    locations.length && `${count(locations.length, 'location')}: ${listNames(locations.map((l) => l.name))}`,
    printed.length && `${count(printed.length, 'QR label')} marked as printed`,
  ].filter(Boolean);
}

// Asks how to restore a backup file, showing what each way does. Add keeps everything the team has. Replace makes the
// team match the backup, so it asks for the team number (or name, for teammates who joined with a code) to be typed
// first. A team with nothing in it yet just gets the backup.
async function openRestoreDialog(file) {
  const backup = readBackup(file.name, await file.text());
  const team = await readTeam();
  const teamName = state.connection.teamName;
  const empty = !team.parts.length && !team.orders.length && team.projects.every((p) => p.id === fb.MAIN_PROJECT);
  const confirmText = String(state.connection.teamNumber ?? teamName);
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Restore backup</h2>
      <p class="muted small">Backup of ${esc(backup.team)}, saved ${esc(new Date(backup.saved).toLocaleString())}.</p>
      ${empty ? '' : `
        <fieldset class="types pair">
          <legend>How to restore</legend>
          <label><input type="radio" name="mode" value="add" checked />Add</label>
          <label><input type="radio" name="mode" value="replace" />Replace</label>
        </fieldset>`}
      <div class="restore-plan"></div>
      <div class="row">
        <button value="restore">Restore</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const button = form.querySelector('[value="restore"]');
  const section = (heading, lines) => (lines.length ? `<p class="small">${heading}</p><ul class="small">${lines.map((text) => `<li>${esc(text)}</li>`).join('')}</ul>` : '');
  let plan, replace;
  const update = () => {
    const { add, change, remove } = plan;
    const hasWork = [add, change, remove].some((group) => Object.values(group).some((list) => list.length));
    button.disabled = !hasWork || (replace && !empty && form.confirm.value.trim().toLowerCase() !== confirmText.toLowerCase());
  };
  const render = () => {
    replace = empty || form.mode.value === 'replace';
    const duplicates = !replace && form.exclude?.checked === false;
    plan = restorePlan(backup, team, { replace, duplicates });
    const { add, change, remove } = plan;
    const changes = Object.values(change).flat().map((c) => c.text);
    const adds = planLines(add);
    const removes = planLines(remove);
    form.querySelector('.restore-plan').innerHTML = `
      ${empty ? `<p class="muted small">Adds everything in the backup to ${esc(teamName)}.</p>` : replace
        ? `<p class="muted small">Makes ${esc(teamName)} match the backup. Parts, projects and orders that aren’t in it go to the Trash for ${TRASH_DAYS} days.</p>`
        : `<p class="muted small">Adds what’s in the backup to ${esc(teamName)}. Nothing is changed or deleted.</p>
          <label class="check"><input type="checkbox" name="exclude" ${duplicates ? '' : 'checked'} />Exclude duplicates (parts with the same name or part number in the same inventory)</label>`}
      ${section('Adds', adds)}
      ${section('Changes back', [...changes.slice(0, 5), ...(changes.length > 5 ? [`and ${changes.length - 5} more`] : [])])}
      ${section('Removes', removes)}
      ${adds.length || changes.length || removes.length ? '' : `<p>${esc(teamName)} already has everything in this backup.</p>`}
      ${replace && !empty ? `<label>Type ${esc(confirmText)} to confirm<input name="confirm" autocomplete="off" /></label>` : ''}`;
    update();
  };
  form.onchange = (e) => { if (['mode', 'exclude'].includes(e.target.name)) render(); };
  form.oninput = update;
  render();
  form.onsubmit = (e) => {
    if (e.submitter.value !== 'restore') return;
    e.preventDefault();
    button.disabled = true;
    button.textContent = 'Restoring…';
    const removed = plan.remove.parts.length + plan.remove.projects.length + plan.remove.orders.length;
    restoreBackup(plan, team, file.name).then(() => {
      dialog.close();
      showMessage('Backup restored', replace
        ? `${esc(teamName)} now matches ${esc(file.name)}.${removed ? ` Removed items will stay in the <button type="button" id="open-trash" class="link inline">Trash</button> for ${TRASH_DAYS} days.` : ''}`
        : `Added what was in ${esc(file.name)} to ${esc(teamName)}.`);
      app.querySelector('#open-trash')?.addEventListener('click', () => {
        document.getElementById('ask').close();
        openTrashDialog();
      });
    }, (error) => {
      dialog.close();
      showError(error);
    });
  };
  dialog.showModal();
}

// Writes a restore in the order the rules check that things exist: inventories before the projects that name them and the
// parts in them, parts before their uses and orders. What Replace removes goes last, parts, projects and orders through
// the trash with their uses.
async function restoreBackup({ add, change, remove }, team, source) {
  const create = (p) => fb.createProject(p.id, p.name, p.source, p.kind);
  const log = (action, n, details) => n && fb.logChange(me(), action, countParts(n), details.slice(0, 2000));
  const usesOf = (key, id) => team.uses.filter((u) => u[key] === id).map(useData);
  const trash = (kind, { id, ...data }, uses) => fb.moveToTrash({ kind, docId: id, name: data.name, data, uses }, state.user);
  await Promise.all([
    ...add.locations.map((l) => fb.addLocation(l.name, gridSize(l))),
    ...change.locations.map(({ id, grid }) => fb.setGrid(id, grid)),
    ...add.projects.filter((p) => !p.source).map(create),
  ]);
  await Promise.all([
    ...add.projects.filter((p) => p.source).map(create),
    ...change.projects.map(({ id, name }) => fb.renameProject(id, name)),
  ]);
  await Promise.all([
    fb.saveParts(add.parts.map(({ id, ...part }) => [id, part]), state.user),
    fb.updateParts(change.parts.map(({ id, fields }) => [id, fields]), state.user),
    log('added', add.parts.length, `Restored from ${source}`),
    log('edited', change.parts.length, `Restored from ${source}: ${change.parts.map((c) => c.text).join('; ')}`),
  ]);
  await Promise.all([
    ...[...add.uses, ...change.uses.map((c) => c.use)].map((u) => fb.setUse(u.projectId, u.partId, u.quantity, u.packed)),
    ...[...add.orders, ...change.orders.map((c) => ({ id: c.id, ...c.order }))].map(({ id, ...order }) => fb.saveOrder(id, order)),
    ...[...add.builds, ...change.builds.map((c) => ({ id: c.id, ...c.build }))].map(({ id, ...build }) => fb.saveBuild(id, build)),
    fb.markPrinted(add.printed),
  ]);
  await Promise.all([
    ...remove.parts.map((p) => trash('part', { ...partData(p), id: p.id }, usesOf('partId', p.id))),
    ...remove.uses.map((u) => fb.setUse(u.projectId, u.partId, 0)),
    ...remove.orders.map((o) => trash('order', o, [])),
    fb.deleteBuilds(remove.builds.map((b) => b.id)),
    log('deleted', remove.parts.length, `Replaced by ${source}`),
  ]);
  // Projects go after their parts, so a part's trash entry is written while its project is still there.
  await Promise.all(remove.projects.map((p) => trash('project', p, usesOf('projectId', p.id))));
  await Promise.all(remove.locations.map((l) => fb.deleteLocation(l.id)));
}

// In the parts list, Low stock opens the To order form filled in for the part (see openListTab).
const lowBadge = (partId, link = false) => !lowStock(partId) ? ''
  : link ? `<button type="button" class="badge low" data-goto="orders:need" data-order-part="${esc(partId)}" title="Add to To order">Low stock</button>`
    : '<small class="badge low">Low stock</small>';
// One badge for what still needs ordering and another for what's ordered.
// In the parts list (`link`), a badge is a button that opens that page at that list (see openListTab).
const listBadge = (page, status, kind, text, n, link) => link
  ? `<button type="button" class="badge ${kind}" data-goto="${page}:${status}">${n} ${text}</button>`
  : `<small class="badge ${kind}">${n} ${text}</small>`;
const orderBadge = (partId, link = false) => [['need', 'to-order', 'to order'], ['ordered', 'on-order', 'on order']]
  .map(([status, kind, text]) => [status, kind, text, ordering(partId, status)])
  .filter(([, , , n]) => n)
  .map(([status, kind, text, n]) => listBadge('orders', status, kind, text, n, link))
  .join('');
// One badge for what's still to make on the make list and another for what's being made.
const buildBadge = (partId, link = false) => [['need', 'to-make', 'not started'], ['making', 'making', 'in progress']]
  .map(([status, kind, text]) => [status, kind, text, making(partId, status)])
  .filter(([, , , n]) => n)
  .map(([status, kind, text, n]) => listBadge('builds', status, kind, text, n, link))
  .join('');

// Opens Orders or Make list at one of its lists (To order, Ordered, Not started...). With `orderPart`, Orders opens its Add
// form filled in for that part: enough to get it back above its "Low stock at", less what's already on order. Nothing is
// ordered until Add is pressed.
function openListTab(page, status, orderPart = null) {
  app.querySelector(`.tabs [data-tab="${page}"]`).click();
  // After the tab switch, which waits for the old page to fade.
  setTimeout(async () => {
    app.querySelector(`#tabpage [data-tab="${status}"][aria-pressed="false"]`)?.click();
    if (!orderPart) return;
    const form = app.querySelector('#tabpage form');
    // The form drops open once the page card has finished growing in (showTab), so its own grow plays instead of being cut off.
    await form.heightAnimation?.finished.catch(() => {});
    const details = form.querySelector('#order-form');
    if (!details.open) details.querySelector(':scope > summary').click();
    const free = orderPart.quantity - inUse(orderPart.id);
    const quantity = Math.max(1, (orderPart.minQuantity ?? 0) - free + 1 - onOrder(orderPart.id));
    form.name.value = orderPart.name;
    form.quantity.value = quantity;
    form.partNumber.value = orderPart.partNumber ?? '';
    form.supplier.value = orderPart.supplier ?? '';
    form.link.value = orderPart.link ?? '';
    form.quantity.focus({ preventScroll: true });
    form.quantity.select();
    // Once the form has grown to full height, so the filled-in fields are on screen (on phones they start below it).
    setTimeout(() => form.quantity.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300);
  }, 150);
}
const madeBadge = (made) => (made ? `<small class="badge made">${MADE[made]}</small>` : '');
const conditionBadge = (condition) => ['used', 'damaged', 'broken'].includes(condition)
  ? `<small class="badge ${condition}">${CONDITION_LABELS[condition]}</small>` : '';
// How many of the part are damaged or broken. Never more than are in stock, since − and + don't change these counts.
const unitsBadge = (p) => UNIT_CONDITIONS
  .map(([key]) => [key, Math.min(p[key] ?? 0, p.quantity)])
  .filter(([, n]) => n)
  .map(([key, n]) => `<small class="badge ${key}">${n} ${key}</small>`)
  .join('');
// Phones show a part as a short card, with its location (and inventory, outside inventories) and part number on one
// line under the name. Supplier and category are left to the part dialog there.
// Each piece is its own span, so a line breaks between pieces instead of inside a part number.
const cardMeta = (p, withInventory) => [[p.location, findButton(p)], [withInventory && inventoryNote(p)], [p.partNumber]]
  .filter(([text]) => text).map(([text, html = '']) => `<span>${esc(text)}${html}</span>`).join('');
// The part's link, in the Part # column, which phones' short cards leave out.
// A made part's link is its file (CAD, STL or slicer file).
const partLink = (p) => p.link ? `<a class="part-link small" href="${esc(p.link)}" target="_blank" rel="noopener" aria-label="${p.made ? 'File' : 'Link'}: ${esc(p.name)}">${p.made ? 'File' : 'Link'} ↗</a>` : '';
const notesLine = (notes) => notes ?`<div class="notes muted small">${esc(notes.split('\n')[0])}</div>` : '';

// Free count plus a chip for every project using this inventory part, opening that project.
function usedIn(part) {
  const uses = usesOfPart(part.id).filter(holdsPart);
  if (!uses.length) return '';
  const free = part.quantity - part.inUse;
  const chips = uses.map((u) => {
    const name = esc(project(u.projectId)?.name);
    return `<button class="use" data-project="${esc(u.projectId)}" data-quantity="${u.quantity}" aria-label="Used in ${name}: ${u.quantity}">${name}</button>`;
  }).join('');
  return `<div class="in-use"><span class="${free < 0 ? 'over' : ''}">${free < 0 ? `${-free} short` : `${free} free`}</span>${chips}</div>`;
}

// ---------- links and labels ----------

const partLabel = (part) => ({
  key: `part-${part.id}`,
  url: `${WEB_URL}#${new URLSearchParams({ part: part.id })}`,
  title: part.name,
  subtitle: [part.partNumber, placeText(part)].filter(Boolean).join('\n'),
});

// The inventory a bin label opens: the one on screen, or while a project or packing list is on screen (they hold no
// parts of their own), the inventory with the most parts in that bin.
function binInventory(name) {
  if (!currentProject().source) return state.projectId;
  const counts = new Map();
  for (const p of state.parts) if (p.location === name) counts.set(p.projectId, (counts.get(p.projectId) ?? 0) + 1);
  const [most] = [...counts].sort((a, b) => b[1] - a[1]);
  return most?.[0] ?? fb.MAIN_PROJECT;
}

const locationLabel = (name) => {
  const projectId = binInventory(name);
  return {
    key: `bin-${projectId}-${encodeURIComponent(name)}`,
    url: `${WEB_URL}#${new URLSearchParams({ project: projectId, location: name })}`,
    title: name,
    subtitle: project(projectId).name,
  };
};

// A label for each spot of a grid location, so every drawer can have its own. Scanning one shows that spot.
// Each label's title is its spot.
// They have no key, so they aren't remembered as printed.
const spotLabels = (name) => {
  const { url, title } = locationLabel(name);
  const grid = gridLocation(name);
  return Array.from({ length: grid.rows * grid.cols }, (_, i) => {
    const spot = spotName(Math.floor(i / grid.cols), i % grid.cols);
    return { url: `${url}&${new URLSearchParams({ spot })}`, title: spot, subtitle: title };
  });
};

// Prints labels and remembers them as printed, so the labels dialog can pick out the ones still to print.
// They print in the style last picked in the labels dialog.
function printAndMark(labels) {
  printLabels(labels, localStorage.getItem(LABEL_STYLE_KEY) ?? 'normal').catch(showError);
  fb.markPrinted([...new Set(labels.filter((l) => l.key).map((l) => l.key))]).catch(showError);
}

const MAX_COPIES = 500;

// Print label, for one part or location: asks how many copies, 1 to start with.
async function printCopies(label) {
  const answer = await ask(`How many copies of the ${label.title} label?`, 1);
  if (!answer) return;
  const copies = Number(answer);
  if (!Number.isInteger(copies) || copies < 1 || copies > MAX_COPIES) throw new Error(`Enter a whole number from 1 to ${MAX_COPIES}.`);
  printAndMark(Array(copies).fill(label));
}

// A scan is one of the app's own QR labels, or the barcode on a part's package.
function openScanned(text) {
  if (text.startsWith(WEB_URL)) return openLink(new URLSearchParams(new URL(text).hash.slice(1)));
  return openBarcode(text.trim());
}

// Opens what a label points at: one part, or one location in a project.
function openLink(params) {
  if (params.has('part')) {
    const part = state.parts.find((p) => p.id === params.get('part'));
    if (!part) throw new Error('That label’s part isn’t in this team’s inventory anymore.');
    switchProject(part.projectId);
    return openTakeDialog(part);
  }
  if (params.has('location')) {
    if (!project(params.get('project'))) throw new Error('That label’s project isn’t in this team anymore.');
    switchProject(params.get('project'));
    state.location = params.get('location');
    renderRows();
    if (!params.has('spot')) return;
    const grid = gridLocation(state.location);
    if (!grid || !onGrid(grid, params.get('spot'))) throw new Error(`${state.location} has no spot ${params.get('spot')} anymore.`);
    return openGridDialog(grid, null, params.get('spot'));
  }
  throw new Error('That QR code isn’t an inventory label.');
}

// Opens the part a package barcode belongs to. A new part is added to the inventory, filled in from the supplier
// catalog when the barcode is listed there, or else remembering the barcode so the next scan finds the part.
async function openBarcode(code) {
  if (code.length > 200) throw new Error('That code is too long to be a part’s barcode.');
  // A part with this barcode or part number opens without the catalog; otherwise the catalog may know its part number.
  let part = partWithCode(code);
  const product = part ? null : await findProduct(code);
  if (product) part = partWithCode(product.partNumber);
  if (part) {
    switchProject(part.projectId);
    return openTakeDialog(part);
  }
  // New parts go into the inventory on screen, or Main Inventory when a project is.
  if (currentProject().source) switchProject(fb.MAIN_PROJECT);
  if (product) {
    const { name, partNumber, supplier, link } = product;
    const category = product.category && canonicalCategory(product.category);
    return openPartDialog(null, { name, partNumber, supplier, link, category, quantity: 1 }, `Filled in from the ${supplier} catalog.`);
  }
  openPartDialog(null, { barcode: code, quantity: 1 }, 'This barcode isn’t in the supplier catalog. Fill in the part once, and scanning it again will find it.');
}

// Fills a form's item, supplier and link from the supplier catalog as its part number is typed. What it filled follows
// the part number, so a partial number's match is replaced; whatever the user typed in those fields stays.
function autofillFromCatalog(form) {
  const filled = { name: '', supplier: '', link: '' };
  form.partNumber.addEventListener('input', () => {
    findProduct(form.partNumber.value).then((product) => {
      for (const key of Object.keys(filled)) {
        if (form[key].readOnly || (form[key].value && form[key].value !== filled[key])) continue;
        form[key].value = filled[key] = product?.[key] ?? '';
      }
    }).catch(showError);
  });
}

// Scans a package barcode into the part form, and fills the form's empty fields from the supplier catalog.
async function scanBarcodeInto(form) {
  const code = (await scanCode(document.getElementById('ask'), 'Scan a barcode', 'Point the camera at the barcode on the part’s package.', BARCODES))?.trim();
  if (!code) return;
  form.barcode.value = code;
  const product = await findProduct(code);
  if (!product) return;
  for (const key of ['name', 'partNumber', 'supplier', 'link']) {
    if (!form[key].value) form[key].value = product[key] ?? '';
  }
  if (product.category && !form.category.value) setCategory(form.category, canonicalCategory(product.category));
  showCatalogPhoto(form);
}

// Shows the supplier's photo of the part number in the part form, when the catalog has one.
// Photos load from the supplier's website, so offline they're left out.
async function showCatalogPhoto(form) {
  const photo = form.querySelector('.part-photo');
  const image = (await findProduct(form.partNumber.value).catch(() => null))?.image;
  photo.hidden = !image;
  if (image) photo.src = image;
}

// A catalog part's photo, for the inventory and the catalog search results. It sends the supplier's website no address
// of the page it's on.
const catalogPhoto = (image, className) => `<img class="${className}" src="${esc(image)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`;

// The catalog search box of the part form and the order form, wired by searchCatalogInto.
const CATALOG_SEARCH = `<div class="field catalog-search">
        <label for="catalog-search">Search the parts catalog</label>
        <div class="catalog-row">
          <input id="catalog-search" type="search" autocomplete="off" placeholder="Name or part #" />
          <select aria-label="Supplier"><option value="">All suppliers</option></select>
        </div>
        <ul class="picker" hidden></ul>
        <p class="catalog-count muted small" hidden></p>
      </div>`;

// Lists catalog parts matching what's typed in a form's catalog search, from every supplier or the one picked.
// Picking a part fills in its name, part number, supplier and link, then onPick(product) fills the rest the form has.
function searchCatalogInto(form, field, onPick) {
  const search = field.querySelector('input');
  const supplier = field.querySelector('select');
  const list = field.querySelector('ul');
  let found = [];
  let searches = 0;
  catalogSuppliers().then((names) => names.forEach((name) => supplier.add(new Option(name)))).catch(() => {}); // the search reports a failed load
  const count = field.querySelector('.catalog-count');
  catalogSize().then((size) => {
    count.innerHTML = `${size.toLocaleString()} parts, with more always being added.${DEMO ? '' : ' <a href="#">Request a part here</a>'}`;
    count.hidden = false;
  }).catch(() => {});
  count.onclick = (e) => {
    if (!e.target.closest('a')) return;
    e.preventDefault();
    form.closest('dialog').close();
    openFeatureRequest();
  };
  const pick = (product) => {
    for (const key of ['name', 'partNumber', 'supplier', 'link']) form[key].value = product[key] ?? '';
    onPick(product);
    search.value = '';
    list.hidden = true;
    form.quantity.focus();
    form.quantity.select();
  };
  search.oninput = supplier.onchange = async () => {
    const query = search.value;
    const run = ++searches;
    const results = query.trim() ? await searchCatalog(query, supplier.value, 30).catch((error) => error) : [];
    if (run !== searches) return; // a later search is on its way
    list.hidden = !query.trim();
    if (results instanceof Error) return (list.innerHTML = `<li class="muted small">${esc(results.message)}</li>`);
    found = results;
    list.innerHTML = found.map((p, i) => `<li><button type="button" class="secondary" data-index="${i}">
        ${p.image ? catalogPhoto(p.image, 'thumb') : '<span class="thumb"></span>'}
        <span><strong>${esc(p.name)}</strong><span class="muted small">${esc(p.supplier)} · ${esc(p.partNumber)}</span></span>
      </button></li>`).join('') || '<li class="muted small">No catalog parts match. Fill in the part yourself below.</li>';
  };
  // Enter picks the best match instead of saving the form.
  search.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (found.length && !list.hidden) pick(found[0]);
  };
  list.onclick = (e) => {
    const index = e.target.closest('button')?.dataset.index;
    if (index !== undefined) pick(found[index]);
  };
  // A photo that can't load (offline) leaves an empty space, so the names stay lined up.
  list.addEventListener('error', (e) => (e.target.style.visibility = 'hidden'), true);
}

// Picks a category in a form's category picker, adding it to the picker when no part uses it yet.
function setCategory(select, category) {
  if (![...select.options].some((o) => o.value === category)) select.add(new Option(categoryLabel(category), category), select.options.length - 1);
  select.value = category;
  select.dispatchEvent(new Event('change')); // so "+ New category…" falls back to it
}

// The part a code is saved on as its barcode or part number. Prefers the inventory on screen.
function partWithCode(code) {
  const key = codeKey(code);
  const matches = state.parts.filter((p) => [p.barcode, p.partNumber].some((c) => c && codeKey(c) === key));
  return matches.find((p) => p.projectId === state.projectId) ?? matches[0];
}

// ---------- dialogs ----------

// A scanned part opens with its count and − / +, for taking some or putting some back. Edit part opens the full form.
function openTakeDialog(part) {
  const dialog = app.querySelector('#dialog');
  let quantity = part.quantity;
  dialog.innerHTML = `
    <form method="dialog" class="card take">
      <h2>${esc(part.name)}</h2>
      <p class="muted small">${esc([placeText(part), inventoryNote(part), part.partNumber].filter(Boolean).join(' · '))}</p>
      <div class="take-qty">
        <button type="button" class="step" data-delta="-1" aria-label="Remove one">−</button>
        <span></span>
        <button type="button" class="step" data-delta="1" aria-label="Add one">+</button>
      </div>
      <p id="take-free" class="muted small"></p>
      <div class="row">
        <button value="done">Done</button>
        <button value="edit" class="secondary">Edit part</button>
        ${partSpot(part) ? '<button value="find" class="secondary">Find part</button>' : ''}
      </div>
    </form>`;
  const render = () => {
    dialog.querySelector('.take-qty span').textContent = `${quantity}${part.unit ? ` ${part.unit}` : ''}`;
    dialog.querySelector('[data-delta="-1"]').disabled = !quantity;
    const used = inUse(part.id);
    const free = quantity - used;
    dialog.querySelector('#take-free').textContent = used ? `${free < 0 ? `${-free} short` : `${free} free`}, ${used} in use` : '';
  };
  dialog.querySelector('.take-qty').onclick = (e) => {
    const delta = Number(e.target.dataset.delta);
    if (!delta) return;
    buzz();
    quantity += delta;
    changeQuantity(part, delta);
    render();
  };
  dialog.querySelector('form').onsubmit = (e) => {
    if (!['edit', 'find'].includes(e.submitter.value)) return;
    e.preventDefault();
    const now = state.parts.find((p) => p.id === part.id);
    if (e.submitter.value === 'find') findPart(now);
    else openPartDialog(now);
  };
  render();
  if (!dialog.open) dialog.showModal();
}

function openLabelsDialog() {
  const dialog = app.querySelector('#dialog');
  const rows = visibleRows();
  const locations = unique(rows, 'location');
  const labels = [
    ...locations.map((name) => locationLabel(name)),
    ...rows.map(partLabel),
  ];
  const bins = labels.length - rows.length;
  const style = localStorage.getItem(LABEL_STYLE_KEY) ?? 'normal';
  // Each label prints once unless its copies are changed.
  // A grid location's row has a Spots button that opens its grid, to print a label for each picked spot too.
  const chosen = new Map(locations.filter(gridLocation).map((name) => [name, new Set()]));
  const spotsButton = (name) => (chosen.has(name)
    ? `<button type="button" class="spots" data-choose="${esc(name)}" aria-expanded="false" aria-label="Spot labels of ${esc(name)}"><span class="spot-count">Spots</span>${ICON_CHEVRON}</button>` : '');
  const spotsItem = (name) => (chosen.has(name) ? `<li class="spot-picker" data-spots-of="${esc(name)}" hidden>
      <div class="row">
        <button type="button" class="link" data-pick="all">All spots</button>
        <button type="button" class="link" data-pick="none">None</button>
      </div>
      <div class="grid-box">${gridHtml(gridLocation(name), '')}</div>
    </li>` : '');
  // Each label prints once unless its copies are changed. Printed ones are marked quietly; the rest start picked.
  const item = (label, i, name) => `<li class="label-row"><label>
    <input type="checkbox" data-index="${i}" ${state.printed.has(label.key) ? '' : 'checked'} />
    <span>${esc(label.title)}${state.printed.has(label.key) ? ' <span class="printed">printed</span>' : ''}</span>
  </label>${name ? spotsButton(name) : ''}<span class="copies">×<input type="number" data-copies="${i}" min="1" max="${MAX_COPIES}" step="1" required value="1" aria-label="Copies of ${esc(label.title)}" /></span></li>`;
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>QR labels</h2>
      <fieldset class="types label-styles">
        <legend>Style</legend>
        ${Object.entries(LABEL_STYLES).map(([value, name]) =>
          `<label><input type="radio" name="style" value="${value}" ${value === style ? 'checked' : ''} />${name}</label>`).join('')}
      </fieldset>
      <p class="muted small label-style-note"></p>
      <div class="row label-select">
        <span class="muted small">Select</span>
        <button type="button" class="link" data-select="new">Not printed</button>
        <button type="button" class="link" data-select="all">All</button>
        <button type="button" class="link" data-select="none">None</button>
      </div>
      <ul class="label-list">
        ${bins ? '<li><h3>Storage</h3></li>' : ''}${labels.slice(0, bins).map((l, i) => item(l, i, locations[i]) + spotsItem(locations[i])).join('')}
        ${rows.length ? '<li><h3>Parts</h3></li>' : ''}${labels.slice(bins).map((l, i) => item(l, bins + i)).join('')}
      </ul>
      <div class="row">
        <button value="print" id="print"></button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  const boxes = [...dialog.querySelectorAll('[data-index]')];
  // A copies box with no whole number in it counts as none until it's fixed; the form won't print until then.
  const copies = (i) => Math.max(0, Math.floor(Number(dialog.querySelector(`[data-copies="${i}"]`).value)) || 0);
  const picked = () => [
    ...boxes.filter((b) => b.checked).flatMap((b) => Array(copies(b.dataset.index)).fill(labels[b.dataset.index])),
    ...[...chosen].flatMap(([name, spots]) => spotLabels(name).filter((l) => spots.has(l.title))),
  ];
  const renderSpots = (item) => {
    const name = item.dataset.spotsOf;
    const spots = chosen.get(name);
    item.querySelectorAll('[data-spot]').forEach((b) => b.setAttribute('aria-pressed', spots.has(b.dataset.spot)));
    dialog.querySelector(`[data-choose="${CSS.escape(name)}"] .spot-count`).textContent = spots.size ? count(spots.size, 'spot') : 'Spots';
  };
  const printButton = dialog.querySelector('#print');
  const update = () => {
    const count = picked().length;
    printButton.textContent = `Print ${count} label${count === 1 ? '' : 's'}`;
    printButton.disabled = !count;
  };
  // Normal and stylized labels fit a pre-cut sticker sheet; mini ones are cut out by hand.
  const renderStyle = () => {
    const sheet = `<a href="${LABEL_SHEET_URL}" target="_blank" rel="noopener">OnlineLabels OL911</a>`;
    dialog.querySelector('.label-style-note').innerHTML = dialog.querySelector('[name="style"]:checked').value === 'mini'
      ? '0.6" codes to cut out. Print at 100% scale.'
      : `Fits ${sheet} sticker sheets, or plain paper. Print at 100% scale.`;
  };
  dialog.querySelector('.label-styles').onchange = (e) => {
    localStorage.setItem(LABEL_STYLE_KEY, e.target.value);
    renderStyle();
  };
  renderStyle();
  dialog.querySelector('.label-list').onchange = update;
  // Asking for more copies of a label picks it.
  dialog.querySelector('.label-list').oninput = (e) => {
    if (!e.target.dataset.copies) return;
    dialog.querySelector(`[data-index="${e.target.dataset.copies}"]`).checked = true;
    update();
  };
  dialog.querySelector('.label-list').onclick = (e) => {
    const choose = e.target.closest('[data-choose]');
    if (choose) {
      const picker = dialog.querySelector(`[data-spots-of="${CSS.escape(choose.dataset.choose)}"]`);
      picker.hidden = !picker.hidden;
      choose.setAttribute('aria-expanded', !picker.hidden);
      return;
    }
    const item = e.target.closest('[data-spots-of]');
    if (!item) return;
    const spots = chosen.get(item.dataset.spotsOf);
    const spot = e.target.closest('[data-spot]')?.dataset.spot;
    const pick = e.target.closest('[data-pick]')?.dataset.pick;
    if (spot && !spots.delete(spot)) spots.add(spot);
    if (pick === 'none') spots.clear();
    if (pick === 'all') item.querySelectorAll('[data-spot]').forEach((b) => spots.add(b.dataset.spot));
    renderSpots(item);
    update();
  };
  dialog.querySelectorAll('[data-select]').forEach((button) => {
    button.onclick = () => {
      const pick = button.dataset.select;
      boxes.forEach((b) => { b.checked = pick === 'all' || (pick === 'new' && !state.printed.has(labels[b.dataset.index].key)); });
      if (pick === 'none') {
        chosen.forEach((spots) => spots.clear());
        dialog.querySelectorAll('[data-spots-of]').forEach(renderSpots);
      }
      update();
    };
  });
  dialog.querySelector('form').onsubmit = (e) => {
    if (e.submitter.value === 'print') printAndMark(picked());
  };
  update();
  dialog.showModal();
}

function openProjectDialog() {
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2></h2>
      <fieldset class="types">
        <legend>Type</legend>
        ${Object.entries(TYPES).map(([key, { label, icon: typeIcon }]) =>
          `<label><input type="radio" name="type" value="${key}" ${key === 'project' ? 'checked' : ''} />${typeIcon}${label}</label>`).join('')}
      </fieldset>
      <p id="type-about" class="muted small"></p>
      <label>Name<input name="name" required /></label>
      <div class="row">
        <button value="save">Create</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const showType = () => {
    const type = TYPES[form.type.value];
    form.querySelector('h2').textContent = `New ${type.label.toLowerCase()}`;
    form.querySelector('#type-about').textContent = type.about;
    form.name.placeholder = { inventory: 'e.g. Pit spares', project: 'e.g. Robot 2026', packing: 'e.g. Qualifier pit box' }[form.type.value];
  };
  form.onchange = showType;
  showType();
  form.onsubmit = (e) => {
    if (e.submitter.value !== 'save') return;
    const type = form.type.value;
    // Projects and packing lists use parts from every inventory. They still name Main Inventory as their source,
    // which marks them as not being inventories and lets older versions of the app open them.
    const source = type === 'inventory' ? '' : fb.MAIN_PROJECT;
    // Switched to when it shows up in the projects list, which happens right away even offline.
    state.newProjectId = fb.newProjectId();
    fb.createProject(state.newProjectId, form.name.value.trim(), source, type === 'packing' ? 'packing' : '').catch(showError);
  };
  dialog.showModal();
}

// The two ways to add a location: a plain one, or grid storage with its rows and columns. On the Locations page they're two
// buttons that each drop a box down below them (watchLocationAdders); in the New location dialog both boxes show at once.
const LOCATION_ADDER_FIELDS = `
      <div class="password">
        <input id="new-location" maxlength="200" placeholder="Bin or shelf, e.g. Bin 3" aria-label="Location name" />
        <button type="button" id="add-location">Add</button>
      </div>`;
const GRID_ADDER_FIELDS = () => `
      <input id="new-grid-name" maxlength="200" placeholder="Name, e.g. Drawer cabinet" aria-label="Grid name" />
      <div class="password">
        <input id="new-grid-rows" type="number" min="1" max="${GRID_MAX.rows}" placeholder="Rows" aria-label="Rows" />
        <input id="new-grid-cols" type="number" min="1" max="${GRID_MAX.cols}" placeholder="Columns" aria-label="Columns" />
        <button type="button" id="add-grid">Add</button>
      </div>`;
const locationAdders = (open = false) => open ? `
  <div class="adders">
    <details class="adder collapsible" open>
      <summary>${ICON_PLUS}Add location</summary>${LOCATION_ADDER_FIELDS}
    </details>
    <details class="adder collapsible" open>
      <summary>${ICON_PLUS}Add grid</summary>${GRID_ADDER_FIELDS()}
    </details>
    <p class="adder-error small" role="alert" hidden></p>
  </div>` : `
  <div class="adder-page">
    <div class="row adder-buttons">
      <button type="button" class="secondary accent" data-adder="location" aria-expanded="false">${ICON_PLUS}Add location</button>
      <button type="button" class="secondary accent" data-adder="grid" aria-expanded="false">${ICON_PLUS}Add grid</button>
    </div>
    <div class="adder collapsible" data-adder-box="location" hidden>${LOCATION_ADDER_FIELDS}
    </div>
    <div class="adder collapsible" data-adder-box="grid" hidden>${GRID_ADDER_FIELDS()}
    </div>
    <p class="adder-error small" role="alert" hidden></p>
  </div>`;

// Wires the boxes from locationAdders inside root. onAdded gets the new location's name.
function watchLocationAdders(root, onAdded) {
  const input = root.querySelector('#new-location');
  const gridName = root.querySelector('#new-grid-name');
  const gridRows = root.querySelector('#new-grid-rows');
  const gridCols = root.querySelector('#new-grid-cols');
  const errorLine = root.querySelector('.adder-error');
  // Shown in the dialog, since the page's error banner sits behind it.
  const fail = (message) => Object.assign(errorLine, { textContent: message, hidden: false });
  const taken = (name) => state.locations.some((l) => sameName(l.name, name));
  const add = () => {
    const name = input.value.trim();
    if (!name) return;
    if (taken(name)) return fail(`${name} is already a location.`);
    input.value = '';
    errorLine.hidden = true;
    fb.addLocation(name).catch(showError);
    onAdded(name);
  };
  const addGrid = () => {
    const name = gridName.value.trim();
    if (!name) return gridName.focus();
    if (taken(name)) return fail(`${name} is already a location.`);
    const grid = gridOf(gridRows.value, gridCols.value);
    if (!grid) return fail(GRID_SIZE_HELP);
    gridName.value = gridRows.value = gridCols.value = '';
    errorLine.hidden = true;
    fb.addLocation(name, grid).catch(showError);
    onAdded(name);
  };
  for (const button of root.querySelectorAll('[data-adder]')) {
    button.onclick = () => {
      const box = root.querySelector(`[data-adder-box="${button.dataset.adder}"]`);
      const open = box.hidden || box.classList.contains('closing');
      showDropDown(box, open);
      button.setAttribute('aria-expanded', String(open));
    };
  }
  root.querySelector('#add-location').onclick = add;
  root.querySelector('#add-grid').onclick = addGrid;
  const onEnter = (action) => (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    action();
  };
  input.onkeydown = onEnter(add);
  gridName.onkeydown = onEnter(() => gridRows.focus());
  gridRows.onkeydown = onEnter(() => gridCols.focus());
  gridCols.onkeydown = onEnter(addGrid);
}

// Over the dialog that's open, the same boxes as in Locations. Resolves with the added location's name, or '' if cancelled.
function askNewLocation() {
  const dialog = document.getElementById('ask');
  dialog.innerHTML = `
    <form method="dialog" class="card locations">
      <h2>New location</h2>
      ${locationAdders(true)}
      <div class="row"><button value="cancel" formnovalidate class="secondary">Cancel</button></div>
    </form>`;
  dialog.returnValue = ''; // Escape keeps the last returnValue
  let added = '';
  watchLocationAdders(dialog, (name) => {
    added = name;
    dialog.close();
  });
  dialog.showModal();
  dialog.querySelector('#new-location').focus();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(added), { once: true }));
}

// A location can only be deleted once no part in any project is there.
function openLocationsPage() {
  const dialog = app.querySelector('#tabpage');
  dialog.innerHTML = `
    <form method="dialog" class="card locations">
      <h2>Locations</h2>
      ${locationAdders()}
      <ul id="location-list" class="members"></ul>
    </form>`;
  const list = dialog.querySelector('#location-list');
  const renderLocations = () => {
    list.innerHTML = state.locations.map((l) => {
      const count = state.parts.filter((p) => p.location === l.name).length;
      return `<li>
        <span class="loc-name"><strong>${esc(l.name)}</strong><span class="muted small">${count} part${count === 1 ? '' : 's'}${l.rows ? `, ${l.rows}&nbsp;×&nbsp;${l.cols} grid` : ''}</span></span>
        <span class="row">
          ${l.rows ? `<button type="button" class="icon" data-grid="${esc(l.id)}" aria-label="Edit grid of ${esc(l.name)}" title="Edit grid">${ICON_GRID}</button>` : ''}
          <button type="button" class="icon" data-rename="${esc(l.id)}" aria-label="Rename ${esc(l.name)}" title="Rename">${ICON_EDIT}</button>
          <button type="button" class="icon" data-label="${esc(l.name)}" aria-label="Print QR label for ${esc(l.name)}" title="Print QR label">${ICON_QR}</button>
          <button type="button" class="icon danger" data-id="${esc(l.id)}" ${count ? `aria-disabled="true" data-count="${count}"` : ''} aria-label="Delete ${esc(l.name)}" title="${count ? 'Move its parts out first' : 'Delete'}">${ICON_TRASH}</button>
        </span>
      </li>`;
    }).join('') || `<li class="empty">${emptyState(ICON_PIN, 'No locations yet. Add the bins, shelves and boxes your parts live in, above.')}</li>`;
  };
  watchLocationAdders(dialog, () => {});
  list.onclick = (e) => {
    const { id, count, label, grid, rename } = e.target.closest('button')?.dataset ?? {};
    if (id && count) return showMessage(`${state.locations.find((l) => l.id === id).name} still has parts`, `Move its ${count === '1' ? 'part' : `${count} parts`} to another location first.`);
    if (id) fb.deleteLocation(id).catch(showError);
    if (label) printCopies(locationLabel(label)).catch(showError);
    if (grid) openGridDialog(state.locations.find((l) => l.id === grid));
    if (rename) renameLocation(state.locations.find((l) => l.id === rename)).catch(showError);
  };
  renderLocations();
  // Its own hook, since the grid and part dialogs opened over this page use onLocationsChange.
  state.onLocationsPageChange = renderLocations;
  dialog.show();
}

// ---------- storage grids ----------
// A location can be a grid of spots, like a cabinet of small drawers: rows A, B, C… from the top and columns 1, 2, 3…
// from the left, so the top left spot is A1. A part in a grid location can name its spot.

const GRID_MAX = { rows: 26, cols: 50 }; // as in the rules
const spotName = (row, col) => `${String.fromCharCode(65 + row)}${col + 1}`;
const gridSize = (location) => (location.rows ? { rows: location.rows, cols: location.cols } : null);
const gridLocation = (name) => state.locations.find((l) => l.name === name && l.rows);
const GRID_SIZE_HELP = `Enter rows (1 to ${GRID_MAX.rows}) and columns (1 to ${GRID_MAX.cols}).`;
const sizeText = (grid) => `${grid.rows}x${grid.cols}`;

// { rows, cols } from the two number boxes, or null when it isn't a size the grid can have.
function gridOf(rowsText, colsText) {
  const [rows, cols] = [Number(rowsText), Number(colsText)];
  const fits = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
  return fits(rows, GRID_MAX.rows) && fits(cols, GRID_MAX.cols) ? { rows, cols } : null;
}

// Whether a spot like "C12" is on the location's grid.
function onGrid(location, spot) {
  const match = /^([A-Z])([1-9][0-9]?)$/.exec(spot ?? '');
  return Boolean(match && match[1].charCodeAt(0) - 65 < location.rows && Number(match[2]) <= location.cols);
}

// The part's spot, when its location is a grid with that spot.
const partSpot = (part) => (onGrid(gridLocation(part.location) ?? {}, part.spot) ? part.spot : '');
// "Hardware drawers C12", or just the location.
const placeText = (part) => [part.location, partSpot(part)].filter(Boolean).join(' ');
const findButton = (part) => (partSpot(part)
  ? `<button class="find" data-find="1" title="Find part" aria-label="Find part: ${esc(part.name)}, ${esc(placeText(part))}">${ICON_PIN}<span>${esc(part.spot)}</span></button>` : '');

// The grid's spots as buttons, each showing how many parts are in it, with `marked` and its row and column highlighted.
function gridHtml(location, marked) {
  const counts = new Map();
  for (const p of state.parts) if (p.location === location.name && partSpot(p)) counts.set(p.spot, (counts.get(p.spot) ?? 0) + 1);
  const [markedRow, markedCol] = marked ? [marked.charCodeAt(0) - 65, Number(marked.slice(1)) - 1] : [-1, -1];
  const heading = (text, on) => `<span${on ? ' class="on"' : ''}>${text}</span>`;
  const numbers = Array.from({ length: location.cols }, (_, col) => heading(col + 1, col === markedCol)).join('');
  const rows = Array.from({ length: location.rows }, (_, row) => `${heading(String.fromCharCode(65 + row), row === markedRow)}${
    Array.from({ length: location.cols }, (_, col) => {
      const spot = spotName(row, col);
      const n = counts.get(spot);
      return `<button type="button" class="spot${n ? ' full' : ''}" data-spot="${spot}" aria-pressed="${spot === marked}" aria-label="${spot}${n ? `, ${countParts(n)}` : ''}">${n ?? ''}</button>`;
    }).join('')}`).join('');
  return `<div class="grid" style="--cols: ${location.cols}"><span></span>${numbers}${rows}</div>`;
}

// Scrolls a grid sideways so its marked spot is in view, for grids wider than the screen.
function showMarked(box) {
  const spot = box.querySelector('[aria-pressed="true"]');
  if (spot) box.scrollLeft = spot.offsetLeft - (box.clientWidth - spot.offsetWidth) / 2;
}

const findPart = (part) => openGridDialog(gridLocation(part.location), part);

// A location's grid. Tapping a spot lists the parts in it. To find a part, or a scanned spot label's spot, that spot
// starts marked; from the Locations list, the grid's size can be changed or the grid removed, and Back returns to the list.
function openGridDialog(start, part = null, spot = part?.spot ?? '') {
  const dialog = app.querySelector('#dialog');
  let marked = spot;
  const finding = Boolean(marked);
  dialog.innerHTML = `
    <form method="dialog" class="card grid-dialog${finding ? ' finding' : ''}">
      <div>
        <h2>${esc(part?.name ?? start.name)}</h2>
        <p class="muted small" id="grid-about"></p>
      </div>
      <div class="grid-box"></div>
      <ul class="members spot-parts"></ul>
      ${finding ? '' : `<div class="grid-size">
        <label>Rows<input name="rows" type="number" min="1" max="${GRID_MAX.rows}" value="${start.rows}" /></label>
        <label>Columns<input name="cols" type="number" min="1" max="${GRID_MAX.cols}" value="${start.cols}" /></label>
        <button value="size" class="secondary">Save size</button>
        <button value="remove" class="secondary">Remove grid</button>
      </div>`}
      <div class="row">
        ${finding ? '<button value="close" class="secondary">Close</button>' : '<button type="button" id="back" class="secondary">Back</button>'}
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const box = dialog.querySelector('.grid-box');
  const render = () => {
    if (!form.isConnected) return; // another dialog took its place
    const location = state.locations.find((l) => l.id === start.id);
    if (!location) return dialog.close();
    const grid = gridSize(location);
    if (!grid) return dialog.close(); // its grid was removed: back to Locations
    dialog.querySelector('#grid-about').textContent = finding ? `${part ? `${location.name}, spot` : 'Spot'} ${spot}` : `${grid.rows} rows, ${grid.cols} columns`;
    box.innerHTML = gridHtml(location, marked);
    const here = marked ? state.parts.filter((p) => p.location === location.name && p.spot === marked) : [];
    dialog.querySelector('.spot-parts').innerHTML = !marked ? '' : here.map((p) => `<li>
        <button type="button" class="link" data-part="${esc(p.id)}">${esc(p.name)}</button>
        <span class="muted small">qty ${esc(p.quantity)}${inventoryNote(p) ? `, ${esc(inventoryNote(p))}` : ''}</span>
      </li>`).join('') || `<li class="muted">${marked} is empty.</li>`;
  };
  box.onclick = (e) => {
    const spot = e.target.closest('[data-spot]')?.dataset.spot;
    if (!spot) return;
    marked = marked === spot ? '' : spot;
    const scroll = box.scrollLeft;
    render();
    box.scrollLeft = scroll;
  };
  dialog.querySelector('.spot-parts').onclick = (e) => {
    const id = e.target.closest('[data-part]')?.dataset.part;
    if (id) openPartDialog(state.parts.find((p) => p.id === id));
  };
  dialog.querySelector('#back')?.addEventListener('click', () => dialog.close());
  form.onsubmit = (e) => {
    const action = e.submitter.value;
    if (action !== 'size' && action !== 'remove') return;
    e.preventDefault();
    const grid = action === 'size' ? gridOf(form.rows.value, form.cols.value) : null;
    if (action === 'size' && !grid) return showError(new Error(GRID_SIZE_HELP));
    const location = state.locations.find((l) => l.id === start.id);
    // Parts keep their spot, so a grid can only lose spots that have no parts.
    const lost = [...new Set(state.parts.filter((p) => partSpot(p) && p.location === location.name && !onGrid(grid ?? { rows: 0, cols: 0 }, p.spot)).map((p) => p.spot))];
    if (lost.length) {
      const what = grid ? `make ${location.name} ${sizeText(grid)}` : `remove the grid of ${location.name}`;
      return showMessage(`${listNames(lost.sort(naturalCompare))} still ${lost.length === 1 ? 'has' : 'have'} parts`, `Move ${lost.length === 1 ? 'its parts' : 'their parts'} to other spots before you ${esc(what)}.`);
    }
    fb.setGrid(location.id, grid).catch(showError);
  };
  render();
  state.onLocationsChange = render;
  dialog.addEventListener('close', () => { state.onLocationsChange = null; }, { once: true });
  if (!dialog.open) dialog.showModal();
  showMarked(box);
}

// Renames a location and moves every part there (in any inventory) to the new name.
// QR labels hold the location's name, so labels for the old name need printing again.
async function renameLocation(location) {
  const name = (await ask(`Rename ${location.name}. Its printed QR labels will need printing again.`, location.name)).slice(0, 200);
  if (!name || name === location.name) return;
  if (state.locations.some((l) => l.id !== location.id && sameName(l.name, name))) throw new Error(`${name} is already a location.`);
  fb.renameLocation(location.id, name).catch(showError);
  const edits = state.parts.filter((p) => p.location === location.name).map((p) => [p.id, partData(p), { ...partData(p), location: name }]);
  if (edits.length) editParts(edits, 'edited', countParts(edits.length), `Location ${location.name} → ${name}`);
}

// Parts the team needs, has ordered, or got, one tab each. "Ordered" moves an order to the next tab, "Arrived" adds it to the
// inventory and keeps it under Arrived until the team clears it. Tapping an order loads it into the form below to change it.
function openOrdersPage() {
  const dialog = app.querySelector('#tabpage');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Orders</h2>
      <div class="order-tabs" role="group" aria-label="Show orders">
        ${ORDER_TABS.map(([key, label]) => `<button type="button" class="secondary" data-tab="${key}">${label} <span class="tab-count"></span></button>`).join('')}
      </div>
      <ul id="order-list" class="members"></ul>
      <button type="button" id="clear-arrived" class="link" hidden>Clear arrived</button>
      <details id="order-form" class="collapsible">
        <summary id="order-form-title">${ICON_PLUS}Add item</summary>
        ${CATALOG_SEARCH}
        <input name="name" maxlength="200" list="order-parts" placeholder="Item, or pick one you have" />
        <datalist id="order-parts">${sorted(state.parts.map((p) => p.name)).map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
        <div class="row order-fields">
          <input name="quantity" type="number" min="1" step="1" value="1" aria-label="Quantity" />
          <input name="partNumber" maxlength="200" placeholder="Part #" />
          <input name="supplier" maxlength="200" placeholder="Supplier" />
        </div>
        <input name="link" maxlength="1000" inputmode="url" placeholder="Link (optional)" />
        <input name="notes" maxlength="1000" placeholder="Notes (optional)" />
      </details>
      <div class="row">
        <button value="add" id="save-order" hidden>Add</button>
        <button type="button" id="cancel-edit" class="secondary" hidden>Cancel</button>
        <button type="button" id="print-orders" class="secondary">Print</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  autofillFromCatalog(form);
  const catalogField = dialog.querySelector('.catalog-search');
  searchCatalogInto(form, catalogField, () => {});
  const list = dialog.querySelector('#order-list');
  const orderForm = dialog.querySelector('#order-form');
  const saveButton = dialog.querySelector('#save-order');
  // New items go under To order, so the form shows there, or on any tab while changing an order.
  // Add only shows while the form is open.
  const showForm = () => {
    orderForm.hidden = tab !== 'need' && !editing;
    saveButton.hidden = orderForm.hidden || !orderForm.open;
  };
  orderForm.ontoggle = showForm;
  const printButton = dialog.querySelector('#print-orders');
  const clearButton = dialog.querySelector('#clear-arrived');
  // The tab shown: one of ORDER_TABS.
  let tab = 'need';
  const shown = () => sortedOrders().filter((o) => orderStatus(o) === tab);
  printButton.onclick = () => printOrders(tab, shown());
  clearButton.onclick = () => clearArrived(shown());
  dialog.querySelector('.order-tabs').onclick = (e) => {
    const button = e.target.closest('[data-tab]');
    if (button && button.dataset.tab !== tab) switchListTab(form, button, () => { tab = button.dataset.tab; renderOrders(); });
  };
  // The order being changed, or null while the form adds new orders. Its item stays the same.
  let editing = null;
  const setEditing = (order) => {
    editing = order;
    form.reset();
    if (order) for (const key of ['name', 'quantity', 'partNumber', 'supplier', 'link', 'notes']) form[key].value = order[key] ?? '';
    form.name.readOnly = Boolean(order);
    catalogField.hidden = Boolean(order); // a changed order keeps its item
    dialog.querySelector('#order-form-title').innerHTML = order ? `Change ${esc(order.name)}` : `${ICON_PLUS}Add item`;
    saveButton.textContent = order ? 'Save' : 'Add';
    if (order) orderForm.open = true;
    showForm();
    dialog.querySelector('#cancel-edit').hidden = !order;
    printButton.hidden = Boolean(order);
  };
  dialog.querySelector('#cancel-edit').onclick = () => setEditing(null);
  const renderOrders = () => {
    if (editing && !state.orders.some((o) => o.id === editing.id)) setEditing(null);
    for (const button of dialog.querySelectorAll('[data-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
      button.querySelector('.tab-count').textContent = state.orders.filter((o) => orderStatus(o) === button.dataset.tab).length;
    }
    showForm();
    const orders = shown();
    printButton.disabled = !orders.length;
    clearButton.hidden = tab !== 'arrived' || !orders.length;
    const next = {
      need: (o) => `<button type="button" class="icon accent" data-ordered="${esc(o.id)}" aria-label="Ordered ${esc(o.name)}" title="Ordered">${ICON_TRUCK}</button>`,
      ordered: (o) => `<button type="button" class="icon accent" data-arrived="${esc(o.id)}" aria-label="Arrived ${esc(o.name)}" title="Arrived">${ICON_BOX}</button>`,
      arrived: () => '',
    }[tab];
    list.innerHTML = orders.map((o) => {
      const part = state.parts.find((p) => p.id === o.partId);
      const details = [o.partNumber, o.supplier, part ? `have ${part.quantity}` : 'new part'].filter(Boolean).map((d) => `<span>${esc(d)}</span>`);
      if (o.link) details.push(`<a href="${esc(o.link)}" target="_blank" rel="noopener">Link ↗</a>`);
      return `<li data-id="${esc(o.id)}">
        <span class="order-text" data-edit="${esc(o.id)}"><strong>${esc(o.name)}</strong> ×${o.quantity} <span class="muted small order-details">${details.join(' · ')}</span>${o.notes ? `<span class="small order-notes">${esc(o.notes)}</span>` : ''}</span>
        <span class="row">
          ${next(o)}
          <button type="button" class="icon danger" data-remove="${esc(o.id)}" aria-label="Remove ${esc(o.name)}" title="Remove">${ICON_TRASH}</button>
        </span>
      </li>`;
    }).join('') || `<li class="empty">${{
      need: emptyState(ICON_CART, 'Nothing to order. Add the parts the team needs.', { label: `${ICON_PLUS}Add item`, click: '#order-form > summary' }),
      ordered: emptyState(ICON_TRUCK, `Nothing on order. Once you buy something under To order, tap ${ICON_TRUCK} to move it here.`),
      arrived: emptyState(ICON_BOX, `Nothing has arrived yet. When an order comes, tap ${ICON_BOX} under Ordered to add it to the inventory.`),
    }[tab]}</li>`;
  };
  // Adding keeps the dialog open; Enter in a field adds too.
  form.onsubmit = (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    const quantity = Number(form.quantity.value);
    if (!name) return showError(new Error('Enter the item to order.'));
    if (!Number.isInteger(quantity) || quantity < 1) return showError(new Error('Order at least 1.'));
    const link = webLink(form.link.value);
    if (link === null) return showError(new Error('That link is not a web address.'));
    const notes = form.notes.value.trim();
    if (editing) {
      const { id, ...before } = editing;
      const order = {
        name: editing.name, partId: editing.partId, quantity, partNumber: form.partNumber.value.trim(), supplier: form.supplier.value.trim(),
        ...(link && { link }),
        ...(notes && { notes }),
        ...(editing.status && { status: editing.status }),
      };
      fb.saveOrder(id, order).catch(showError);
      offerUndo(`Changed ${editing.name}`, () => fb.saveOrder(id, before).catch(showError));
      return setEditing(null);
    }
    const part = state.parts.find((p) => sameName(p.name, name));
    const order = {
      name: part?.name ?? name,
      partNumber: form.partNumber.value.trim() || (part?.partNumber ?? ''),
      supplier: form.supplier.value.trim() || (part?.supplier ?? ''),
      quantity,
      partId: part?.id ?? fb.newPartId(),
      // Left out when empty, so orders without them still pass older firestore.rules.
      ...((link || part?.link) && { link: link || part.link }),
      ...(notes && { notes }),
    };
    // Something new is added to the inventory with none in stock, so it shows as to order and projects can use it.
    // The part is written first, because the rules only accept an order for a part that exists.
    if (!part) writeParts([[order.partId, orderedPart(order, 0)]], 'added', order.name, `Ordered ${quantity}`);
    fb.addOrder(order).catch(showError);
    form.reset();
    form.name.focus();
    // New orders are still to be ordered.
    tab = 'need';
    renderOrders();
  };
  list.onclick = (e) => {
    const { ordered, arrived, remove } = e.target.closest('button')?.dataset ?? {};
    if (ordered) return markOrdered(state.orders.find((o) => o.id === ordered));
    if (arrived) return receiveOrder(state.orders.find((o) => o.id === arrived)).catch(showError);
    if (remove) return trashOrder(state.orders.find((o) => o.id === remove));
    const edit = e.target.closest('[data-edit]')?.dataset.edit;
    if (!edit || e.target.closest('a')) return;
    setEditing(state.orders.find((o) => o.id === edit));
    form.quantity.focus();
  };
  renderOrders();
  state.onOrdersChange = () => glideListItems(form, list, renderOrders);
  dialog.show();
}

const sortedOrders = () => [...state.orders].sort((a, b) => a.name.localeCompare(b.name));

// Prints one tab of the order list as a table.
function printOrders(tab, orders) {
  const headers = ['Item', 'Part #', 'Qty', 'Supplier', 'Notes'];
  const rows = orders.map((o) => [o.name, o.partNumber, String(o.quantity), o.supplier, o.notes ?? '']);
  const title = ORDER_TABS.find(([key]) => key === tab)[1];
  printTable(`Order list: ${title}`, headers, [['', rows]]);
}

function markOrdered(order) {
  const { id, ...before } = order;
  fb.saveOrder(id, { ...before, status: 'ordered' }).catch(showError);
  offerUndo(`${order.name} is ordered`, () => fb.saveOrder(id, before).catch(showError));
}

// Arrived orders are already in the inventory, so clearing them deletes them without the trash.
function clearArrived(orders) {
  fb.deleteOrders(orders.map((o) => o.id)).catch(showError);
  offerUndo(`Cleared ${count(orders.length, 'arrived order')}`, () => Promise.all(orders.map(({ id, ...order }) => fb.saveOrder(id, order))).catch(showError));
}

// A typed link as an https:// address ('' when empty, null when it isn't a web address).
// The Windows app only opens https links, so http:// and missing schemes become https://.
function webLink(text) {
  const rest = text.trim().replace(/^https?:\/\//i, '');
  if (!rest) return '';
  try {
    const url = new URL(`https://${rest}`);
    return url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

// A Main Inventory part for an order of something the team doesn't have.
const orderedPart = (order, quantity) => ({
  projectId: fb.MAIN_PROJECT, name: order.name, partNumber: order.partNumber, quantity, location: '',
  supplier: order.supplier, category: '', tags: [], unit: '', condition: 'new', notes: '',
  ...(order.link && { link: order.link }),
});

// Adds an arrived order to the part it's for, or makes it a new part in Main Inventory
// (orders from before new items were added to the inventory right away, or whose part was deleted).
// Some of an order can arrive first: what's left stays on the order list. Orders without a part arrive all at once.
async function receiveOrder(order) {
  const part = state.parts.find((p) => p.id === order.partId);
  const count = part && order.quantity > 1 ? Number(await ask(`How many ${order.name} arrived?`, order.quantity)) : order.quantity;
  if (!count) return;
  if (!Number.isInteger(count) || count < 1 || count > order.quantity) throw new Error(`Enter a whole number from 1 to ${order.quantity}.`);
  const newPart = part ? null : orderedPart(order, order.quantity);
  logged(fb.receiveOrder(order, newPart, state.user, count), 'arrived', order.name, `+${count} from the order list`);
}

// ---------- make list ----------

// The make list: parts the team makes itself, Not started, In progress and Complete, like the order list.
// Every item is for a part; how it's made, its material and its file are the part's.
function openBuildsPage() {
  const dialog = app.querySelector('#tabpage');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Make list</h2>
      <div class="order-tabs" role="group" aria-label="Show make list">
        ${BUILD_TABS.map(([key, label]) => `<button type="button" class="secondary" data-tab="${key}">${label} <span class="tab-count"></span></button>`).join('')}
      </div>
      <ul id="build-list" class="members"></ul>
      <button type="button" id="clear-made" class="link" hidden>Clear complete</button>
      <details id="build-form" class="collapsible">
        <summary id="build-form-title">${ICON_PLUS}Add part to make</summary>
        <input name="name" maxlength="200" list="build-parts" placeholder="Part, or pick one the team makes" />
        <datalist id="build-parts">${sorted(state.parts.filter((p) => p.made).map((p) => p.name)).map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
        <div class="row order-fields">
          <input name="quantity" type="number" min="1" step="1" value="1" aria-label="Quantity" />
          <select name="made" class="new-part" aria-label="Made by">${Object.entries(MADE).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
          <input name="material" class="new-part" maxlength="200" placeholder="Material (optional)" />
        </div>
        <input name="link" class="new-part" maxlength="1000" inputmode="url" placeholder="File link: CAD, STL or slicer file (optional)" />
        <input name="notes" maxlength="1000" placeholder="Notes (optional)" />
      </details>
      <div class="row">
        <button value="add" id="save-build" hidden>Add</button>
        <button type="button" id="cancel-edit" class="secondary" hidden>Cancel</button>
        <button type="button" id="print-builds" class="secondary">Print</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  const list = dialog.querySelector('#build-list');
  const buildForm = dialog.querySelector('#build-form');
  const saveButton = dialog.querySelector('#save-build');
  const printButton = dialog.querySelector('#print-builds');
  const clearButton = dialog.querySelector('#clear-made');
  // The tab shown: one of BUILD_TABS.
  let tab = 'need';
  // The item being changed, or null while the form adds new items. Its part stays the same.
  let editing = null;
  const shown = () => state.builds.filter((b) => buildStatus(b) === tab).sort((a, b) => a.name.localeCompare(b.name));
  const partNamed = (name) => state.parts.find((p) => sameName(p.name, name));
  // New items go under Not started, so the form shows there, or on any tab while changing an item. Add only shows while it's open.
  // How a part is made and its file are asked only for a part the team doesn't have yet.
  const showForm = () => {
    buildForm.hidden = tab !== 'need' && !editing;
    saveButton.hidden = buildForm.hidden || !buildForm.open;
    const newPart = !editing && !partNamed(form.name.value.trim());
    for (const field of dialog.querySelectorAll('.new-part')) field.hidden = !newPart;
  };
  buildForm.ontoggle = showForm;
  form.name.oninput = showForm;
  printButton.onclick = () => printBuilds(tab, shown());
  clearButton.onclick = () => clearMade(shown());
  dialog.querySelector('.order-tabs').onclick = (e) => {
    const button = e.target.closest('[data-tab]');
    if (button && button.dataset.tab !== tab) switchListTab(form, button, () => { tab = button.dataset.tab; renderBuilds(); });
  };
  const setEditing = (build) => {
    editing = build;
    form.reset();
    if (build) for (const key of ['name', 'quantity', 'notes']) form[key].value = build[key] ?? '';
    form.name.readOnly = Boolean(build);
    dialog.querySelector('#build-form-title').innerHTML = build ? `Change ${esc(build.name)}` : `${ICON_PLUS}Add part to make`;
    saveButton.textContent = build ? 'Save' : 'Add';
    if (build) buildForm.open = true;
    showForm();
    dialog.querySelector('#cancel-edit').hidden = !build;
    printButton.hidden = Boolean(build);
  };
  dialog.querySelector('#cancel-edit').onclick = () => setEditing(null);
  const renderBuilds = () => {
    if (editing && !state.builds.some((b) => b.id === editing.id)) setEditing(null);
    for (const button of dialog.querySelectorAll('[data-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
      button.querySelector('.tab-count').textContent = state.builds.filter((b) => buildStatus(b) === button.dataset.tab).length;
    }
    showForm();
    const builds = shown();
    printButton.disabled = !builds.length;
    clearButton.hidden = tab !== 'made' || !builds.length;
    const next = {
      need: (b) => `<button type="button" class="icon accent" data-start="${esc(b.id)}" aria-label="Start ${esc(b.name)}" title="Start">${ICON_PLAY}</button>`,
      making: (b) => `<button type="button" class="icon accent" data-made="${esc(b.id)}" aria-label="Made ${esc(b.name)}" title="Made">${ICON_CHECK}</button>`,
      made: () => '',
    }[tab];
    list.innerHTML = builds.map((b) => {
      const part = state.parts.find((p) => p.id === b.partId);
      const details = (part ? [MADE[part.made] ?? 'Vendor', part.material, `have ${part.quantity}`] : ['part deleted']).filter(Boolean).map((d) => `<span>${esc(d)}</span>`);
      if (part?.link) details.push(`<a href="${esc(part.link)}" target="_blank" rel="noopener">File ↗</a>`);
      return `<li data-id="${esc(b.id)}">
        <span class="order-text" data-edit="${esc(b.id)}"><strong>${esc(b.name)}</strong> ×${b.quantity} <span class="muted small order-details">${details.join(' · ')}</span>${b.notes ? `<span class="small order-notes">${esc(b.notes)}</span>` : ''}</span>
        <span class="row">
          ${next(b)}
          <button type="button" class="icon danger" data-remove="${esc(b.id)}" aria-label="Remove ${esc(b.name)}" title="Remove">${ICON_TRASH}</button>
        </span>
      </li>`;
    }).join('') || `<li class="empty">${{
      need: emptyState(ICON_HAMMER, 'Nothing to make. Add the parts the team prints, cuts or machines.', { label: `${ICON_PLUS}Add part to make`, click: '#build-form > summary' }),
      making: emptyState(ICON_PLAY, `Nothing in progress. When you start making something under Not started, tap ${ICON_PLAY} to move it here.`),
      made: emptyState(ICON_CHECK, `Nothing complete yet. When a part is done, tap ${ICON_CHECK} under In progress to add it to the inventory.`),
    }[tab]}</li>`;
  };
  // Adding keeps the dialog open; Enter in a field adds too.
  form.onsubmit = (e) => {
    e.preventDefault();
    const name = form.name.value.trim();
    const quantity = Number(form.quantity.value);
    if (!name) return showError(new Error('Enter the part to make.'));
    if (!Number.isInteger(quantity) || quantity < 1) return showError(new Error('Make at least 1.'));
    const notes = form.notes.value.trim();
    if (editing) {
      const { id, ...before } = editing;
      const build = { name: editing.name, partId: editing.partId, quantity, ...(notes && { notes }), ...(editing.status && { status: editing.status }) };
      fb.saveBuild(id, build).catch(showError);
      offerUndo(`Changed ${editing.name}`, () => fb.saveBuild(id, before).catch(showError));
      return setEditing(null);
    }
    let part = partNamed(name);
    if (!part) {
      const link = webLink(form.link.value);
      if (link === null) return showError(new Error('That file link is not a web address.'));
      part = { id: fb.newPartId(), ...madePart(name, form.made.value, form.material.value.trim(), link) };
      // The part is written first, because the rules only accept an item for a part that exists.
      const { id, ...data } = part;
      writeParts([[id, data]], 'added', name, `To make ${quantity}`);
    }
    addBuild(part, quantity, notes);
    form.reset();
    form.name.focus();
    tab = 'need';
    renderBuilds();
  };
  list.onclick = (e) => {
    const { start, made, remove } = e.target.closest('button')?.dataset ?? {};
    const build = state.builds.find((b) => b.id === (start || made || remove));
    if (start) return startBuild(build).catch(showError);
    if (made) return makeBuild(build).catch(showError);
    if (remove) return removeBuild(build);
    const edit = e.target.closest('[data-edit]')?.dataset.edit;
    if (!edit || e.target.closest('a')) return;
    setEditing(state.builds.find((b) => b.id === edit));
    form.quantity.focus();
  };
  renderBuilds();
  state.onBuildsChange = () => glideListItems(form, list, renderBuilds);
  dialog.show();
}

// A Main Inventory part the team makes, new on the make list with none made yet.
const madePart = (name, made, material, link) => ({
  projectId: fb.MAIN_PROJECT, name, partNumber: '', quantity: 0, location: '', supplier: '', category: '', tags: [], unit: '',
  condition: 'new', notes: '', made, ...(material && { material }), ...(link && { link }),
});

// Puts a part on the make list, still to make. Returns the new item's id.
function addBuild(part, quantity, notes = '') {
  const id = fb.newBuildId();
  fb.saveBuild(id, { name: part.name, partId: part.id, quantity, ...(notes && { notes }) }).catch(showError);
  return id;
}

// Make more, in the part dialog: puts the part on the make list.
async function makeMore(part) {
  const answer = await ask(`How many ${part.name} to make?`, 1);
  if (!answer) return;
  const quantity = Number(answer);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000000) throw new Error('Enter a whole number, 1 or more.');
  const id = addBuild(part, quantity);
  offerUndo(`${quantity} ${part.name} on the make list`, () => fb.deleteBuilds([id]).catch(showError));
}

// How many of an item to move on: all of it, or fewer when typed. 0 when cancelled.
async function howMany(build, question) {
  if (build.quantity === 1) return 1;
  const count = Number(await ask(question, build.quantity));
  if (count && (!Number.isInteger(count) || count < 1 || count > build.quantity)) throw new Error(`Enter a whole number from 1 to ${build.quantity}.`);
  return count;
}

// Some can be started first: the rest stays not started.
async function startBuild(build) {
  const count = await howMany(build, `How many ${build.name} are you starting?`);
  if (!count) return;
  const newId = fb.newBuildId();
  fb.startBuild(build, count, newId).catch(showError);
  const { id, ...before } = build;
  offerUndo(`Started ${count} ${build.name}`, () => Promise.all([
    fb.saveBuild(id, before),
    ...(count < build.quantity ? [fb.deleteBuilds([newId])] : []),
  ]).catch(showError));
}

// Adds what came out to the part's stock. Some can be made first: the rest stays in progress.
async function makeBuild(build) {
  const part = state.parts.find((p) => p.id === build.partId);
  if (!part) throw new Error(`${build.name} was deleted. Bring it back from the Trash first.`);
  const count = await howMany(build, `How many ${build.name} were made?`);
  if (!count) return;
  logged(fb.makeBuild(build, state.user, count), 'made', build.name, `+${count} from the make list`);
}

function removeBuild(build) {
  const { id, ...data } = build;
  fb.deleteBuilds([id]).catch(showError);
  offerUndo(`Removed ${build.name}`, () => fb.saveBuild(id, data).catch(showError));
}

// Made items are already in the inventory, so clearing them just deletes them.
function clearMade(builds) {
  fb.deleteBuilds(builds.map((b) => b.id)).catch(showError);
  offerUndo(`Cleared ${count(builds.length, 'complete item')}`, () => Promise.all(builds.map(({ id, ...build }) => fb.saveBuild(id, build))).catch(showError));
}

// Prints one tab of the make list as a table.
function printBuilds(tab, builds) {
  const headers = ['Part', 'Part #', 'Qty', 'Made by', 'Material', 'Notes'];
  const rows = builds.map((b) => {
    const part = state.parts.find((p) => p.id === b.partId);
    return [b.name, part?.partNumber ?? '', String(b.quantity), MADE[part?.made] ?? '', part?.material ?? '', b.notes ?? ''];
  });
  const title = BUILD_TABS.find(([key]) => key === tab)[1];
  printTable(`Make list: ${title}`, headers, [['', rows]]);
}

async function deleteProject(current) {
  if (!current.source && inventoryParts(current.id).length) throw new Error(`Delete the parts in ${current.name} first.`);
  const note = current.source ? ' Its parts stay in their inventories.' : '';
  const type = TYPES[typeOf(current)].label.toLowerCase();
  if (!await askConfirm(`Delete the ${type} "${current.name}"?${note} You can bring it back from Trash for ${TRASH_DAYS} days.`, 'Delete', { danger: true })) return;
  if (current === currentProject()) switchProject(fb.MAIN_PROJECT);
  const { id, ...data } = current;
  const uses = state.uses.filter((u) => u.projectId === id).map(useData);
  fb.moveToTrash({ kind: 'project', docId: id, name: current.name, data, uses }, state.user).catch(showError);
}

// Renames an inventory, project or packing list from the picker's ⋯ button, or deletes it. Main Inventory can be renamed but not deleted.
function openListDialog(current) {
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>${TYPES[typeOf(current)].label}</h2>
      <label>Name<input name="name" required maxlength="200" value="${esc(current.name)}" /></label>
      <div class="row">
        <button value="save">Save</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
        ${current.id === fb.MAIN_PROJECT ? '' : '<button value="delete" formnovalidate class="danger">Delete</button>'}
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  form.onsubmit = (e) => {
    const name = form.name.value.trim();
    if (e.submitter.value === 'save' && name !== current.name) fb.renameProject(current.id, name).catch(showError);
    if (e.submitter.value === 'delete') deleteProject(current).catch(showError);
  };
  dialog.showModal();
}

// Lists the parts in every inventory; tapping one adds one more to the current project, − takes one back.
function openPicker() {
  const dialog = app.querySelector('#dialog');
  const current = currentProject();
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Add parts</h2>
      <input id="picker-search" type="search" placeholder="Search parts…" />
      <ul id="picker" class="picker"></ul>
      <div class="row"><button value="close">Done</button></div>
    </form>`;
  const search = dialog.querySelector('#picker-search');
  const list = dialog.querySelector('#picker');
  state.picker = () => {
    const query = search.value.toLowerCase();
    list.innerHTML = state.parts
      .filter((p) => !query || matches(p, query))
      .sort((a, b) => a.name.localeCompare(b.name) || inventoryNote(a).localeCompare(inventoryNote(b)))
      .map((p) => {
        const using = useOf(current.id, p.id)?.quantity ?? 0;
        const free = p.quantity - inUse(p.id);
        return `<li class="pick"><button type="button" class="secondary" data-id="${esc(p.id)}">
          <span><strong>${highlight(p.name, query)}</strong>${partChips(orderBadge(p.id), [])} <span class="muted small">${esc([p.partNumber, p.location, inventoryNote(p)].filter(Boolean).join(' · '))}</span></span>
          <span class="small count ${free < 0 ? 'over' : ''}">${free} free${using ? `<br>using ${using}` : ''}</span>
        </button>${using ? `<button type="button" class="step" data-remove="${esc(p.id)}" aria-label="Remove one: ${esc(p.name)}">−</button>` : ''}</li>`;
      }).join('') || '<li class="muted">No parts match.</li>';
  };
  search.oninput = state.picker;
  search.onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
  list.onclick = (e) => {
    const { id, remove } = e.target.closest('button')?.dataset ?? {};
    if (id) setUse(current.id, id, (useOf(current.id, id)?.quantity ?? 0) + 1);
    if (remove) setUse(current.id, remove, useOf(current.id, remove).quantity - 1);
  };
  dialog.addEventListener('close', () => { state.picker = null; }, { once: true });
  state.picker();
  dialog.showModal();
}

// Adds an inventory part to a project or packing list, straight from the inventory.
function openAddToDialog(part) {
  const dialog = app.querySelector('#dialog');
  const targets = state.projects.filter((p) => p.source);
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Add ${esc(part.name)} to</h2>
      <label>How many<input name="quantity" type="number" min="1" step="1" required value="1" /></label>
      <ul class="picker">${['project', 'packing'].map((key) => targets.filter((p) => typeOf(p) === key).map((p) => {
        const using = useOf(p.id, part.id)?.quantity ?? 0;
        return `<li><button type="button" class="secondary" data-target="${esc(p.id)}">
          <span class="target">${TYPES[key].icon}<strong>${esc(p.name)}</strong></span>
          ${using ? `<span class="small muted">using ${using}</span>` : ''}
        </button></li>`;
      }).join('')).join('') || '<li class="muted">No projects or packing lists yet. Make one with “New inventory, project or list” in the list picker.</li>'}</ul>
      <div class="row"><button value="cancel" formnovalidate class="secondary">Cancel</button></div>
    </form>`;
  const form = dialog.querySelector('form');
  form.querySelector('.picker').onclick = (e) => {
    const id = e.target.closest('[data-target]')?.dataset.target;
    if (!id || !form.reportValidity()) return;
    setUse(id, part.id, (useOf(id, part.id)?.quantity ?? 0) + Number(form.quantity.value));
    dialog.close();
  };
  dialog.showModal();
}

function openUseDialog(use) {
  const dialog = app.querySelector('#dialog');
  const part = state.parts.find((p) => p.id === use.partId);
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>${esc(part.name)}</h2>
      <label>${isPacking(use.projectId) ? 'How many to pack' : 'How many this project uses'}<input name="quantity" type="number" min="0" step="1" required value="${use.quantity}" /></label>
      <div class="row">
        <button value="save">Save</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
        <button value="remove" formnovalidate class="danger">Remove</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  form.onsubmit = (e) => {
    const action = e.submitter.value;
    if (action === 'save') setUse(use.projectId, use.partId, Number(form.quantity.value));
    if (action === 'remove') setUse(use.projectId, use.partId, 0);
  };
  dialog.showModal();
}

// Add mode: "Save and add another" reopens the form for a new part, keeping the details in `carry`.
const CARRIED_FIELDS = ['location', 'supplier', 'category', 'unit', 'condition', 'tags', 'made', 'material'];
// Value of the "+ New…" option in the category and tag pickers.
const NEW_OPTION = '+new';

// `note` explains where the filled-in details came from.
function openPartDialog(part, carry = null, note = '') {
  const dialog = app.querySelector('#dialog');
  const values = part ?? carry;
  const input = (key, label, attrs = '') =>
    `<label>${label}<input name="${key}" value="${esc(values?.[key] ?? '')}" ${attrs} /></label>`;
  const categories = sorted([...categoryPaths(state.parts), values?.category]);
  let tags = [...(values?.tags ?? [])];
  const suggestions = (key) =>
    `<datalist id="${key}-list">${unique(state.parts, key).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;

  dialog.innerHTML = `
    <form method="dialog" class="card part-form">
      <div class="part-head">
        <h2>${part ? 'Edit part' : 'Add part'}</h2>
        <img class="part-photo" alt="" referrerpolicy="no-referrer" hidden />
      </div>
      ${note ? `<p class="muted small">${esc(note)}</p>` : ''}
      ${part ? '' : CATALOG_SEARCH}
      ${input('name', 'Item', 'required')}
      ${input('partNumber', 'Part number')}
      <label class="bought-only">Barcode
        <div class="password">
          <input name="barcode" value="${esc(values?.barcode ?? '')}" maxlength="200" placeholder="Scan a package to fill in" />
          <button type="button" id="scan-barcode" class="secondary" aria-label="Scan barcode">${ICON_SCAN}<span>Scan</span></button>
        </div>
      </label>
      ${input('quantity', 'Quantity', 'type="number" min="0" step="1" required')}
      ${input('minQuantity', 'Low stock at', 'type="number" min="0" max="1000000" step="1" placeholder="Optional"')}
      <label>Location
        <select name="location">
          <option value="">No location</option>
          ${locationNames(values).map((name) => `<option ${name === values?.location ? 'selected' : ''}>${esc(name)}</option>`).join('')}
          <option value="${NEW_OPTION}">+ New location…</option>
        </select>
      </label>
      <div class="field spot-field" hidden>
        <span>Spot <span class="muted small"></span></span>
        <div class="grid-box"></div>
      </div>
      <label>Made by
        <select name="made">
          ${Object.entries({ '': 'Vendor', ...MADE }).map(([value, label]) =>
            `<option value="${value}" ${value === (values?.made ?? '') ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
      ${input('material', 'Material', 'maxlength="200" placeholder="e.g. PETG, 6061 aluminum (optional)"')}
      ${input('supplier', 'Supplier', 'list="supplier-list"')}
      <label><span id="link-label">Link</span><input name="link" value="${esc(values?.link ?? '')}" maxlength="1000" inputmode="url" /></label>
      <label>Category
        <select name="category">
          <option value="">No category</option>
          ${categories.map((c) => `<option value="${esc(c)}" ${c === values?.category ? 'selected' : ''}>${esc(categoryLabel(c))}</option>`).join('')}
          <option value="${NEW_OPTION}">+ New category…</option>
        </select>
      </label>
      <div class="field">Tags
        <div id="part-tags" class="tags"></div>
        <select id="add-tag" aria-label="Add a tag"></select>
      </div>
      <details class="more-details" ${[...DETAIL_FIELDS, ...UNIT_CONDITIONS].some(([key]) => values?.[key]) ? 'open' : ''}>
        <summary>More details</summary>
        <div class="more-fields">
        ${input('unit', 'Unit', 'list="unit-list" placeholder="e.g. pcs"')}
        <div class="condition-field">
          <label>Condition
          <select name="condition">
            ${Object.entries(values?.condition === 'used' ? CONDITION_LABELS : CONDITIONS).map(([value, label]) =>
              `<option value="${value}" ${value === (values?.condition ?? '') ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          </label>
          <div class="unit-counts">
            ${UNIT_CONDITIONS.map(([key, label]) => `<label><input name="${key}" value="${esc(values?.[key] ?? '')}" type="number" min="0" step="1" placeholder="0" />${label}</label>`).join('')}
          </div>
        </div>
        <label>Notes<textarea name="notes" rows="3" maxlength="1000">${esc(part?.notes ?? '')}</textarea></label>
        </div>
      </details>
      ${suggestions('supplier')}
      <datalist id="unit-list">${sorted([...UNITS, ...state.parts.map((p) => p.unit)]).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      ${part?.updatedBy ? `<p class="muted small">Last changed by ${esc(nameByEmail(part.updatedBy))}</p>` : ''}
      <div class="row">
        <button value="save">Save</button>
        ${part ? '' : '<button value="next" class="secondary">Save and add another</button>'}
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
        ${part?.made ? '<button type="button" id="make-more" class="secondary">Make more</button>' : ''}
        ${part ? '<button type="button" id="label" class="secondary">Print label</button>' : ''}
        ${part && partSpot(part) ? '<button type="button" id="find" class="secondary">Find part</button>' : ''}
        ${part ? '<button value="delete" formnovalidate class="danger">Delete</button>' : ''}
      </div>
    </form>`;

  const form = dialog.querySelector('form');
  if (!part) form.quantity.value = values?.quantity ?? 0;
  if (part) dialog.querySelector('#label').onclick = () => printCopies(partLabel(part)).catch(showError);
  dialog.querySelector('#find')?.addEventListener('click', () => findPart(part));
  dialog.querySelector('#make-more')?.addEventListener('click', () => makeMore(part).catch(showError));
  // A part the team makes has a material and a file instead of a supplier, barcode and product page.
  const renderMade = () => {
    const made = Boolean(form.made.value);
    form.material.closest('label').hidden = !made;
    form.supplier.closest('label').hidden = made;
    form.barcode.closest('label').hidden = made;
    dialog.querySelector('#link-label').textContent = made ? 'File link' : 'Link';
    form.link.placeholder = made ? 'CAD, STL or slicer file (optional)' : 'Product page (optional)';
  };
  form.made.onchange = renderMade;
  renderMade();
  // Damaged and broken counts are for a part the team has more than one of.
  const renderCounts = () => {
    const several = Number(form.quantity.value) > 1;
    for (const [key] of UNIT_CONDITIONS) {
      form[key].closest('.unit-counts').hidden = !several;
      // A hidden count isn't saved, so it can't block saving either.
      if (several) form[key].max = form.quantity.value;
      else form[key].removeAttribute('max');
    }
  };
  form.quantity.addEventListener('input', renderCounts);
  renderCounts();
  // Opening More details scrolls its fields into view, since on a phone they open below the bottom of the screen.
  const more = dialog.querySelector('.more-details');
  more.querySelector('summary').onclick = () => more.open || requestAnimationFrame(() => more.scrollIntoView({ block: 'start', behavior: 'smooth' }));

  watchNewCategory(form.category);
  watchNewLocation(form.location);
  // In a grid location, the part's spot is picked on the grid. Another location starts with no spot.
  let spot = part ? partSpot(part) : '';
  const spotField = dialog.querySelector('.spot-field');
  const spotBox = spotField.querySelector('.grid-box');
  const renderSpot = () => {
    const location = gridLocation(form.location.value);
    spotField.hidden = !location;
    if (!location) return;
    spotField.querySelector('.muted').textContent = spot || 'Tap where it goes';
    const scroll = spotBox.scrollLeft;
    spotBox.innerHTML = gridHtml(location, spot);
    spotBox.scrollLeft = scroll;
  };
  form.location.addEventListener('change', () => {
    spot = '';
    renderSpot();
  });
  spotBox.onclick = (e) => {
    const picked = e.target.closest('[data-spot]')?.dataset.spot;
    if (!picked) return;
    spot = spot === picked ? '' : picked;
    renderSpot();
  };
  renderSpot();
  // A grid made with "+ New location…" shows once the team's locations update.
  state.onLocationsChange = renderSpot;
  dialog.addEventListener('close', () => { state.onLocationsChange = null; }, { once: true });
  autofillFromCatalog(form);
  const photo = dialog.querySelector('.part-photo');
  photo.onerror = () => (photo.hidden = true);
  form.partNumber.addEventListener('input', () => showCatalogPhoto(form));
  showCatalogPhoto(form);
  if (!part) {
    searchCatalogInto(form, dialog.querySelector('.catalog-search'), (product) => {
      if (product.category) setCategory(form.category, canonicalCategory(product.category));
      showCatalogPhoto(form);
    });
  }
  dialog.querySelector('#scan-barcode').onclick = () => scanBarcodeInto(form).catch(showError);

  const tagBox = dialog.querySelector('#part-tags');
  const addTag = dialog.querySelector('#add-tag');
  const renderTags = () => {
    tagBox.innerHTML = tags.map((t) => `<button type="button" class="tag" data-tag="${esc(t)}" aria-label="Remove ${esc(t)}">${esc(t)}${TAG_X}</button>`).join('');
    addTag.innerHTML = '<option value="">Add a tag…</option>' +
      allTags(state.parts).filter((t) => !tags.includes(t)).map((t) => `<option>${esc(t)}</option>`).join('') +
      `<option value="${NEW_OPTION}">+ New tag…</option>`;
  };
  tagBox.onclick = (e) => {
    const tag = e.target.closest('[data-tag]')?.dataset.tag;
    if (!tag) return;
    tags = tags.filter((t) => t !== tag);
    renderTags();
  };
  addTag.onchange = async () => {
    const picked = addTag.value === NEW_OPTION ? await ask('New tag') : addTag.value;
    tags = parseTags([...tags, picked].join(','));
    renderTags();
  };
  renderTags();

  form.onsubmit = (e) => {
    const action = e.submitter.value;
    if (action === 'delete') askConfirm(deleteMessage(part), 'Delete', { danger: true }).then((yes) => yes && deletePart(part));
    if (action !== 'save' && action !== 'next') return;
    const data = Object.fromEntries([...FIELDS, ...DETAIL_FIELDS].map(([key]) => [key, form[key].value.trim()]));
    data.quantity = Number(data.quantity);
    data.projectId = part?.projectId ?? state.projectId;
    data.tags = tags;
    if (form.barcode.value.trim()) data.barcode = form.barcode.value.trim();
    if (spot) data.spot = spot;
    const link = webLink(form.link.value);
    if (link === null) {
      e.preventDefault();
      return showError(new Error('That link is not a web address.'));
    }
    if (link) data.link = link;
    if (form.minQuantity.value !== '') data.minQuantity = Number(form.minQuantity.value);
    if (form.made.value) data.made = form.made.value;
    if (form.made.value && form.material.value.trim()) data.material = form.material.value.trim();
    if (data.quantity > 1) for (const [key] of UNIT_CONDITIONS) if (Number(form[key].value)) data[key] = Number(form[key].value);
    if ((data.damaged ?? 0) + (data.broken ?? 0) > data.quantity) {
      e.preventDefault();
      return showError(new Error(`Damaged and broken add up to more than the ${data.quantity} you have.`));
    }
    if (part) return editPart(part, data);
    // A part like one already in the project asks first, over the form, so going back keeps what was typed.
    e.preventDefault();
    const duplicate = duplicateQuestion(data);
    (duplicate ? askConfirm(duplicate, 'Add anyway') : Promise.resolve(true)).then((yes) => {
      if (!yes) return;
      addPart(data);
      if (action !== 'next') return dialog.close();
      const kept = Object.fromEntries(CARRIED_FIELDS.map((key) => [key, data[key]]));
      openPartDialog(null, { ...kept, added: (carry?.added ?? 0) + 1 });
    });
  };
  if (!dialog.open) dialog.showModal();
  showMarked(spotBox);
  // A new part starts at the catalog search, unless it's already filled in from the catalog.
  if (carry) (carry.name ? form.name : dialog.querySelector('#catalog-search')).focus();
  // Opening a part to look at it doesn't bring up the phone keyboard; tapping a field does.
  if (part) document.activeElement.blur();
}

// Lets a category picker's "+ New category…" option ask for the new name.
function watchNewCategory(select) {
  let category = select.value;
  select.onchange = async () => {
    if (select.value !== NEW_OPTION) return (category = select.value);
    const typed = await ask('New category. Use "/" for a subcategory, e.g. Electronics/Motors');
    const name = typed ? canonicalCategory(typed) : '';
    if (name && ![...select.options].some((o) => o.value === name)) select.add(new Option(categoryLabel(name), name), select.options.length - 1);
    select.value = name || category;
    category = select.value;
  };
}

// Lets a location picker's "+ New location…" option add a location to the team's list.
function watchNewLocation(select) {
  let previous = select.value;
  select.addEventListener('change', async () => {
    if (select.value !== NEW_OPTION) return (previous = select.value);
    const name = await askNewLocation();
    if (name) select.add(new Option(name), select.options.length - 1);
    select.value = name || previous;
    previous = select.value;
    if (name) select.dispatchEvent(new Event('change'));
  });
}

// The team's locations, plus the part's own location if it was deleted from the list, so saving keeps it.
const locationNames = (part) =>
  [...new Set([...state.locations.map((l) => l.name), part?.location])].filter(Boolean).sort(naturalCompare);

// The question to ask before adding a part that looks like one already in the project, or null.
function duplicateQuestion(data) {
  const twin = inventoryParts(data.projectId).find((p) =>
    sameName(p.name, data.name) || (data.partNumber && p.partNumber === data.partNumber));
  if (!twin) return null;
  const where = [twin.location, `qty ${twin.quantity}`].filter(Boolean).join(', ');
  return `A part named ${twin.name} already exists in this project (${where}). Add it anyway?`;
}

function deleteMessage(part) {
  const users = usesOfPart(part.id).map((u) => project(u.projectId)?.name);
  return `Delete "${part.name}"?${users.length ? ` It will also be removed from ${users.join(', ')}.` : ''} You can bring it back from Trash for ${TRASH_DAYS} days.`;
}

// ---------- changes and undo ----------
// Each change below is written, logged and offered for undo. Undoing writes the opposite change, so it is logged too.

const UNDO_MS = 10000;
let undoTimer;
let undoKey = null;

// The message with the Undo button.
let undoToast = null;
const RETIRED_MS = 3000;
const MAX_TOASTS = 3;

// Shows "what changed · Undo" for a few seconds. The messages slide in at the bottom right (above Add on phones) and stack,
// newest at the bottom. Only the latest change can be undone: a new one takes the Undo off the one before, which leaves sooner.
// key names the change while its Undo shows, so a repeat of the same change is merged into its message.
function offerUndo(text, undo, key = null) {
  if (!undoToast || key === null || key !== undoKey) {
    retireUndoToast();
    undoToast = Object.assign(document.createElement('div'), { className: 'toast', innerHTML: '<span></span><button class="link">Undo</button>' });
    const stack = app.querySelector('#toasts');
    moveToasts(stack, () => {
      stack.append(undoToast);
      [...stack.children].slice(0, -MAX_TOASTS).forEach((old) => old.remove());
    });
  }
  undoToast.querySelector('span').textContent = text;
  undoToast.querySelector('button').onclick = () => {
    hideUndo();
    undo();
  };
  undoKey = key;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, UNDO_MS);
}

function hideUndo() {
  removeToast(undoToast);
  undoToast = null;
  undoKey = null;
}

function retireUndoToast() {
  const toast = undoToast;
  if (!toast) return;
  toast.querySelector('button').remove();
  setTimeout(() => removeToast(toast), RETIRED_MS);
  undoToast = null;
}

// A message slides away (.closing in style.css), then the ones above it slide down into its place.
function removeToast(toast) {
  if (!toast?.isConnected || toast.classList.contains('closing')) return;
  const stack = toast.parentElement;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return toast.remove();
  toast.classList.add('closing');
  setTimeout(() => moveToasts(stack, () => toast.remove()), 200);
}

// Makes a change to the stack, then the messages that moved glide from where they were.
function moveToasts(stack, change) {
  const before = new Map([...stack.children].map((toast) => [toast, toast.getBoundingClientRect().top]));
  change();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const [toast, top] of before) {
    const moved = toast.isConnected && top - toast.getBoundingClientRect().top;
    if (moved) toast.animate([{ translate: `0 ${moved}px` }, { translate: 'none' }], { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
  }
}

// Everything a part stores apart from who changed it last and when.
// A barcode, link, low-stock quantity, spot, way it's made, material or damaged or broken count is only stored when the part has one, so parts without them still save under
// rules from before them.
const partData = (part) => ({
  ...Object.fromEntries([...FIELDS, ...DETAIL_FIELDS].map(([key]) => [key, part[key] ?? ''])),
  projectId: part.projectId,
  tags: part.tags,
  ...(part.barcode && { barcode: part.barcode }),
  ...(part.link && { link: part.link }),
  ...(part.minQuantity != null && { minQuantity: part.minQuantity }),
  ...(part.spot && { spot: part.spot }),
  ...(part.made && { made: part.made }),
  ...(part.material && { material: part.material }),
  ...(part.damaged && { damaged: part.damaged }),
  ...(part.broken && { broken: part.broken }),
});

// Logs a change alongside its write rather than after the server confirms it, so an offline change
// is logged even if the app is closed before the device reconnects.
const logged = (write, action, partName, details) =>
  Promise.all([write, fb.logChange(me(), action, partName, details)]).catch(showError);

// Every field an edit can change, with its name for the change log.
const EDIT_FIELDS = [...FIELDS, ...DETAIL_FIELDS, ['spot', 'Spot'], ['barcode', 'Barcode'], ['link', 'Link'], ['minQuantity', 'Low stock at'], ['tags', 'Tags'],
  ['made', 'Made by'], ['material', 'Material'], ['damaged', 'Damaged'], ['broken', 'Broken']];
// A restored part's inventory counts too, so Replace can move a part back.
const RESTORE_PART_FIELDS = [...EDIT_FIELDS, ['projectId', 'Inventory']];

// The fields that differ from `before` to `after` (a part's fields or the `fields` given), with their `after` values. A
// barcode, link or low-stock quantity that was taken off is null.
const changedFields = (before, after, fields = EDIT_FIELDS) => Object.fromEntries(fields
  .filter(([key]) => String(before[key] ?? '') !== String(after[key] ?? ''))
  .map(([key]) => [key, after[key] ?? null]));

// Writes new parts ([[id, data]]) and logs them as one entry.
const writeParts = (changes, action, partName, details) => logged(fb.saveParts(changes, state.user), action, partName, details);

// Writes only the changed fields of parts, from [[id, before, after]], and logs them as one entry.
// So a teammate's change to another field in the meantime, like a quantity tap, isn't written over.
const editParts = (edits, action, partName, details) => logged(
  fb.updateParts(edits.map(([id, before, after]) => [id, changedFields(before, after)]), state.user), action, partName, details);

function addPart(data) {
  const id = fb.newPartId();
  writeParts([[id, data]], 'added', data.name, '');
  offerUndo(`Added ${data.name}`, () => trashPart({ id, ...data }, 'Undo: removed after adding'));
}

function editPart(part, data) {
  const details = describeEdit(part, data);
  if (!details) return;
  const before = partData(part);
  editParts([[part.id, before, data]], 'edited', data.name, details);
  offerUndo(`Edited ${data.name}`, () => editParts([[part.id, data, before]], 'edited', part.name, `Undo: ${describeEdit(data, before)}`));
}

function deletePart(part) {
  buzz(30);
  const entry = trashPart(part, '');
  offerUndo(`Deleted ${part.name}`, () => restore(entry, 'Undo: brought back after delete'));
}

// Moves a part and its project uses to the trash. Returns the trash entry.
function trashPart(part, details) {
  const entry = { kind: 'part', docId: part.id, name: part.name, data: partData(part), uses: usesOfPart(part.id).map(useData) };
  logged(fb.moveToTrash(entry, state.user), 'deleted', part.name, details);
  return entry;
}

// Removing an order can also remove the part it would leave behind with nothing in it.
async function trashOrder(order) {
  const { id, ...data } = order;
  const entry = { kind: 'order', docId: id, name: order.name, data, uses: [] };
  const part = emptyPartOf(order);
  const partEntry = part && await askConfirm(`Also remove ${part.name} from ${project(part.projectId).name}? None are in stock.`, 'Remove it too', { no: 'Keep it' })
    ? trashPart(part, 'Removed with its order') : null;
  fb.moveToTrash(entry, state.user).catch(showError);
  // The part comes back first, because an order can only be for a part that exists.
  offerUndo(`Removed ${order.name}`, () => (partEntry ? restore(partEntry, 'Undo: brought back with its order') : Promise.resolve())
    .then(() => restore(entry)));
}

// The order's part when removing the order would leave it empty: none in stock, not used anywhere and on no other order.
// An arrived order's part came in, so it stays.
function emptyPartOf(order) {
  const part = state.parts.find((p) => p.id === order.partId);
  const empty = orderStatus(order) !== 'arrived' && part && !part.quantity && !usesOfPart(part.id).length && !openOrders().some((o) => o.id !== order.id && o.partId === part.id);
  return empty ? part : null;
}

// Net change of the taps on one part while its Undo shows, so one Undo reverts them all.
let quantityTotal = 0;

function changeQuantity(part, delta, undoable = true) {
  logged(fb.changeQuantity(part.id, delta, state.user), 'quantity', part.name, `Quantity ${delta > 0 ? '+' : ''}${delta}`);
  if (!undoable) return;
  const key = `quantity:${part.id}`;
  const total = quantityTotal = (undoKey === key ? quantityTotal : 0) + delta;
  if (!total) return hideUndo();
  offerUndo(`${part.name} ${total > 0 ? '+' : ''}${total}`, () => changeQuantity(part, -total, false), key);
}

// "Quantity 4 → 6, Location Bin A → Bin B", over a part's fields or the `fields` given.
function describeEdit(before, after, fields = EDIT_FIELDS) {
  return fields
    .map(([key, label]) => [label, String(before[key] ?? ''), String(after[key] ?? '')])
    .filter(([, from, to]) => from !== to)
    .map(([label, from, to]) => `${label} ${from || '(blank)'} → ${to || '(blank)'}`)
    .join(', ')
    .slice(0, 2000); // the rules' limit for log details
}

const partName = (partId) => state.parts.find((p) => p.id === partId)?.name ?? 'a part';

const writeUse = (projectId, partId, quantity, packed, details) =>
  logged(fb.setUse(projectId, partId, quantity, packed), 'used', partName(partId), details);

// Changes how many of an inventory part a project uses. A packing list item stays packed or unpacked.
function setUse(projectId, partId, quantity) {
  const use = useOf(projectId, partId);
  const before = use?.quantity ?? 0;
  const packed = isPacking(projectId) ? use?.packed ?? false : undefined;
  const details = (from, to) => `Used in ${project(projectId).name}: ${from} → ${to}`;
  writeUse(projectId, partId, quantity, packed, details(before, quantity));
  offerUndo(`${partName(partId)}: using ${quantity}`, () => writeUse(projectId, partId, before, packed, `Undo: ${details(quantity, before)}`));
}

// Checking off a packing list item takes it from the inventory, like a project use. Unchecking puts it back.
function setPacked(use, packed) {
  const details = (to) => `${to ? 'Packed' : 'Unpacked'} ${use.quantity} for ${project(use.projectId).name}`;
  writeUse(use.projectId, use.partId, use.quantity, packed, details(packed));
  offerUndo(`${packed ? 'Packed' : 'Unpacked'} ${partName(use.partId)}`,
    () => writeUse(use.projectId, use.partId, use.quantity, !packed, `Undo: ${details(!packed)}`));
}

// ---------- trash ----------
// Deleted parts, projects and orders stay in the trash for TRASH_DAYS days. Each entry holds the deleted doc's
// data and the project uses deleted with it, so bringing it back puts everything where it was.

const TRASH_DAYS = 30;
const DAY_MS = 24 * 3600 * 1000;
// A project use as stored, without the id the app adds when reading it.
const useData = ({ id, ...use }) => use;

// What it was, for the trash list.
function trashKind(entry) {
  if (entry.kind === 'project') return TYPES[typeOf(entry.data)].label;
  return { part: 'Part', order: 'Order' }[entry.kind];
}

// What belonged with the entry may be gone too. A part or project whose inventory is gone comes back into Main Inventory,
// an order whose part is gone comes back as an order for a new part, and uses of parts or projects that are gone are left out.
function restorable(entry) {
  const data = { ...entry.data };
  if (entry.kind === 'part' && !project(data.projectId)) data.projectId = fb.MAIN_PROJECT;
  if (entry.kind === 'project' && data.source && !project(data.source)) data.source = fb.MAIN_PROJECT;
  if (entry.kind === 'order' && data.partId && !state.parts.some((p) => p.id === data.partId)) data.partId = '';
  const exists = (projectId, partId) =>
    (projectId === entry.docId || project(projectId)) && (partId === entry.docId || state.parts.some((p) => p.id === partId));
  const uses = entry.kind === 'order' ? [] : entry.uses.filter((u) => exists(u.projectId, u.partId));
  return { ...entry, data, uses };
}

function restore(entry, details = 'Brought back from Trash') {
  const write = fb.restoreFromTrash(restorable(entry), state.user);
  return entry.kind === 'part' ? logged(write, 'added', entry.name, details) : write.catch(showError);
}

function deleteForever(entry) {
  const write = fb.deleteFromTrash(entry);
  if (entry.kind === 'part') logged(write, 'deleted', entry.name, 'Deleted forever from Trash');
  else write.catch(showError);
}

// Only the team owner can delete something for good; everyone else's deletes can be undone for TRASH_DAYS days.
// Offline, the team's info may not be on this device, so Delete forever waits until the device is back online.
async function openTrashDialog() {
  const owner = await fb.getTeam().then((team) => team.owner === state.user.uid, () => false);
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Trash</h2>
      <ul id="trash-list" class="members stacked"><li class="muted">Loading…</li></ul>
      <div class="row"><button value="close" class="secondary">Close</button></div>
    </form>`;
  const list = dialog.querySelector('#trash-list');
  let entries = [];
  const stop = fb.watchTrash((docs) => {
    entries = docs.sort((a, b) => b.deletedAt.toMillis() - a.deletedAt.toMillis());
    list.innerHTML = entries.map((e, i) => {
      const daysLeft = Math.max(1, Math.ceil(TRASH_DAYS - (Date.now() - e.deletedAt.toMillis()) / DAY_MS));
      const details = [trashKind(e), `deleted by ${nameByEmail(e.deletedBy)}`, `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`].join(' · ');
      return `<li>
        <span><strong>${esc(e.name)}</strong> <span class="muted small">${esc(details)}</span></span>
        <span class="row">
          <button type="button" class="secondary accent" data-restore="${i}">Restore</button>
          ${owner ? `<button type="button" class="danger" data-forever="${i}">Delete forever</button>` : ''}
        </span>
      </li>`;
    }).join('') || `<li class="empty">${emptyState(ICON_TRASH, `The trash is empty. Deleted parts, lists and orders wait here for ${TRASH_DAYS} days.`)}</li>`;
  }, showError);
  list.onclick = (e) => {
    const { restore: restoreIndex, forever } = e.target.dataset;
    if (restoreIndex) restore(entries[restoreIndex]);
    if (forever) askConfirm(`Delete "${entries[forever].name}" for good? This can’t be undone.`, 'Delete forever', { danger: true }).then((yes) => yes && deleteForever(entries[forever]));
  };
  dialog.addEventListener('close', stop, { once: true });
  dialog.showModal();
}

// ---------- bulk edit ----------

function toggleSelected(id) {
  if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  renderRows();
}

// Value of the "Keep" option in the bulk edit pickers.
const KEEP = '+keep';

// Sets the location, category or low-stock quantity of every selected part, and adds or removes tags.
function openBulkEditDialog() {
  const dialog = app.querySelector('#dialog');
  const parts = state.parts.filter((p) => state.selected.has(p.id));
  const add = [];
  const remove = [];
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Edit ${countParts(parts.length)}</h2>
      <label>Location
        <select name="location">
          <option value="${KEEP}">Keep each part’s location</option>
          <option value="">No location</option>
          ${locationNames().map((name) => `<option>${esc(name)}</option>`).join('')}
          <option value="${NEW_OPTION}">+ New location…</option>
        </select>
      </label>
      <label>Category
        <select name="category">
          <option value="${KEEP}">Keep each part’s category</option>
          <option value="">No category</option>
          ${categoryPaths(state.parts).map((c) => `<option value="${esc(c)}">${esc(categoryLabel(c))}</option>`).join('')}
          <option value="${NEW_OPTION}">+ New category…</option>
        </select>
      </label>
      <label>Low stock at
        <input name="minQuantity" type="number" min="0" max="1000000" step="1" placeholder="Keep each part’s value" />
      </label>
      <div class="field">Tags
        <div id="bulk-tags" class="tags"></div>
        <select id="add-tag" aria-label="Add a tag"></select>
      </div>
      <div class="row">
        <button value="save">Save</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  watchNewCategory(form.category);
  watchNewLocation(form.location);

  const tagBox = dialog.querySelector('#bulk-tags');
  const addTag = dialog.querySelector('#add-tag');
  // Chips: tags the selected parts have (× removes it from all of them, struck through until saved), then tags being added.
  const renderTags = () => {
    const chip = (t, label, text, extra = '') =>
      `<button type="button" class="tag${extra}" data-tag="${esc(t)}" aria-label="${label} ${esc(t)}">${text}</button>`;
    tagBox.innerHTML = [
      ...allTags(parts).filter((t) => !add.includes(t)).map((t) => (remove.includes(t)
        ? chip(t, 'Keep', esc(t), ' removed')
        : chip(t, 'Remove from selected parts:', `${esc(t)}${TAG_X}`))),
      ...add.map((t) => chip(t, "Don’t add", `+ ${esc(t)}${TAG_X}`)),
    ].join('');
    addTag.innerHTML = '<option value="">Add a tag…</option>' +
      allTags(state.parts).filter((t) => !add.includes(t) && !remove.includes(t)).map((t) => `<option>${esc(t)}</option>`).join('') +
      `<option value="${NEW_OPTION}">+ New tag…</option>`;
  };
  tagBox.onclick = (e) => {
    const tag = e.target.closest('[data-tag]')?.dataset.tag;
    if (!tag) return;
    if (add.includes(tag)) add.splice(add.indexOf(tag), 1);
    else if (remove.includes(tag)) remove.splice(remove.indexOf(tag), 1);
    else remove.push(tag);
    renderTags();
  };
  addTag.onchange = async () => {
    const picked = addTag.value === NEW_OPTION ? await ask('New tag') : addTag.value;
    add.push(...parseTags(picked).filter((t) => !add.includes(t) && !remove.includes(t)));
    renderTags();
  };
  renderTags();

  form.onsubmit = (e) => {
    if (e.submitter.value !== 'save') return;
    const set = (key) => (form[key].value === KEEP ? {} : { [key]: form[key].value });
    const edits = parts.map((p) => {
      const after = {
        ...partData(p), ...set('location'), ...set('category'),
        ...(form.minQuantity.value !== '' && { minQuantity: Number(form.minQuantity.value) }),
        tags: parseTags([...p.tags.filter((t) => !remove.includes(t)), ...add].join(',')),
      };
      // A spot belongs to its location, so a part moved somewhere else leaves its spot.
      if (after.location !== p.location) delete after.spot;
      return [p.id, partData(p), after];
    }).filter(([, before, after]) => describeEdit(before, after));
    if (!edits.length) return;
    const details = [
      form.location.value !== KEEP && `Location → ${form.location.value || '(blank)'}`,
      form.category.value !== KEEP && `Category → ${form.category.value || '(blank)'}`,
      form.minQuantity.value !== '' && `Low stock at → ${form.minQuantity.value}`,
      add.length && `Tags + ${add.join(', ')}`,
      remove.length && `Tags − ${remove.join(', ')}`,
    ].filter(Boolean).join('; ').slice(0, 1990); // the rules' limit for log details, with room for "Undo: "
    const name = countParts(edits.length);
    editParts(edits, 'edited', name, details);
    offerUndo(`Edited ${name}`, () => editParts(edits.map(([id, before, after]) => [id, after, before]), 'edited', name, `Undo: ${details}`));
    state.selected = null;
    renderRows();
  };
  dialog.showModal();
}

const ACTIONS = { added: 'added', edited: 'edited', quantity: 'changed', deleted: 'deleted', used: 'changed use of', arrived: 'received', made: 'made' };

// "Today 3:04 PM", "Yesterday 3:04 PM", or "Oct 12, 3:04 PM", with the year when it isn't this year.
function whenText(date) {
  const now = new Date();
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric', year })}, ${time}`;
}

function openLogDialog() {
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Change log</h2>
      <ul id="log-list" class="log"><li class="muted">Loading…</li></ul>
      <div class="row"><button value="close" class="secondary">Close</button></div>
    </form>`;
  const list = dialog.querySelector('#log-list');
  const stopLog = fb.watchLog((entries) => {
    list.innerHTML = entries.length ? entries.map((e) => `
      <li>
        <div><strong>${esc(nameByUid(e.by, e.byName))}</strong> ${ACTIONS[e.action]} <strong>${esc(e.part)}</strong></div>
        ${e.details ? `<div class="small">${esc(e.details)}</div>` : ''}
        <div class="muted small">${esc(whenText(e.at.toDate()))}</div>
      </li>`).join('') : '<li class="muted">No changes yet.</li>';
  }, showError);
  dialog.addEventListener('close', stopLog, { once: true });
  dialog.showModal();
}

// A blue dot on ☰ and its What's new item until the latest changes have been opened.
function showNewDots(show) {
  app.querySelectorAll('.new-dot').forEach((dot) => { dot.hidden = !show; });
}

async function openWhatsNewDialog() {
  const html = await whatsNewHtml();
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>What’s new</h2>
      <div class="whats-new">${html}</div>
      <div class="row"><button value="close" class="secondary">Close</button></div>
    </form>`;
  dialog.showModal();
  showNewDots(false);
}

const FOLLOW_GITHUB = `You can follow the app’s development on <a href="${SOURCE_URL}" target="_blank" rel="noopener">GitHub</a>.`;

// Bug reports and feature requests go to the app's developer, not the team (see hub.js).
const openFeatureRequest = () => openSendDialog({
  title: 'Request feature', label: 'What would you like the app to do?', placeholder: 'What you want to do and how it would help your team',
  goal: 'implement your feature', sent: 'Request submitted', send: sendFeatureRequest,
});

function openSendDialog({ title, label, placeholder, goal, sent, send }) {
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>${title}</h2>
      <p class="muted small">Sent to the developer with your team name and app version. Please don’t include personal info.</p>
      <label>${label}<textarea name="text" rows="6" maxlength="5000" required placeholder="${placeholder}"></textarea></label>
      <div class="row">
        <button value="send">Send</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form');
  form.onsubmit = (e) => {
    if (e.submitter.value !== 'send') return;
    // Sent in the background, so it still goes out once an offline device reconnects.
    send(state.connection.teamName, form.text.value.trim())
      .then(() => showMessage(sent, `Thanks for your feedback! I will work to the best of my ability to ${goal}. ${FOLLOW_GITHUB}`))
      .catch(showError);
  };
  dialog.showModal();
}

// Shows the team dialog again with the new join code.
async function reopenTeamDialog() {
  app.querySelector('#dialog').close();
  await openTeamDialog();
}

// The join code is built from the team's current secret, so it stays valid after the owner resets it.
// A button that copies `text` and says "Copied" for a moment.
function copyButton(button, text) {
  const label = button.textContent;
  button.onclick = () => navigator.clipboard.writeText(text).then(() => {
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = label; }, 1500);
  }).catch(showError);
}

// How the team admin publishes the app's rules. `open` when the published rules let anyone in.
function openRulesDialog(open) {
  const dialog = app.querySelector('#dialog');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>${open ? 'Fix your Firebase rules' : 'Update your Firebase rules'}</h2>
      <p class="muted">${open
        ? 'Your team’s Firebase project isn’t using the app’s rules, so anyone could read your inventory and your members’ emails.'
        : 'This version of the app needs newer rules. New features won’t work until they’re published.'}
        Only your team admin, the person who owns the team’s Firebase project, can do this. It doesn’t change any of your team’s data.</p>
      <ol class="steps">
        <li><button type="button" id="copy-rules" class="secondary">Copy rules</button></li>
        <li><a href="${esc(consolePage(state.connection.config.projectId, RULES_PAGE))}" target="_blank" rel="noopener">Open your Firebase rules</a>, signed in with the Google account that owns the project.</li>
        <li>Select everything in the rules editor, paste the rules over it and click <strong>Publish</strong>.</li>
        <li>Wait a minute, then reopen the app.</li>
      </ol>
      <p class="muted small">Not the admin? Send them the <a href="${SETUP_URL}#updating-the-rules" target="_blank" rel="noopener">update steps</a>.</p>
      <div class="row"><button value="close" class="secondary">Close</button></div>
    </form>`;
  copyButton(dialog.querySelector('#copy-rules'), RULES);
  dialog.showModal();
}

async function openTeamDialog() {
  const dialog = app.querySelector('#dialog');
  const team = await fb.getTeam();
  const owner = team.owner === state.user.uid;
  if (owner) fb.setJoinInfo(state.connection.config, team.name).catch(showError);
  const code = encodeJoinCode({ projectId: state.connection.config.projectId, secret: team.secret });
  const link = `${WEB_URL}#join=${code}`;
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <h2>Team</h2>
      <canvas id="qr"></canvas>
      <div class="field">Join code
        <div class="password">
          <input readonly value="${esc(code)}" aria-label="Join code" />
          <button type="button" id="copy-code" class="secondary">Copy</button>
        </div>
      </div>
      <button type="button" id="copy-link">Copy join link</button>
      <p class="muted small">Only share these with your team. Anyone with them can join.</p>
      <h2>Your name</h2>
      <div class="password">
        <input id="my-name" maxlength="40" value="${esc(nameOf(state.members.find((m) => m.uid === state.user.uid)))}" />
        <button type="button" id="save-name" class="secondary">Save</button>
      </div>
      <h2>Members</h2>
      <ul id="members" class="members"></ul>
      ${owner ? `
        <p class="muted small">Removing a member automatically resets the join link. Reset the code yourself if it was shared by mistake.</p>
        <button type="button" id="reset-code" class="danger">Reset join code</button>
        <button type="button" id="delete-team" class="danger">Delete team</button>` : ''}
      <p class="muted small">FTC Ultimate Inventory is open source under the AGPL v3. <a href="${SOURCE_URL}" target="_blank" rel="noopener">Source code</a></p>
      <div class="row"><button value="close" class="secondary">Close</button></div>
    </form>`;
  copyButton(dialog.querySelector('#copy-link'), link);
  copyButton(dialog.querySelector('#copy-code'), code);
  await QRCode.toCanvas(dialog.querySelector('#qr'), link, { width: 220, margin: 1 });

  dialog.querySelector('#save-name').onclick = async () => {
    const name = dialog.querySelector('#my-name').value.trim();
    if (!name) return showError(new Error('Your name can’t be empty.'));
    await fb.setMyName(state.user.uid, name).catch(showError);
  };
  const list = dialog.querySelector('#members');
  const renderMembers = () => {
    list.innerHTML = [...state.members].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((m) => `
      <li>
        <span><strong>${esc(nameOf(m))}</strong> <span class="muted small">${esc(m.email)}</span></span>
        ${m.uid === team.owner ? '<span class="muted small">Owner</span>'
          : owner ? `<button type="button" class="danger" data-uid="${esc(m.uid)}" data-name="${esc(nameOf(m))}">Remove</button>` : ''}
      </li>`).join('');
  };
  renderMembers();
  state.onMembersChange = renderMembers;
  dialog.addEventListener('close', () => { state.onMembersChange = null; }, { once: true });

  if (owner) {
    // Removing someone also replaces the join code, so the code they still have can't get them back in.
    list.onclick = async (e) => {
      const { uid, name } = e.target.dataset;
      if (!uid || !await askConfirm(`Remove ${name} from the team? This also makes a new join code.`, 'Remove', { danger: true })) return;
      await fb.removeMember(uid, newSecret()).then(reopenTeamDialog).catch(showError);
    };
    dialog.querySelector('#reset-code').onclick = async () => {
      if (await askConfirm('Make a new join code? The old code and link will stop working.', 'Reset join code', { danger: true })) await fb.setTeamSecret(newSecret()).then(reopenTeamDialog).catch(showError);
    };
    dialog.querySelector('#delete-team').onclick = () => deleteTeam().catch(showError);
  }
  dialog.showModal();
}

// Like ask(), with an optional reason that goes to the developer with the deleted team (see hub.js).
// Resolves to the form, or null if cancelled.
function askDeleteTeam() {
  const dialog = document.getElementById('ask');
  dialog.innerHTML = `
    <form method="dialog" class="card">
      <label>Delete your team? Type your team number to confirm, e.g. FTC 12345.<input name="team" /></label>
      <label>Why are you leaving? (optional)<textarea name="reason" rows="3" maxlength="1000" placeholder="This is logged to a central server. Please don’t include personal info."></textarea></label>
      <div class="row">
        <button value="ok">OK</button>
        <button value="cancel" formnovalidate class="secondary">Cancel</button>
      </div>
    </form>`;
  dialog.returnValue = ''; // Escape keeps the last returnValue
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok' ? dialog.querySelector('form') : null), { once: true });
  });
}

// The app can't delete a Firebase project, so it records the team as deleted for the developer (see hub.js),
// then points the owner to the Firebase console to erase the inventory and accounts.
async function deleteTeam() {
  const form = await askDeleteTeam();
  if (!form) return;
  // The program is optional for FTC teams.
  const match = form.team.value.trim().match(/^(?:(ftc|frc|fll|other)\s*)?([1-9][0-9]{0,5})$/i);
  if (!match) throw new Error('Enter your team number, e.g. FTC 12345.');
  const program = PROGRAMS.find((p) => p.toLowerCase() === (match[1] ?? 'ftc').toLowerCase());
  const number = Number(match[2]);
  const { teamNumber, program: knownProgram = 'FTC', config } = state.connection;
  if (teamNumber && (number !== Number(teamNumber) || program !== knownProgram)) throw new Error(`That isn’t this team’s number. It’s ${knownProgram} ${teamNumber}.`);
  // A team already off the list (deleted before, or never put on it) still gets closed below.
  const ownerKey = await fb.getOwnerKey();
  if (ownerKey) {
    await recordDeletedTeam(program, number, ownerKey, form.reason.value.trim()).catch(async (error) => {
      if (error.code !== 'permission-denied') throw error;
      const listed = await teamProject(program, number);
      if (listed && listed !== config.projectId) throw new Error(`${program} team ${number} is another team. Check the number.`);
      if (listed) throw new Error('Couldn’t take the team off the central server’s list. Use Report bug to get it fixed.');
    });
  }
  // Join codes and sign-in by number find the team through join/info, so blanking it closes the team to every new sign-in.
  await fb.closeJoinInfo();
  leaveTeam(`
    <h2>Team deleted</h2>
    <p>To erase your inventory and everyone’s accounts, delete your Firebase project: open it, scroll to the bottom and click <strong>Delete project</strong>.</p>
    <p><a href="https://console.firebase.google.com/project/${esc(config.projectId)}/settings/general" target="_blank" rel="noopener">Open your Firebase project</a></p>`);
}

// Takes this device off a deleted team, keeping the last screen up behind a dialog with the given content until it's dismissed.
async function leaveTeam(html) {
  // Forget the team now, not when the dialog closes: a refresh or closed tab skips the close and would leave the team open here.
  localStorage.removeItem(STORAGE_KEY);
  // Sign out too, and wipe the inventory this device keeps for offline use. Firebase remembers a signed-in account until it signs
  // out, so otherwise opening the team again here would go straight in with no password.
  state.leaving = true;
  await fb.logOut();
  await fb.clearDeviceData().catch(console.error);
  // The open Team dialog when the owner deleted the team here, otherwise the dialog every screen has.
  const dialog = app.querySelector('#dialog[open]') ?? document.getElementById('ask');
  dialog.innerHTML = `<form method="dialog" class="card">${html}<div class="row"><button value="done">Done</button></div></form>`;
  if (!dialog.open) dialog.showModal();
  // This device leaves the team when the dialog closes.
  dialog.addEventListener('close', forgetConnection, { once: true });
}

// ---------- startup ----------

// Puts the team on the developer's team list (see hub.js), so teammates can sign in by team number.
// Checked each time the owner opens the app on a device that knows the team number (set up there, signed in by number,
// or signed in from Set up a new team), so a try that failed (say, offline) is made again, a team that went missing
// from the list is put back, and the owner hears about it when the number is already taken.
// The owner key is saved in the team's own project first, so the owner can always take the team off the list later.
// Test teams on the local emulators ("demo-" project IDs) stay off the real list.
async function registerTeam(user) {
  const { teamName, program, teamNumber, config } = state.connection;
  if (!teamNumber || config.projectId.startsWith('demo-') || !navigator.onLine) return;
  if ((await fb.getTeam()).owner !== user.uid) return;
  if (await teamProject(program, teamNumber) === config.projectId) return;
  let ownerKey = await fb.getOwnerKey();
  if (!ownerKey) {
    ownerKey = newSecret();
    await fb.saveOwnerKey(ownerKey);
  }
  await recordTeam(teamName, program, teamNumber, config.projectId, ownerKey).catch((error) => {
    if (error.code !== 'permission-denied') throw error;
    throw new Error(`${program} team ${teamNumber} is already on the central server’s team list, so teammates can’t sign in by team number. They can still join with the join code. Use Report bug to get it fixed.`);
  });
}

// True when the link brought a team new to this device.
async function joinFromLink() {
  const code = new URLSearchParams(location.hash.slice(1)).get('join');
  if (!code) return false;
  history.replaceState(null, '', location.pathname);
  const joining = await decodeJoinCode(code);
  const current = state.connection;
  // Already on this team: keep the secret, so someone new on this device can join with it.
  if (current?.config.projectId === joining.config.projectId) {
    saveConnection({ ...current, secret: joining.secret });
    return false;
  }
  if (current && !await askConfirm(`Switch from ${current.teamName} to ${joining.teamName}?`, 'Switch team')) return false;
  saveConnection({ ...joining, role: 'member' });
  return true;
}

// A scanned label opened in the browser: remember it until the inventory has loaded.
function labelFromLink() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('part') && !params.has('location')) return;
  history.replaceState(null, '', location.pathname);
  state.pendingLink = params;
}

// Redraws the parts when the team's data changes: added, deleted and moved ones glide or fade. The first time, they just appear.
function redrawRows() {
  if (app.querySelector('#rows tr[data-id], #empty:not([hidden])')) reorderRows();
  else renderRows();
}

function dataChanged(key, docs) {
  state[key] = docs;
  state.loaded.add(key);
  if (key === 'projects') {
    docs.sort((a, b) => (a.id === fb.MAIN_PROJECT ? -1 : b.id === fb.MAIN_PROJECT ? 1 : a.name.localeCompare(b.name)));
    if (!currentProject()) state.projectId = fb.MAIN_PROJECT;
    if (project(state.newProjectId)) {
      swapProject(state.newProjectId);
      state.newProjectId = null;
    }
  }
  redrawRows();
  state.picker?.();
  state.onLocationsChange?.();
  state.onLocationsPageChange?.();
  if (!state.pendingLink || state.loaded.size < 4) return;
  const link = state.pendingLink;
  state.pendingLink = null;
  try {
    openLink(link);
  } catch (error) {
    showError(error);
  }
}

async function start() {
  let joined = false;
  if (DEMO) {
    fb = await import('./demo.js');
    state.connection = { teamName: 'Demo Team' };
    document.getElementById('demo-banner').hidden = false;
  } else {
    state.connection = JSON.parse(localStorage.getItem(STORAGE_KEY));
    try {
      joined = await joinFromLink();
      labelFromLink();
    } catch (error) {
      showMessage('Couldn’t open the link', esc(error.message));
    }
    // A refresh in the middle of setting up a team goes back to the setup, with what was typed.
    if (!state.connection) return sessionStorage.getItem(SETUP_DRAFT_KEY) ? renderSetup() : renderWelcome();
  }

  // Someone opening their team again is most likely still signed in, so the inventory's loading screen shows until Firebase says so.
  // A team new to this device goes straight on to its sign-in form.
  if (!joined) renderLoading();
  openTeam();
  // A team deleted from another device: this one leaves it too. Offline, or a team from before join/info, it just opens.
  if (!DEMO) findTeam(state.connection.config.projectId).catch((error) => {
    if (error.code === 'team-deleted') leaveTeam(`<h2>Team deleted</h2><p>${esc(state.connection.teamName)} was deleted by its admin, so this device has left it.</p>`);
  });
}

// Connects to the team's Firebase, then follows the sign-in: the sign-in form while signed out, the inventory once in.
function openTeam() {
  fb.connect(state.connection.config);
  let stopWatching = [];
  const enterTeam = async (user) => {
    stopWatching.forEach((stop) => stop());
    state.user = null;
    state.loaded.clear();
    // A deleted team signs this device out but keeps its last screen up (see deleteTeam).
    if (state.leaving) return;
    if (!user) return renderSignIn();
    let name;
    let arrived;
    try {
      name = state.newName || nameOf({ email: user.email });
      arrived = await fb.ensureMembership(user, state.connection, name, state.acceptedPrivacy);
      // Signing in by team number reads join/info, so it must exist before the owner ever opens Team.
      if (arrived === 'created') fb.setJoinInfo(state.connection.config, state.connection.teamName).catch(showError);
      // Bringing back a deleted team (from setup): its join info returns, so join codes work again, and registerTeam below
      // puts it back on the central team list. The rules let only its admin write the join info.
      if (state.connection.restoring) {
        const { name: teamName } = await fb.getTeam(); // its own name, not what was typed in setup
        await fb.setJoinInfo(state.connection.config, teamName);
        const { restoring, ...connection } = state.connection;
        saveConnection({ ...connection, teamName });
      }
      state.newName = null;
      forgetSecret();
      await fb.ensureMainProject();
    } catch (error) {
      if (error.code === 'unverified') return renderVerify(user, () => enterTeam(user));
      const creating = state.connection.role === 'owner' && state.connection.secret;
      state.signInError = error.code !== 'permission-denied' ? error
        : state.connection.restoring ? new Error('Only the deleted team’s admin can bring it back.')
        // The owner's first sign-in creates the team, which only the app's rules allow.
        : creating ? errorWithLink('Your Firebase project doesn’t have the app’s rules yet (setup step 3). Publish them, then sign in.',
          `${SETUP_URL}#3-create-the-database`, 'Show me how')
          : new Error(`Couldn’t join ${state.connection.teamName}. Ask your team admin for a fresh join code.`);
      await fb.logOut();
      return;
    }
    state.user = user;
    // A team just created on this device gets the getting-started checklist until it's done, even once it has parts.
    if (arrived === 'created') localStorage.setItem(STARTED_KEY, state.connection.config.projectId);
    renderInventory();
    if (arrived) showArrival(arrived, name);
    // ?demo&welcome (or &welcome=created) plays the first sign-in's welcome, to try it out.
    else if (DEMO && new URLSearchParams(location.search).has('welcome')) showArrival(new URLSearchParams(location.search).get('welcome') || 'joined', name);
    // After the inventory is on screen, so an error from the central server shows in its banner.
    registerTeam(user).catch(showError);
    checkRules(fb).catch(showError);
    fb.clearTrash(new Date(Date.now() - TRASH_DAYS * DAY_MS)).catch(showError);
    const onError = (error) => {
      if (error.code !== 'permission-denied') return showError(error);
      state.signInError = new Error(`You no longer have access to ${state.connection.teamName}.`);
      fb.logOut();
    };
    stopWatching = [
      fb.watchMembers((members) => {
        state.members = members;
        redrawRows();
        state.onMembersChange?.();
      }, onError),
      fb.watchProjects((docs) => dataChanged('projects', docs), onError),
      fb.watchParts((docs) => dataChanged('parts', docs), onError),
      fb.watchUses((docs) => dataChanged('uses', docs), onError),
      fb.watchLocations((docs) => dataChanged('locations', docs.sort((a, b) => naturalCompare(a.name, b.name))), onError),
      fb.watchOrders((docs) => {
        state.orders = docs;
        redrawRows();
        state.picker?.();
        state.onOrdersChange?.();
      }, onError),
      // Teams whose published rules are older than the make list can't read it yet; the rules banner asks for an update.
      fb.watchBuilds((docs) => {
        state.builds = docs;
        redrawRows();
        state.onBuildsChange?.();
      }, (error) => (error.code === 'permission-denied' ? null : showError(error))),
      fb.watchPrinted((docs) => { state.printed = new Set(docs.map((d) => d.id)); }, onError),
    ];
  };
  fb.watchUser(enterTeam);
}

// The inventory shows the catalog's photos once the catalog has loaded.
catalogLoaded.then(renderRows);

// The website keeps its own files on the device so it opens offline (see sw.js). The apps ship with theirs.
if (import.meta.env.PROD && import.meta.env.MODE !== 'app') navigator.serviceWorker.register('sw.js').catch(console.error);
startStatusBanners();
start();
