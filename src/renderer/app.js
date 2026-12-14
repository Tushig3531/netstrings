import { NetScene, appColor, PRIVACY } from './scene.js';
import { HELP } from './help.js';
import { explainStrand, explainGroup, explainApp, explainCore, SPEED_WORDS } from './guide.js';

if (!window.netstrings) await import('./dev-shim.js'); // browser preview only
const api = window.netstrings;

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ALPN = { h2: 'HTTP/2', h3: 'HTTP/3', 'http/1.1': 'HTTP/1.1', 'http/1.0': 'HTTP/1.0' };
const CAT_WORD = { secure: 'Encrypted', plain: 'Not encrypted', local: 'Your network', unknown: 'Can’t tell' };
const BIG_SHARED = /Google|Apple|Amazon|Akamai|Cloudflare|Fastly|Microsoft/;
const ICON = 'assets/appicon.png';
const CORE_COLOR = '#5ef2ff';

let scene;
try { scene = new NetScene($('#scene'), $('#labels')); }
catch (e) { $('#veil p').textContent = 'NetStrings could not start your Mac’s 3D graphics. Restart the app, and if it keeps happening, update macOS.'; throw e; }

const state = {
  data: null, mode: 'regular', colorMode: 'app', hover: null, history: new Map(), byId: new Map(),
  icons: {}, tree: new Map(), geo: new Map(),
  path: [], // where the panel is: [] is This Mac, then app, group, strand
};
if (window.__nsDev) window.__ns = { scene, state };

// ---------- formatting ----------

function fmtRate(b) {
  if (!b || b < 1) return '0 KB/s';
  const u = ['B/s', 'KB/s', 'MB/s', 'GB/s']; let i = 0;
  while (b >= 1024 && i < 3) { b /= 1024; i++; }
  return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${u[i]}`;
}
const rowRate = (b) => (!b || b < 1 ? 'quiet' : fmtRate(b));
function fmtBytes(b) {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (b >= 1024 && i < 4) { b /= 1024; i++; }
  return `${b >= 100 || i === 0 ? Math.round(b) : b.toFixed(1)} ${u[i]}`;
}
function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} hr ago`;
}
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const title = (s) => (s.live ? 'Live call or stream' : null) || s.domain || (s.scope === 'carrier' && s.vitalWhy === 'vpn' ? 'One of your devices' : null)
  || (s.owner && s.scope !== 'local' ? `${s.owner.replace(/\s*\(.*\)$/, '')} server` : null) || s.hostname
  || (s.scope === 'local' ? 'A device on your network' : 'Unnamed server');
const pill = (cls, text) => `<span class="pill ${cls}">${esc(text)}</span>`;
const str = (color, cls = '') => `<span class="str ${cls}" style="--c:${color}"></span>`;
const LOCK = '<svg class="lock" viewBox="0 0 16 16" width="13" height="13"><rect x="3" y="7" width="10" height="7.5" rx="1.8" fill="currentColor"/><path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

function iconHtml(name, cls = '') {
  const url = state.icons[name];
  if (url) return `<img class="appicon ${cls}" src="${url}" alt="">`;
  return `<span class="appicon fb ${cls}" style="color:${appColor(name)}">${esc((name || '?').trim()[0] || '?')}</span>`;
}

const groupKey = (app, g) => `${app}|${g}`;
function findGroup(key) {
  const i = key.indexOf('|');
  const app = state.tree.get(key.slice(0, i));
  return { app, group: app && app.groups.find((g) => g.name === key.slice(i + 1)) };
}

// the color a thing's string has right now, so the panel always matches the scene
const WORST = ['plain', 'unknown', 'local', 'secure'];
function colorOf(type, id) {
  if (type === 'core') return CORE_COLOR;
  if (type === 'strand') { const s = state.byId.get(id); return s ? scene.strandColor(s) : '#8aa0bc'; }
  if (type === 'app') {
    if (state.colorMode !== 'privacy') return appColor(id);
    const a = state.tree.get(id);
    return worstOf(a ? a.groups.flatMap((g) => g.strands) : []) || appColor(id);
  }
  const { app, group } = findGroup(id);
  if (!group) return '#8aa0bc';
  return state.colorMode === 'privacy' ? (worstOf(group.strands) || appColor(app.name)) : appColor(app.name);
}
function worstOf(ids) {
  let best = 9;
  for (const id of ids) { const s = state.byId.get(id); if (s) best = Math.min(best, WORST.indexOf(s.category)); }
  return best < 9 ? PRIVACY[WORST[best]] : null;
}

function pushHistory(id, rin, rout) {
  const h = state.history.get(id) || [];
  h.push([rin, rout]); if (h.length > 60) h.shift();
  state.history.set(id, h);
}

// ---------- toasts ----------

function toast(text, { details, tone = 'ok' } = {}) {
  const el = document.createElement('div');
  el.className = 'surface toast';
  const c = { ok: 'var(--sage)', bad: 'var(--danger)', warn: 'var(--warn)' }[tone];
  el.innerHTML = `${str(c)}<div><div>${esc(text)}</div>${details ? `<button class="link small t-more">Show details</button><pre hidden>${esc(details)}</pre>` : ''}</div>`;
  $('#toasts').appendChild(el);
  let timer = setTimeout(close, details ? 12000 : 5000);
  function close() { el.classList.add('out'); setTimeout(() => el.remove(), 400); }
  el.querySelector('.t-more')?.addEventListener('click', () => { el.querySelector('pre').hidden = false; el.querySelector('.t-more').remove(); clearTimeout(timer); timer = setTimeout(close, 30000); });
}

