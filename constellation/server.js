#!/usr/bin/env node
// Constellation — serveur local (aucune dépendance, Node 18+).
// Sert l'interface, enregistre les bulles, lance les agents et lit l'agenda (ICS).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DIR = __dirname;
const DATA = path.join(DIR, 'constellation.json');
const CONFIG = path.join(DIR, 'config.local.json');
const PORT = Number(process.env.PORT) || 4317;

const DEFAULT_CONFIG = {
  // Commande lancée pour chaque bulle. {prompt} est remplacé par la commande de la bulle.
  launcher: ['claude', '-p', '{prompt}'],
  // Dossier dans lequel l'agent travaille (vide = dossier personnel).
  cwd: '',
  // Adresse secrète iCal de l'agenda (Google Agenda > Paramètres > Adresse secrète au format iCal).
  icsUrl: '',
  // Adresse de l'application Web Apps Script du classeur de l'orchestrateur (avec ?token=…).
  orchestreUrl: '',
};

function readConfig() {
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG, 'utf8')) }; }
  catch { return { ...DEFAULT_CONFIG }; }
}
function readData() { return JSON.parse(fs.readFileSync(DATA, 'utf8')); }
function writeJson(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// ---------- Orchestrateur (classeur Google) ----------
const orchestre = require('./orchestre.js');
const OVERLAY = path.join(DIR, 'overlay.local.json');
const ORCH_FILE = path.join(DIR, 'orchestre.local.json');
const readOverlay = () => { try { return JSON.parse(fs.readFileSync(OVERLAY, 'utf8')); } catch { return {}; } };
let orchCache = { at: 0, url: '', tabs: null };
let orchNodes = null; // dernières bulles construites, pour le lancement des agents
async function getOrchestre() {
  const { orchestreUrl } = readConfig();
  let tabs = null;
  if (orchestreUrl) {
    if (orchCache.url !== orchestreUrl || Date.now() - orchCache.at > 120000) {
      const res = await fetch(orchestreUrl, { redirect: 'follow' });
      const text = await res.text();
      let json; try { json = JSON.parse(text); } catch { throw new Error('Le classeur n’a pas répondu en JSON : vérifie le déploiement Apps Script (accès « tout le monde »).'); }
      if (json.error) throw new Error('Classeur : ' + json.error);
      orchCache = { at: Date.now(), url: orchestreUrl, tabs: json };
    }
    tabs = orchCache.tabs;
  } else if (fs.existsSync(ORCH_FILE)) tabs = JSON.parse(fs.readFileSync(ORCH_FILE, 'utf8'));
  if (!tabs) { orchNodes = null; return { configured: false }; }
  let events = [], agenda = { configured: false };
  try { agenda = await getAgenda(); events = agenda.events; } catch (e) { agenda = { configured: true, error: String(e.message) }; }
  const out = orchestre.build(tabs, { events, overlay: readOverlay() });
  orchNodes = out.nodes;
  out.agenda = { configured: agenda.configured, error: agenda.error };
  return out;
}

// ---------- Agents ----------
const RUNS = path.join(DIR, 'runs.local.json');
let runs = []; // { runId, nodeId, title, prompt, status, started, ended, output, proc }
try {
  runs = JSON.parse(fs.readFileSync(RUNS, 'utf8'));
  runs.forEach(r => { if (r.status === 'running') { r.status = 'stopped'; r.ended = r.ended || r.started; } });
} catch { /* pas encore d'historique */ }
const persistRuns = () => { try { writeJson(RUNS, runs.map(publicRun)); } catch { /* l'historique reste en mémoire */ } };
const MAX_OUT = 60000;

function publicRun(r) {
  const { proc, ...rest } = r;
  return rest;
}

function fillPlaceholders(command, values) {
  return command.replace(/\{([^{}]+)\}/g, (m, key) => {
    const v = values && typeof values[key] === 'string' ? values[key].trim() : '';
    return v || m;
  });
}

function startRun(node, values) {
  const cfg = readConfig();
  const prompt = fillPlaceholders(node.command || '', values);
  const [cmd, ...args] = cfg.launcher.map(a => a.replace('{prompt}', prompt));
  const run = {
    runId: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    nodeId: node.id, title: node.title, prompt,
    status: 'running', started: Date.now(), ended: null, output: '',
  };
  const append = chunk => {
    run.output += chunk.toString();
    if (run.output.length > MAX_OUT) run.output = '…' + run.output.slice(-MAX_OUT);
  };
  try {
    const proc = spawn(cmd, args, {
      cwd: cfg.cwd || process.env.HOME || DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    run.proc = proc;
    proc.stdout.on('data', append);
    proc.stderr.on('data', append);
    proc.on('error', err => {
      run.status = 'error'; run.ended = Date.now();
      append(err.code === 'ENOENT'
        ? `Commande introuvable : « ${cmd} ». Vérifie le lanceur dans les réglages.`
        : String(err.message));
      persistRuns();
    });
    proc.on('close', code => {
      if (run.status !== 'running') return;
      run.status = code === 0 ? 'ok' : (run.stopped ? 'stopped' : 'error');
      run.ended = Date.now();
      persistRuns();
    });
  } catch (err) {
    run.status = 'error'; run.ended = Date.now(); append(String(err.message));
  }
  runs.push(run);
  if (runs.length > 300) runs.splice(0, runs.length - 300);
  persistRuns();
  return run;
}

// ---------- Agenda (ICS) ----------
function parseIcsDate(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (h === undefined) return { date: new Date(+y, mo - 1, +d), allDay: true };
  const date = z
    ? new Date(Date.UTC(+y, mo - 1, +d, +h, +mi, +(s || 0)))
    : new Date(+y, mo - 1, +d, +h, +mi, +(s || 0)); // heure locale du Mac
  return { date, allDay: false };
}
const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function parseIcs(text, from, to) {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const raw = []; let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { exdates: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur) raw.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';');
    const value = line.slice(i + 1);
    const text = () => value.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
    if (name === 'SUMMARY') cur.summary = text();
    else if (name === 'DESCRIPTION') cur.description = text();
    else if (name === 'LOCATION') cur.location = text();
    else if (name === 'UID') cur.uid = value;
    else if (name === 'STATUS') cur.status = value;
    else if (name === 'DTSTART') cur.start = parseIcsDate(value, params);
    else if (name === 'DTEND') cur.end = parseIcsDate(value, params);
    else if (name === 'RRULE') cur.rrule = Object.fromEntries(value.split(';').map(p => p.split('=')));
    else if (name === 'RECURRENCE-ID') cur.recurrenceId = parseIcsDate(value, params);
    else if (name === 'EXDATE') value.split(',').forEach(v => { const p = parseIcsDate(v, params); if (p) cur.exdates.push(p.date); });
  }
  // Les occurrences modifiées remplacent celle de la série.
  const overridden = {};
  for (const e of raw) if (e.recurrenceId && e.uid) (overridden[e.uid] ||= new Set()).add(dayKey(e.recurrenceId.date));

  const out = [];
  const push = (e, start) => {
    const dur = e.end && e.start ? e.end.date - e.start.date : 0;
    out.push({
      summary: e.summary || '(sans titre)', description: e.description || '', location: e.location || '',
      start: start.toISOString(), end: new Date(+start + dur).toISOString(), allDay: e.start.allDay,
    });
  };
  for (const e of raw) {
    if (!e.start || e.status === 'CANCELLED') continue;
    const s = e.start.date;
    if (!e.rrule) { if (s >= from && s < to) push(e, s); continue; }
    const r = e.rrule, interval = Number(r.INTERVAL) || 1;
    const until = r.UNTIL ? parseIcsDate(r.UNTIL, [])?.date : null;
    const count = r.COUNT ? Number(r.COUNT) : Infinity;
    const byday = r.BYDAY ? r.BYDAY.split(',').map(x => x.replace(/^[+-]?\d+/, '')) : null;
    const ex = new Set(e.exdates.map(dayKey));
    const over = overridden[e.uid] || new Set();
    const s0 = startOfDay(s);
    const weekStart = d => { const x = startOfDay(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
    let n = 0;
    for (let i = 0, d = new Date(s); i < 4000 && d < to && n < count; i++, d = new Date(s.getFullYear(), s.getMonth(), s.getDate() + i, s.getHours(), s.getMinutes())) {
      if (until && d > until) break;
      const days = Math.round((startOfDay(d) - s0) / 864e5);
      let hit = false;
      if (r.FREQ === 'DAILY') hit = days % interval === 0 && (!byday || byday.includes(DAYS[d.getDay()]));
      else if (r.FREQ === 'WEEKLY') {
        const weeks = Math.round((weekStart(d) - weekStart(s)) / (7 * 864e5));
        hit = weeks % interval === 0 && (byday ? byday.includes(DAYS[d.getDay()]) : d.getDay() === s.getDay());
      } else if (r.FREQ === 'MONTHLY') {
        const months = (d.getFullYear() - s.getFullYear()) * 12 + d.getMonth() - s.getMonth();
        hit = d.getDate() === s.getDate() && months % interval === 0;
      } else if (r.FREQ === 'YEARLY') {
        hit = d.getDate() === s.getDate() && d.getMonth() === s.getMonth() && (d.getFullYear() - s.getFullYear()) % interval === 0;
      }
      if (!hit) continue;
      n++;
      if (d >= from && !ex.has(dayKey(d)) && !over.has(dayKey(d))) push(e, d);
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

let agendaCache = { at: 0, url: '', body: null };
async function getAgenda() {
  const { icsUrl } = readConfig();
  if (!icsUrl) return { configured: false, events: [] };
  if (agendaCache.url !== icsUrl || Date.now() - agendaCache.at > 120000) {
    const res = await fetch(icsUrl.replace(/^webcal:/, 'https:'));
    if (!res.ok) throw new Error(`Agenda inaccessible (HTTP ${res.status})`);
    agendaCache = { at: Date.now(), url: icsUrl, body: await res.text() };
  }
  const from = startOfDay(new Date());
  const to = new Date(+from + 15 * 864e5);
  return { configured: true, events: parseIcs(agendaCache.body, from, to) };
}

// ---------- HTTP ----------
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 5e6) reject(new Error('trop volumineux')); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  });
}

const server = http.createServer(async (req, res) => {
  // Seule cette machine, depuis cette page, peut parler au serveur.
  const allowedHosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
  if (!allowedHosts.includes(req.headers.host)) return send(res, 403, { error: 'hôte refusé' });
  if (req.method !== 'GET') {
    const origin = req.headers.origin;
    if (!origin || !allowedHosts.includes(origin.replace(/^http:\/\//, ''))) return send(res, 403, { error: 'origine refusée' });
  }
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'GET' && url.pathname === '/') return send(res, 200, fs.readFileSync(path.join(DIR, 'index.html')), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/api/data') return send(res, 200, readData());
    if (req.method === 'PUT' && url.pathname === '/api/data') {
      const body = await readBody(req);
      if (!Array.isArray(body.nodes)) return send(res, 400, { error: 'format invalide' });
      writeJson(DATA, body);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/config') return send(res, 200, readConfig());
    if (req.method === 'PUT' && url.pathname === '/api/config') {
      const b = await readBody(req), cfg = readConfig();
      if (typeof b.icsUrl === 'string') cfg.icsUrl = b.icsUrl.trim();
      if (typeof b.cwd === 'string') cfg.cwd = b.cwd.trim();
      if (typeof b.orchestreUrl === 'string') cfg.orchestreUrl = b.orchestreUrl.trim();
      if (Array.isArray(b.launcher) && b.launcher.length && b.launcher.every(x => typeof x === 'string')) cfg.launcher = b.launcher;
      writeJson(CONFIG, cfg);
      agendaCache.at = 0; orchCache.at = 0;
      return send(res, 200, cfg);
    }
    if (req.method === 'GET' && url.pathname === '/api/runs') return send(res, 200, runs.map(publicRun));
    if (req.method === 'POST' && url.pathname === '/api/trigger') {
      const b = await readBody(req);
      const node = (orchNodes || readData().nodes).find(n => n.id === b.id);
      if (!node) return send(res, 404, { error: 'bulle introuvable' });
      if (!(node.command || '').trim()) return send(res, 400, { error: 'cette bulle n’a pas de commande' });
      return send(res, 200, publicRun(startRun(node, b.values)));
    }
    if (req.method === 'POST' && url.pathname === '/api/stop') {
      const b = await readBody(req);
      const run = runs.find(r => r.runId === b.runId);
      if (run && run.status === 'running' && run.proc) { run.stopped = true; run.proc.kill(); }
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/orchestre') {
      if (url.searchParams.get('frais')) orchCache.at = 0;
      try { return send(res, 200, await getOrchestre()); }
      catch (e) { return send(res, 200, { configured: true, error: String(e.message), nodes: [] }); }
    }
    if (req.method === 'PUT' && url.pathname === '/api/overlay') {
      const b = await readBody(req), all = readOverlay();
      if (typeof b.id !== 'string') return send(res, 400, { error: 'format invalide' });
      all[b.id] = { ...all[b.id], ...(typeof b.command === 'string' ? { command: b.command } : {}), ...(b.values && typeof b.values === 'object' ? { values: b.values } : {}) };
      if (b.reset) delete all[b.id].command;
      writeJson(OVERLAY, all);
      const n = orchNodes && orchNodes.find(x => x.id === b.id);
      if (n) { if (typeof b.command === 'string') n.command = b.command; if (b.values) n.values = b.values; }
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/agenda') {
      try { return send(res, 200, await getAgenda()); }
      catch (e) { return send(res, 200, { configured: true, events: [], error: String(e.message) }); }
    }
    send(res, 404, { error: 'introuvable' });
  } catch (e) {
    send(res, 500, { error: String(e.message) });
  }
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => console.log(`Constellation : http://localhost:${PORT}`));
}
module.exports = { parseIcs, fillPlaceholders };