// ---------- dialogs ----------

const modal = $('#modal'), dialog = $('.dialog', modal);
let dialogResolve = null;
function ask({ icon, color, titleText, html = '', actions }) {
  if (dialogResolve) dialogResolve('cancel');
  const btns = actions.map((a) => `<button class="btn${a.primary ? ' primary' : ''}${a.danger ? ' danger' : ''}" data-a="${a.id}">${esc(a.label)}</button>`).join('');
  const mark = icon ? `<img class="appicon" src="${icon}" alt="">` : str(color || 'var(--accent)', 'tall');
  dialog.innerHTML = `<div class="d-head">${mark}<h2 id="dialog-title">${esc(titleText)}</h2></div>${html}<div class="actions">${btns}</div>`;
  modal.hidden = false;
  (dialog.querySelector('.btn.primary') || dialog.querySelector('.btn.danger') || dialog.querySelector('.btn'))?.focus();
  return new Promise((resolve) => {
    dialogResolve = resolve;
    dialog.onclick = (e) => { const b = e.target.closest('[data-a]'); if (b) closeDialog(b.dataset.a); };
  });
}
function closeDialog(result = 'cancel') {
  modal.hidden = true; dialog.onclick = null;
  const r = dialogResolve; dialogResolve = null; r && r(result);
}
modal.addEventListener('click', (e) => { if (e.target === modal) closeDialog('cancel'); });

// ---------- data ----------

api.onUpdate((u) => {
  const first = !state.data;
  state.data = u;
  state.byId = new Map(u.strands.map((s) => [s.id, s]));
  if (u.mode !== state.mode) setModeUi(u.mode);
  state.tree = new Map((u.tree || []).map((a) => [a.name, a]));
  for (const s of u.strands) pushHistory(s.id, s.rateIn, s.rateOut);
  for (const a of u.apps) pushHistory('app:' + a.name, a.rateIn, a.rateOut);
  for (const a of state.tree.values()) for (const g of a.groups) pushHistory('g:' + groupKey(a.name, g.name), g.rateIn, g.rateOut);
  pushHistory('core', u.totals.in, u.totals.out);
  if (state.history.size > 800) for (const id of [...state.history.keys()].slice(0, 250)) if (!state.byId.has(id)) state.history.delete(id);

  scene.update({ strands: u.strands, apps: u.apps });
  const t = u.totals;
  $('#stats').textContent = `${plural(t.apps, 'app')} online    ${fmtRate(t.in)} down    ${fmtRate(t.out)} up${u.demo ? '    demo data' : ''}`;
  renderLegend(); renderPanel();
  if (state.hover) renderTooltip();
  if (first) setTimeout(() => $('#veil').classList.add('gone'), 300);
});

api.onIcons((map) => {
  Object.assign(state.icons, map);
  for (const [name, url] of Object.entries(map)) scene.setIcon(name, url);
  if (state.data) { renderLegend(); renderPanel(); }
});

api.onMenu && api.onMenu((what) => {
  if (what === 'panel') go([]);
  else if (what === 'help') (help.hidden ? showHelp() : (help.hidden = true));
  else if (what.startsWith('color:')) setColorMode(what.slice(6));
});

api.onStatus((s) => toast(s.text, { details: s.details, tone: s.details ? 'warn' : 'ok' }));

// ---------- the panel ----------

const panel = $('#panel'), view = $('#view'), trail = $('#trail');
const ui = { html: '', trail: '', live: new Map(), hovering: false, pending: false };

// numbers change every second; they live in their own spans so the rows never rebuild for them
function live(key, text) { ui.live.set(key, text); return `<span data-live="${key}"></span>`; }

function go(path, dir = 'in') {
  state.path = path;
  scene.selected = path.at(-1) || null;
  const wasOpen = isOpen();
  renderPanel({ force: true, dir: wasOpen ? dir : '' });
  if (!wasOpen) setPanel(true);
  $('#panel-btn').classList.toggle('on', !path.length);
  view.scrollTop = 0;
  setHover(null);
}

// where a picked thing lives: This Mac › app › site or tab › string
function pathTo(target) {
  if (!target || target.type === 'core') return [];
  if (target.type === 'app') return [target];
  if (target.type === 'group') return [{ type: 'app', id: target.id.split('|')[0] }, target];
  const s = state.byId.get(target.id);
  if (!s) return [target];
  const p = [{ type: 'app', id: s.app }];
  const a = state.tree.get(s.app);
  if (s.group && a && a.groups.some((g) => g.name === s.group)) p.push({ type: 'group', id: groupKey(s.app, s.group) });
  p.push(target);
  return p;
}

function nameOf(t) {
  if (t.type === 'app') return t.id;
  if (t.type === 'group') return t.id.slice(t.id.indexOf('|') + 1);
  const s = state.byId.get(t.id);
  return s ? title(s) : 'Ended';
}

function renderPanel({ force = false, dir = '' } = {}) {
  if (!state.data) return;
  ui.live = new Map();
  const t = state.path.at(-1);
  const html = !t ? rootView() : t.type === 'app' ? appView(t.id) : t.type === 'group' ? groupView(t.id) : strandView(t.id);
  const crumbs = state.path.length ? [{ label: 'This Mac' }, ...state.path.map((p) => ({ label: nameOf(p) }))] : [];
  const trailHtml = crumbs.map((c, i) => `${i ? '<span class="sep">›</span>' : ''}<button data-nav="${i}"${i === crumbs.length - 1 ? ' aria-current="page"' : ''}>${esc(c.label)}</button>`).join('');

  // never rebuild under the pointer, or rows would jump and clicks would be lost
  const changed = html !== ui.html || trailHtml !== ui.trail;
  if (changed && ui.hovering && !force) ui.pending = true;
  else if (changed) {
    const y = view.scrollTop;
    const typing = document.activeElement && document.activeElement.name === 'q' && view.contains(document.activeElement) ? document.activeElement.value : null;
    view.innerHTML = `<div class="${dir === 'in' ? 'v-in' : dir === 'back' ? 'v-back' : ''}">${html}</div>`;
    trail.innerHTML = trailHtml;
    ui.html = html; ui.trail = trailHtml;
    if (!dir) view.scrollTop = y;
    if (typing !== null) { const inp = view.querySelector('input[name="q"]'); if (inp) { inp.value = typing; inp.focus(); } }
  }
  for (const el of view.querySelectorAll('[data-live]')) {
    const v = ui.live.get(el.dataset.live);
    if (v !== undefined && el.textContent !== v) el.textContent = v;
  }
  drawSpark();
}

// one plain line about what is moving now, instead of two numbers that are usually 0
function nowLine(rin, rout) {
  if (rin + rout < 1) return 'Quiet right now.';
  return `${fmtRate(rin)} coming in, ${fmtRate(rout)} going out.`;
}
function liveBlock(key, rin, rout, total) {
  return `<div class="live">
    <p class="now"><b>${live(key + ':now', nowLine(rin, rout))}</b> ${live(key + ':words', SPEED_WORDS(rin, rout))}</p>
    <canvas data-spark="${esc(key)}" width="600" height="72" aria-hidden="true"></canvas>
    ${total ? `<div class="total">${live(key + ':total', total)}</div>` : ''}
  </div>`;
}

// a plain words description from the built in guide, right under the title
function askCard(_key, text) {
  return `<p class="lede">${live('about', text)}</p>`;
}

function head(mark, sub, name) {
  return `<div class="head">${mark}<div class="names"><h2>${esc(name)}</h2>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div></div>`;
}

function item({ node, id, color, icon, t, s, rate, act, end = '', dim = false }) {
  const attrs = node ? ` data-node="${node}" data-id="${esc(id)}"` : '';
  return `<div class="item${node ? ' go' : ''}"${attrs} style="--c:${color}">${str(color, `short${dim ? ' dim' : ''}`)}${icon || ''}<div class="txt"><div class="t">${esc(t)}</div>${s ? `<div class="s">${esc(s)}</div>` : ''}</div>${act || ''}${rate !== undefined ? `<span class="rate${act ? '' : ''}">${rate}</span>` : ''}${end}</div>`;
}

const KIND_ORDER = { site: 0, unknown: 1, local: 2, shared: 3, ads: 4, background: 5, system: 6 };
const stableGroups = (gs) => [...gs].sort((x, y) => (y.tabs.length > 0) - (x.tabs.length > 0) || (KIND_ORDER[x.kind] ?? 1) - (KIND_ORDER[y.kind] ?? 1) || x.name.localeCompare(y.name));

function appRow(a) {
  const act = a.canQuit ? `<button class="act" data-quit="${esc(a.name)}">Quit</button>` : '';
  return item({ node: 'app', id: a.name, color: colorOf('app', a.name), icon: iconHtml(a.name, 'sm'), t: a.name, s: a.what,
    rate: live('app:' + a.name, rowRate(a.rateIn + a.rateOut)), act, end: a.vital ? LOCK : '' });
}

function groupRow(a, g) {
  const key = groupKey(a.name, g.name);
  const titles = g.tabs.map((t) => t.title || t.host).filter((x) => x.toLowerCase() !== g.name.toLowerCase());
  const act = !a.vital && g.tabs.length ? `<button class="act" data-close="${esc(key)}">Close</button>` : '';
  const sub = titles.length ? titles.join(', ') : g.guessFor ? `Probably from your ${g.guessFor.join(' and ')} ${g.guessFor.length === 1 ? 'tab' : 'tabs'}` : g.what;
  return item({ node: 'group', id: key, color: colorOf('group', key), t: g.name, s: sub,
    rate: live('g:' + key, rowRate(g.rateIn + g.rateOut)), act });
}

function strandRow(s) {
  const unnamed = !s.domain && !s.hostname;
  return item({ node: 'strand', id: s.id, color: colorOf('strand', s.id), t: title(s), s: unnamed ? `${CAT_WORD[s.category]}, ${s.remoteIp}` : CAT_WORD[s.category],
    rate: live('s:' + s.id, rowRate(s.rateIn + s.rateOut)) });
}

function rootView() {
  const d = state.data, t = d.totals;
  const tree = [...state.tree.values()].sort((x, y) => x.name.localeCompare(y.name));
  const apps = tree.filter((a) => !a.vital), keep = tree.filter((a) => a.vital);
  const cuts = d.cuts || [];
  const worth = worthALook(d.strands);
  return `
    ${head(str(CORE_COLOR, 'tall'), `${plural(t.apps, 'app')} talking to ${plural(t.strands, 'server')}`, 'This Mac')}
    ${askCard('core', explainCore(t))}
    ${liveBlock('core', t.in, t.out)}
    <section class="sec"><h3>Worth a look <span>${worth.length || ''}</span></h3>
      ${worth.length ? worth.map(({ s, why }) => item({ node: 'strand', id: s.id, color: colorOf('strand', s.id), icon: iconHtml(s.app, 'sm'), t: `${s.app} to ${title(s)}`, s: why })).join('')
        : '<p class="note">Nothing unusual right now. Everything is encrypted or stays on your own network.</p>'}
    </section>
    <section class="sec"><h3>Apps <span>${apps.length}</span></h3>
      ${apps.map(appRow).join('') || '<p class="note">No apps are online right now.</p>'}
      <p class="note">Quit an app or close a tab to cut its strings.</p>
    </section>
    ${keep.length ? `<section class="sec"><h3>Keeps things running <span>${keep.length}</span></h3>
      ${keep.map(appRow).join('')}
      <p class="note">Parts of macOS, VPNs and security tools. NetStrings won’t cut these.</p>
    </section>` : ''}
    ${cuts.length ? `<section class="sec"><h3>Blocked servers <span>${cuts.length}</span></h3>
      ${cuts.map((c) => item({ color: 'var(--danger)', dim: true, t: c.label || c.ip, s: `${c.ip}, blocked ${ago(c.at)}`, end: `<button class="btn small" data-restore="${esc(c.ip)}">Reconnect</button>` })).join('')}
      <p class="note">Blocked from an older version of NetStrings. Reconnect to let apps reach them again.</p>
    </section>` : ''}
`;
}

// Things a regular person may want to know about. Kept short and calm: most strings are fine.
function worthALook(strands) {
  const out = [];
  for (const s of strands) {
    if (s.scope !== 'internet') continue;
    if (s.category === 'plain') out.push({ s, rank: 0, why: 'Not encrypted. Others on your Wi Fi could read it.' });
    else if (!s.owner && !s.domain && !s.hostname && s.ports.some((p) => /custom service/.test(p.meaning)))
      out.push({ s, rank: 1, why: 'Unnamed server on an unusual port. Usually fine, but check the app is one you trust.' });
  }
  return out.sort((a, b) => a.rank - b.rank || a.s.app.localeCompare(b.s.app)).slice(0, 5);
}

const KEEP_WORDS = {
  system: (n) => `<b>Part of macOS.</b> ${esc(n)} keeps your Mac working, so NetStrings won’t cut it.`,
  vpn: (n) => `<b>VPN.</b> Cutting ${esc(n)} would drop your private connection. Turn it off in the ${esc(n)} app instead.`,
  security: (n) => `<b>Security software.</b> NetStrings won’t cut ${esc(n)}, so your protection stays on.`,
};
const keepNote = (name, why) => `<div class="callout foot">${LOCK}<p>${(KEEP_WORDS[why] || KEEP_WORDS.system)(name)}</p></div>`;

function appView(name) {
  const a = state.tree.get(name);
  if (!a) return '<p class="lede muted">This app closed all its strings.</p>';
  const groups = stableGroups(a.groups);
  const tabbed = groups.filter((g) => g.tabs.length), loaded = groups.filter((g) => !g.tabs.length);
  let body;
  if (a.browser) {
    body = `
      <section class="sec"><h3>Open tabs <span>${tabbed.length}</span></h3>
        ${tabbed.map((g) => groupRow(a, g)).join('') || `<p class="note">${a.tabsDenied ? 'macOS did not let NetStrings read the tabs. Allow it in System Settings, Privacy and Security, Automation.' : 'No tabs found yet.'}</p>`}
        ${state.mode === 'regular' ? '<p class="note">Turn on Advanced to match each string to the tab that made it.</p>' : ''}
      </section>
      ${loaded.length ? `<section class="sec"><h3>Also loaded by your pages</h3>${loaded.map((g) => groupRow(a, g)).join('')}</section>` : ''}
      <section class="sec"><h3>Extensions <span>${a.extensions.length}</span></h3>
        ${a.extensions.map((x) => item({ color: '#8aa0bc', dim: true, t: x.name, end: `<span class="onoff${x.enabled ? ' on' : ''}">${x.enabled ? 'On' : 'Off'}</span>` })).join('') || '<p class="note">No extensions found.</p>'}
        <p class="note">Extensions run inside ${esc(name)}, so their traffic travels with it. <button class="link" data-ext="${esc(name)}">Manage extensions</button></p>
      </section>`;
  } else {
    body = `<section class="sec"><h3>What it talks to</h3>${groups.map((g) => groupRow(a, g)).join('')}</section>`;
  }
  const foot = a.vital ? keepNote(name, a.vitalWhy)
    : a.canQuit ? `<div class="foot"><button class="btn danger full" data-quit="${esc(name)}">Quit ${esc(name)}</button></div>` : '';
  return `
    ${head(iconHtml(name), a.what, name)}
    ${askCard('app:' + name, explainApp(a))}
    ${liveBlock('app:' + name, a.rateIn, a.rateOut)}
    ${body}
    ${foot}`;
}

function groupView(key) {
  const { app, group } = findGroup(key);
  if (!group) return '<p class="lede muted">This is gone now.</p>';
  const guessed = !group.strands.length && group.guess;
  const strands = [...(guessed ? group.guess.strands : group.strands), ...(group.calls || [])].map((id) => state.byId.get(id)).filter(Boolean);
  const kind = { ads: pill('plain', 'Ads and tracking'), background: pill('vital', 'The browser itself'), shared: pill('vital', 'Shared by many sites'), system: pill('vital', 'Part of macOS') }[group.kind] || '';
  const adsNote = ['ads', 'shared'].includes(group.kind) && app.browser ? `<p class="note">Your open pages load these. Closing those tabs stops them${group.kind === 'ads' ? ', and an ad blocker can stop them for good' : ''}.</p>` : '';
  const tabs = group.tabs.map((t) => item({ color: colorOf('group', key), t: t.title || t.host, s: t.url,
    act: app.vital || group.tabs.length < 2 ? '' : `<button class="act" data-closeone="${esc(key)}" data-t="${esc(t.t)}" data-w="${esc(t.w)}">Close</button>` })).join('');
  const foot = !app.vital && group.tabs.length ? `<div class="foot"><button class="btn danger full" data-close="${esc(key)}">${group.tabs.length === 1 ? 'Close this tab' : `Close all ${group.tabs.length} tabs`}</button></div>` : '';
  return `
    ${head(iconHtml(app.name), `In ${app.name}`, group.name)}
    ${kind ? `<div class="pills">${kind}</div>` : ''}
    ${askCard('group:' + key, explainGroup(app, group, strands, state.mode))}
    ${strands.length ? liveBlock('g:' + key, group.rateIn, group.rateOut) : ''}
    ${group.tabs.length ? `<section class="sec"><h3>Tabs <span>${group.tabs.length}</span></h3>${tabs}</section>` : ''}
    <section class="sec"><h3>${guessed ? 'Probably these strings' : 'Strings'} <span>${strands.length}</span></h3>
      ${group.calls && group.calls.length ? `<p class="note">Includes the live call. Calls don’t go to one server, so NetStrings links the call to this tab.</p>` : ''}
      ${guessed ? `<p class="note">In Regular mode macOS doesn’t say which tab made a connection. ${esc(group.name)} is run by the company behind “${esc(group.guess.from)}”, so these are most likely it. Advanced mode can tell for sure.</p>` : ''}
      ${strands.map(strandRow).join('') || `<p class="note">${state.mode === 'regular' ? 'Turn on Advanced to see which strings belong to this tab.' : 'No strings right now. Use the tab to make new ones.'}</p>`}
      ${adsNote}
    </section>
    ${foot}`;
}

function strandView(id) {
  const s = state.byId.get(id);
  if (!s) return '<p class="lede muted">This conversation just ended.</p>';
  const geo = state.geo.get(s.remoteIp);
  const loc = s.live ? 'Many places at once' : s.scope === 'local' ? 'Inside your own network' : s.scope === 'carrier' ? 'Private or shared address, not a public server'
    : geo ? esc(geo) : `<button class="link" data-act="locate">${s.owner ? 'Find location' : 'Find owner and location'}</button><span class="muted small"> asks ipwho.is</span>`;
  const lockColor = PRIVACY[s.category];
  const facts = (rows) => `<dl class="facts">${rows.filter(Boolean).map(([k, v, raw]) => `<dt>${esc(k)}</dt><dd>${raw ? v : esc(v)}</dd>`).join('')}</dl>`;
  const proto = s.alpn.length ? s.alpn.map((a) => ALPN[a] || a).join(', ') : 'Not seen';
  return `
    ${head(str(colorOf('strand', id), 'tall'), s.app, title(s))}
    <div class="pills">${pill(s.category, CAT_WORD[s.category])}${s.system ? pill('vital', 'Part of macOS') : ''}</div>
    ${askCard('strand:' + id, explainStrand(s, state.mode))}
    ${liveBlock(id, s.rateIn, s.rateOut, `Since it started: ${fmtBytes(s.totalIn)} in, ${fmtBytes(s.totalOut)} out`)}
    <section class="sec"><h3>Server</h3>${facts([
      ['Company', s.owner || (s.live ? 'The people or services in the call' : 'Not known yet')], s.domain && ['Website', s.domain],
      s.hostname && s.hostname !== s.domain && ['Server name', s.hostname],
      ['Address', s.live ? 'Several, through one door' : s.remoteIp], ['Location', `<span data-geo>${loc}</span>`, true],
    ])}</section>
    <section class="sec"><h3>Privacy</h3>
      <div class="callout"><span style="color:${lockColor}">${LOCK}</span><p>${esc(s.security)}</p></div>
</section>
    ${s.mode !== 'advanced' && s.scope === 'internet' ? `<section class="sec"><h3>Real website name</h3><p class="note" style="margin-bottom:10px">Advanced mode shows the real name and which tab made this string.</p><button class="btn primary" data-act="advanced">Turn on Advanced</button></section>` : ''}
    ${s.mode === 'advanced' ? `<section class="sec"><h3>Seen in Advanced mode</h3>${facts([
      ['Announced name', s.sni || (s.http.length ? 'None, not encrypted' : 'Not seen yet')],
      ['Looked up as', s.dnsName || 'Not seen yet'], ['Web protocol', proto],
      s.ech && ['Hidden name', 'Uses Encrypted Client Hello'],
    ])}
      ${s.http.map((h) => `<pre class="code">${esc(h.method)} ${esc(h.host)}${esc(h.path)}</pre><p class="note">Sent without encryption. Anyone on your network could read this.</p>`).join('')}
      ${s.sni ? '' : '<p class="note">Names appear when a connection starts, so older strings may not have them.</p>'}
    </section>` : ''}
    <details class="more"><summary>Technical</summary>${facts([
      ...s.ports.map((p) => [`Port ${p.port} ${p.proto.toUpperCase()}`, p.meaning]),
      ['Process', s.rawNames.join(', ') || 'Unknown'], ['Process ID', s.pids.join(', ') || 'Unknown'], ['How we know', s.encWhy],
      s.users.length && ['Runs as', s.users.join(', ')], ['First seen', live('s:' + id + ':ago', ago(s.firstSeen)), true],
      ...s.connections.slice(0, 8).map((c) => [`${c.proto.toUpperCase()} ${c.localPort} to ${c.remotePort}`, c.state || 'Active']),
    ])}</details>
    ${strandFoot(s)}`;
}

function strandFoot(s) {
  if (s.vital) return keepNote(s.app, s.vitalWhy);
  const app = state.tree.get(s.app);
  const g = app && app.groups.find((x) => x.name === s.group);
  const main = g && g.tabs.length
    ? `<button class="btn danger full" data-close="${esc(groupKey(s.app, g.name))}">Close ${esc(g.name)} ${g.tabs.length === 1 ? 'tab' : `tabs (${g.tabs.length})`}</button>`
    : app && app.canQuit ? `<button class="btn danger full" data-quit="${esc(s.app)}">Quit ${esc(s.app)}</button>` : '';
  return main ? `<div class="foot">${main}</div>` : '';
}

function drawSpark() {
  const cv = $('canvas[data-spark]', view); if (!cv) return;
  const key = cv.dataset.spark;
  const h = state.history.get(key) || [];
  const x = cv.getContext('2d'), W = cv.width, H = cv.height;
  x.clearRect(0, 0, W, H);
  const moved = h.some(([a, b]) => a + b >= 1);
  cv.hidden = !moved;
  if (h.length < 2 || !moved) return;
  // one line: how busy it has been over the last minute
  const f = (v) => Math.log10(1 + v);
  let max = 1; for (const [a, b] of h) max = Math.max(max, f(a + b));
  const span = Math.max(h.length - 1, 12);
  const px = (i) => W - ((h.length - 1 - i) / span) * W, py = (p) => H - 3 - (f(p[0] + p[1]) / max) * (H - 8);
  x.beginPath();
  h.forEach((p, i) => (i ? x.lineTo(px(i), py(p)) : x.moveTo(px(i), py(p))));
  x.strokeStyle = '#8cc4e8'; x.lineWidth = 2.5; x.lineJoin = 'round'; x.stroke();
  x.lineTo(W, H); x.lineTo(px(0), H); x.closePath();
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(140,196,232,.16)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fill();
}

trail.addEventListener('click', (e) => {
  const b = e.target.closest('[data-nav]'); if (!b) return;
  const i = Number(b.dataset.nav);
  if (i < state.path.length) go(state.path.slice(0, i), 'back');
});

view.addEventListener('click', async (e) => {
  const q = e.target.closest('[data-quit]'); if (q) return confirmQuit(q.dataset.quit);
  const cl = e.target.closest('[data-close]'); if (cl) return confirmClose(cl.dataset.close);
  const one = e.target.closest('[data-closeone]'); if (one) return confirmClose(one.dataset.closeone, { w: one.dataset.w, t: Number(one.dataset.t) });
  const rs = e.target.closest('[data-restore]');
  if (rs) { rs.disabled = true; const r = await api.restore(rs.dataset.restore); toast(r.ok ? 'Reconnected. Apps can reach that server again.' : `Could not reconnect. ${r.error || ''}`, { details: r.details, tone: r.ok ? 'ok' : 'bad' }); return; }
  const ex = e.target.closest('[data-ext]'); if (ex) { const r = await api.openExtensions({ browser: ex.dataset.ext }); if (!r.ok) toast(r.error || 'Could not open the extensions page.', { tone: 'bad' }); return; }
  const act = e.target.closest('[data-act]')?.dataset.act;
  const top = state.path.at(-1);
  const s = top && top.type === 'strand' ? state.byId.get(top.id) : null;
  if (act === 'advanced') return requestAdvanced();
  if (act === 'privacy') return setColorMode('privacy');
  if (act === 'locate' && s) {
    const cell = $('[data-geo]', view); cell.textContent = 'Looking up…';
    const g = await api.locate(s.remoteIp);
    const text = g.ok ? `${g.flag ? g.flag + ' ' : ''}${[g.city, g.region, g.country].filter(Boolean).join(', ')}${g.org ? `, ${g.org}` : ''}` : g.error;
    if (g.ok) state.geo.set(s.remoteIp, text);
    cell.textContent = text; return;
  }
  if (e.target.closest('button, a, summary, details .facts')) return;
  const row = e.target.closest('[data-node]');
  if (row) go(pathTo({ type: row.dataset.node, id: row.dataset.id }));
});

view.addEventListener('mouseover', (e) => {
  const row = e.target.closest('[data-node]');
  scene.hover = row ? { type: row.dataset.node, id: row.dataset.id } : null;
});
panel.addEventListener('mouseenter', () => { ui.hovering = true; });
panel.addEventListener('mouseleave', () => {
  ui.hovering = false; scene.hover = state.hover;
  if (ui.pending) { ui.pending = false; renderPanel(); }
});

function setPanel(open) {
  // the panel pops up when you click something, and slides away when you're done
  document.body.classList.toggle('panel-open', open);
  $('#panel-btn').classList.toggle('on', open && !state.path.length);
  scene.setPanelOpen(open);
  if (!open) { state.path = []; scene.selected = null; renderPanel({ force: true }); }
}
const isOpen = () => document.body.classList.contains('panel-open');
$('#panel-close').addEventListener('click', () => setPanel(false));
$('#panel-btn').addEventListener('click', () => (isOpen() && !state.path.length ? setPanel(false) : go([], state.path.length ? 'back' : 'in')));

// ---------- top bar ----------

function renderLegend() {
  // only needed when color means privacy; in app colors, the panel already shows each app's color
  const el = $('#legend');
  el.hidden = state.colorMode !== 'privacy';
  const items = Object.entries(PRIVACY).map(([k, c]) => `<li>${str(c)}<span>${CAT_WORD[k]}</span></li>`).join('');
  const html = `<h4>Colors mean</h4><ul>${items}</ul>`;
  if (html !== el._html) { el.innerHTML = html; el._html = html; }
}

const bright = $('#brightness');
function setBright(v) { scene.setBrightness(v); bright.style.setProperty('--p', `${((v - bright.min) / (bright.max - bright.min)) * 100}%`); }
try { const saved = parseFloat(localStorage.getItem('ns-brightness')); if (saved) bright.value = saved; } catch {}
setBright(parseFloat(bright.value));
bright.addEventListener('input', () => { setBright(parseFloat(bright.value)); try { localStorage.setItem('ns-brightness', bright.value); } catch {} });

const colorEl = $('.color');
function setColorMode(mode) {
  state.colorMode = mode;
  scene.setColorMode(mode);
  colorEl.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color === mode)));
  if (state.data) { renderLegend(); renderPanel({ force: true }); if (state.hover) renderTooltip(); }
}
colorEl.addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) setColorMode(b.dataset.color); });

// ---------- hover card ----------

const tt = $('#tooltip');
const mouse = { x: -999, y: -999, tx: -999, ty: -999, down: null };

function renderTooltip() {
  const h = state.hover; if (!h) return;
  let html = '';
  const card = (mark, sub, name, text, left, right) => `<div class="tt-head">${mark}<div class="names"><div class="app">${esc(sub)}</div><div class="t">${esc(name)}</div></div></div>
    <p class="tt-text">${esc(text)}</p><div class="tt-foot">${left}<span class="r">${rowRate(right[0] + right[1])}</span></div>`;
  if (h.type === 'strand') {
    const s = state.byId.get(h.id); if (!s) return;
    html = card(iconHtml(s.app, 'sm'), s.app, title(s), s.sentence, pill(s.category, CAT_WORD[s.category]), [s.rateIn, s.rateOut]);
  } else if (h.type === 'group') {
    const { app, group } = findGroup(h.id); if (!group) return;
    html = card(iconHtml(app.name, 'sm'), app.name, group.name, `${group.what}${group.tabs.length ? ` ${plural(group.tabs.length, 'open tab')}.` : ''}`, `<span>${plural(group.strands.length, 'string')}</span>`, [group.rateIn, group.rateOut]);
  } else if (h.type === 'app') {
    const a = state.data.apps.find((x) => x.name === h.id); if (!a) return;
    html = card(iconHtml(a.name, 'sm'), a.system ? 'Part of macOS' : 'App', a.name, `Talking to ${plural(a.strands, 'server')} right now.`, '<span>Click to open</span>', [a.rateIn, a.rateOut]);
  } else {
    const t = state.data.totals;
    html = card(str(CORE_COLOR), 'Your computer', 'This Mac', `${plural(t.apps, 'app')} holding ${plural(t.conns, 'connection')} with ${plural(t.strands, 'server')}.`, '<span>Click for the overview</span>', [t.in, t.out]);
  }
  if (html !== tt._html) {
    tt.innerHTML = html; tt._html = html;
    tt._w = tt.offsetWidth || 330; tt._h = tt.offsetHeight || 110; // measured once per change, never per frame
  }
}

function setHover(target) {
  const same = (a, b) => a && b && a.type === b.type && a.id === b.id;
  if (same(target, state.hover) || (!target && !state.hover)) return;
  state.hover = target; scene.hover = target;
  if (target) { renderTooltip(); tt.classList.add('on'); $('#hint').classList.add('gone'); }
  else tt.classList.remove('on');
}

(function follow() {
  if (mouse.pending) { mouse.pending = false; setHover(scene.userDragging ? null : scene.pick(mouse.x, mouse.y)); }
  const w = tt._w || 330, h = tt._h || 110;
  let x = mouse.x + 18, y = mouse.y + 16;
  if (x + w > innerWidth - 10) x = mouse.x - w - 18;
  if (y + h > innerHeight - 10) y = mouse.y - h - 16;
  if (mouse.tx < -900) { mouse.tx = x; mouse.ty = y; }
  mouse.tx += (x - mouse.tx) * 0.25; mouse.ty += (y - mouse.ty) * 0.25;
  if (state.hover || mouse.moving) {
    const tr = `translate3d(${mouse.tx.toFixed(1)}px, ${mouse.ty.toFixed(1)}px, 0)`;
    if (tr !== tt._tr) { tt.style.transform = tr; tt._tr = tr; }
  }
  mouse.moving = Math.abs(x - mouse.tx) > 0.3 || Math.abs(y - mouse.ty) > 0.3;
  requestAnimationFrame(follow);
})();

const canvas = $('#scene');
canvas.addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.pending = true; mouse.moving = true; });
canvas.addEventListener('pointerleave', () => { mouse.pending = false; setHover(null); });
canvas.addEventListener('pointerdown', (e) => { mouse.down = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointerup', (e) => {
  const d = mouse.down; mouse.down = null;
  if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
  const hit = scene.pick(e.clientX, e.clientY);
  // an orb or string pops the panel open on it; empty space puts it away
  if (hit) go(pathTo(hit)); else setPanel(false);
});

// ---------- quitting apps and closing tabs (what "cut" means) ----------

async function confirmQuit(name) {
  const a = state.tree.get(name);
  if (!a || a.vital) return;
  const r0 = await ask({ icon: state.icons[name], color: appColor(name), titleText: `Quit ${name}?`,
    html: `<p>${esc(name)} will close and its ${plural(a.strands, 'string')} will be cut. Anything unsaved in ${esc(name)} may be lost.</p>`,
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'quit', label: `Quit ${name}`, danger: true }] });
  if (r0 !== 'quit') return;
  scene.cutApp(name); setPanel(false);
  const r = await api.quit({ app: name });
  if (r.ok) toast(`Quit ${name}. Its strings are cut.`);
  else { scene.cutApp(name, false); toast(`Could not quit ${name}. ${r.error || ''}`, { tone: 'bad' }); }
}

async function confirmClose(key, only) {
  const { app, group } = findGroup(key);
  if (!group || app.vital) return;
  const tabs = only ? group.tabs.filter((t) => t.t === only.t && String(t.w) === String(only.w)) : group.tabs;
  if (!tabs.length) return;
  const one = tabs.length === 1;
  const r0 = await ask({ icon: state.icons[app.name], color: appColor(app.name), titleText: one ? `Close the ${group.name} tab?` : `Close ${tabs.length} ${group.name} tabs?`,
    html: `<ul>${tabs.map((t) => `<li>${esc(t.title || t.host)}</li>`).join('')}</ul><p>${esc(app.name)} keeps running. You can open ${one ? 'it' : 'them'} again anytime.</p>`,
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'close', label: one ? 'Close tab' : 'Close tabs', danger: true }] });
  if (r0 !== 'close') return;
  if (!only || group.tabs.length === 1) scene.cutGroup(key);
  const r = await api.closeTabs({ browser: app.name, tabs: tabs.map((t) => ({ w: t.w, t: t.t })) });
  if (r.ok) { toast(`Closed ${one ? 'the tab' : `${tabs.length} tabs`}. Its strings fade as they end.`); if (state.path.length) go([{ type: 'app', id: app.name }], 'back'); }
  else { scene.cutGroup(key, false); toast(`Could not close it. ${r.error || ''}`, { tone: 'bad' }); }
}

// ---------- modes ----------

const modeEl = $('.mode');
function setModeUi(mode) {
  state.mode = mode;
  modeEl.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
  if (state.data) renderPanel({ force: true });
}

async function requestAdvanced() {
  const a = await ask({
    color: 'var(--lav)', titleText: 'Turn on Advanced mode?',
    html: `<p>macOS only lets an administrator watch the network directly, so it will ask for your Mac password once.</p>
      <div class="cols">
        <div><h4>What you get</h4><ul><li>macOS services and every app</li><li>Real website names</li><li>Proof that encryption started</li><li>Anything sent in the open</li><li>Strings sorted by website and tab</li></ul></div>
        <div><h4>What it never does</h4><ul><li>Save your traffic</li><li>Upload anything</li><li>Keep running after you quit</li><li>Touch Apple services</li></ul></div>
      </div>`,
    actions: [{ id: 'cancel', label: 'Not now' }, { id: 'go', label: 'Continue', primary: true }],
  });
  if (a !== 'go') return;
  modeEl.classList.add('busy');
  const r = await api.setMode('advanced');
  modeEl.classList.remove('busy');
  if (r.ok) { setModeUi('advanced'); toast('Advanced mode is on. New strings show their real names.'); }
  else if (r.cancelled) toast('Advanced mode stays off because the password window was closed.', { tone: 'warn' });
  else {
    setModeUi('regular');
    await ask({ color: 'var(--danger)', titleText: 'Advanced mode could not start', html: `<p>${esc(r.error || 'Something went wrong.')}</p>${r.details ? `<pre>${esc(r.details)}</pre>` : ''}<p class="small">If this keeps happening, send these details to the developer.</p>`, actions: [{ id: 'ok', label: 'OK', primary: true }] });
  }
}

modeEl.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b || b.dataset.mode === state.mode || modeEl.classList.contains('busy')) return;
  if (b.dataset.mode === 'advanced') return requestAdvanced();
  await api.setMode('regular');
  setModeUi('regular');
  toast('Back to Regular. Advanced mode is fully off.');
});

// ---------- help ----------

const help = $('#help');
function showHelp(id = 'look') {
  help.hidden = false;
  $('#help-nav').innerHTML = HELP.map((h) => `<button data-h="${h.id}" aria-current="${h.id === id}">${str(h.color, 'short')}${esc(h.title)}</button>`).join('');
  const main = $('#help-body');
  main.innerHTML = HELP.find((h) => h.id === id).html;
  main.scrollTop = 0; main.style.animation = 'none'; void main.offsetWidth; main.style.animation = '';
}
$('#help-nav').addEventListener('click', (e) => { const b = e.target.closest('[data-h]'); if (b) showHelp(b.dataset.h); });
$('#help-btn').addEventListener('click', () => showHelp());
$('#help-close').addEventListener('click', () => (help.hidden = true));
help.addEventListener('click', (e) => { if (e.target === help) help.hidden = true; });

addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!modal.hidden) return closeDialog('cancel');
    if (!help.hidden) return (help.hidden = true);
    if (state.path.length) go(state.path.slice(0, -1), 'back');
    else if (isOpen()) setPanel(false);
  }
  if (e.key === '?' && !e.metaKey && modal.hidden) help.hidden ? showHelp() : (help.hidden = true);
});

setTimeout(() => $('#hint').classList.add('gone'), 12000);
