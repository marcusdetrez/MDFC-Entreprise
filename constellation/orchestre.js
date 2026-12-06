// Transforme les onglets du classeur de l'orchestrateur en constellation :
// bulles (groupes > projets > tâches, routines), décisions en attente et ordre conseillé.
'use strict';

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const DAY = 864e5;

function table(rows) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const head = rows[0].map(x => String(x).trim());
  return rows.slice(1)
    .filter(r => r.some(c => String(c ?? '').trim()))
    .map(r => Object.fromEntries(head.map((k, i) => [k, String(r[i] ?? '').trim()])));
}
const parseDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; };
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayDiff = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / DAY);

function statusClass(statut) {
  const s = norm(statut);
  if (/archiv|termin|annul/.test(s)) return 'done';
  if (/attente marcus/.test(s)) return 'waitme';
  if (/attente/.test(s)) return 'waitthird';
  if (/programm/.test(s)) return 'scheduled';
  if (/report/.test(s)) return 'postponed';
  if (/en cours/.test(s)) return 'doing';
  return 'todo';
}
const priority = p => { const m = /^P([0-3])$/i.exec(p); if (m) return +m[1]; return /haute|urgent/i.test(p) ? 1 : 2; };
const groupTitle = g => (g.length <= 4 || /[\/×]/.test(g)) ? g : g.charAt(0) + g.slice(1).toLowerCase();

// ---------- Fuseaux et cron ----------
function tzOffset(tz, date) { // minutes à ajouter à l'UTC pour obtenir l'heure locale du fuseau
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(date).filter(x => x.type !== 'literal').map(x => [x.type, +x.value]));
  return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(date.getTime() / 60000) * 60000) / 60000;
}
function zonedToDate(tz, y, mo, d, h, mi) {
  const guess = new Date(Date.UTC(y, mo - 1, d, h, mi));
  const first = new Date(guess.getTime() - tzOffset(tz, guess) * 60000);
  return new Date(guess.getTime() - tzOffset(tz, first) * 60000);
}
function parseCron(expr) {
  let tz = 'Europe/Paris', s = String(expr || '').trim();
  const m = /^CRON_TZ=(\S+)\s+(.*)$/.exec(s); if (m) { tz = m[1]; s = m[2]; }
  const f = s.split(/\s+/); if (f.length !== 5) return null;
  const set = (field, lo, hi) => {
    if (field === '*') return null;
    const out = new Set();
    for (const part of field.split(',')) {
      const r = /^(\d+)(?:-(\d+))?$/.exec(part); if (!r) return undefined;
      for (let i = +r[1]; i <= +(r[2] ?? r[1]); i++) if (i >= lo && i <= hi) out.add(i);
    }
    return out;
  };
  const min = set(f[0], 0, 59), hour = set(f[1], 0, 23), dow = set(f[4], 0, 7);
  if (!min || !hour || dow === undefined || f[2] !== '*' || f[3] !== '*') return null;
  if (dow && dow.has(7)) dow.add(0);
  return { tz, min: [...min], hour: [...hour], dow };
}
// Occurrences du cron entre from et to (bornes en jours autour de « now »).
function cronOccurrences(cron, now, daysBack, daysAhead) {
  const out = [];
  for (let i = -daysBack - 1; i <= daysAhead + 1; i++) {
    const ref = new Date(now.getTime() + i * DAY);
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: cron.tz, year: 'numeric', month: 'numeric', day: 'numeric' })
      .formatToParts(ref).filter(x => x.type !== 'literal').map(x => [x.type, +x.value]));
    const wd = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    if (cron.dow && !cron.dow.has(wd)) continue;
    for (const h of cron.hour) for (const mi of cron.min) out.push(zonedToDate(cron.tz, p.year, p.month, p.day, h, mi));
  }
  return [...new Set(out.map(d => d.getTime()))].sort((a, b) => a - b).map(t => new Date(t));
}

// ---------- Construction ----------
function keywordsOf(title) {
  return String(title).split(/[\/×:—()]| et /).map(s => norm(s.trim())).filter(s => s.length >= 4);
}
const hasWord = (text, kw) => {
  const i = text.indexOf(kw); if (i < 0) return false;
  const a = text[i - 1], b = text[i + kw.length];
  return !(a && /[a-z0-9]/.test(a)) && !(b && /[a-z0-9]/.test(b));
};

function build(tabs, opts = {}) {
  const now = opts.now || new Date();
  const overlay = opts.overlay || {};
  const events = (opts.events || []).map(e => ({ ...e }));
  const tasks = table(tabs.TACHES_ORCHESTRE).filter(t => t.ID && t.tache);
  const runs = table(tabs.LEAN_V2);
  const registry = table(tabs.REGISTRE_TACHES);
  const daily = table(tabs.LISTE_DU_JOUR);

  const nodes = [{ id: 'moi', parent: null, kind: 'centre', title: 'Marcus', description: 'Chaque grande bulle est un groupe de l’orchestrateur, chaque petite bulle une tâche.' }];
  const groups = new Map(), themes = new Map();
  const group = g => {
    const id = 'g-' + slug(g);
    if (!groups.has(id)) { const n = { id, parent: 'moi', kind: 'domaine', title: groupTitle(g), active: 0, total: 0 }; groups.set(id, n); nodes.push(n); }
    return groups.get(id);
  };
  const theme = (g, p) => {
    const G = group(g), id = 't-' + slug(g) + '--' + slug(p);
    if (!themes.has(id)) { const n = { id, parent: G.id, kind: 'theme', title: p, keywords: keywordsOf(p), active: 0, total: 0 }; themes.set(id, n); nodes.push(n); }
    return themes.get(id);
  };

  // Agenda : chaque événement s'accroche au projet dont le nom apparaît dans son intitulé.
  const projectList = () => [...themes.values()];
  const actions = [];
  for (const t of tasks) {
    const T = theme(t.groupe || 'Divers', t.projet || 'Sans projet');
    const cls = statusClass(t.statut), prio = priority(t.priorite);
    const due = parseDay(t.date_limite), moved = parseDay(t.maj_le);
    const owner = t.proprietaire || '';
    const n = {
      id: t.ID, parent: T.id, kind: 'action', title: t.tache,
      statut: t.statut, cls, prio, owner, mine: /marcus/i.test(owner),
      due: due ? t.date_limite.slice(0, 10) : '', next: t.prochaine_action, blocage: t.blocage,
      timeline: t.derniere_activite ? t.derniere_activite.split(/\s+\|\s+/) : [],
      preuve: t.preuve, document: t.document, source: t.source, confirmation: t.confirmation, maj: t.maj_le,
      groupe: t.groupe, projet: t.projet,
    };
    const def = `Traite la tâche ${t.ID} du classeur TACHES_ORCHESTRE (${t.groupe} › ${t.projet}) : « ${t.tache} ».`
      + (t.prochaine_action ? ` Prochaine action prévue : ${t.prochaine_action}` : '')
      + (t.blocage ? ` Blocage connu : ${t.blocage}.` : '')
      + ' Ne publie, n’envoie et ne dépense rien sans ma validation. Quand c’est fait, mets à jour la ligne de la tâche et le journal.';
    n.command = overlay[n.id]?.command ?? def;
    n.values = overlay[n.id]?.values || {};
    T.total++; groups.get(T.parent).total++;
    if (cls !== 'done') { T.active++; groups.get(T.parent).active++; }
    n._due = due; n._moved = moved;
    nodes.push(n); actions.push(n);
  }

  for (const ev of events) {
    const s = norm(ev.summary);
    const hit = projectList().filter(p => p.keywords.some(k => hasWord(s, k))).sort((a, b) => b.active - a.active)[0];
    ev.node = hit ? hit.id : null;
  }
  const isToday = ev => dayDiff(new Date(ev.start), now) === 0;
  const todayThemes = new Set(events.filter(e => e.node && isToday(e)).map(e => e.node));

  // ---------- Ordre conseillé ----------
  for (const n of actions) {
    if (n.cls === 'done') { delete n._due; delete n._moved; continue; }
    let score = [100, 60, 30, 10][n.prio];
    const why = [];
    if (n.prio === 0) why.push('priorité P0');
    if (n._due) {
      const d = dayDiff(n._due, now);
      if (d < 0) { score += 50 + Math.min(40, -d * 3); why.push(`en retard de ${-d} j`); n.late = true; }
      else if (d === 0) { score += 45; why.push('échéance aujourd’hui'); n.soon = true; }
      else if (d <= 3) { score += 30; why.push(`échéance dans ${d} j`); n.soon = true; }
      else if (d <= 7) { score += 15; why.push(`échéance dans ${d} j`); }
    }
    const idle = n._moved ? dayDiff(now, n._moved) : null;
    if (n.cls === 'waitme') { score += 35; why.push('attend ta décision'); }
    else if (n.cls === 'doing') score += 10;
    else if (n.cls === 'scheduled') { if (!n.soon && !n.late) score -= 20; }
    else if (n.cls === 'postponed') score -= 10;
    else if (n.cls === 'waitthird') {
      if (idle !== null && idle >= 7) { score -= 5; why.push(`à relancer : sans réponse depuis ${idle} j`); n.relance = true; }
      else { score -= 40; why.push('en attente d’un tiers'); }
    }
    if (n.cls !== 'waitthird' && idle !== null && idle >= 10) { score += 10; why.push(`sans mouvement depuis ${idle} j`); }
    if (n.mine) score += 15;
    else if (/claude|chatgpt/i.test(n.owner)) { score -= 15; n.delegable = true; why.push('délégable à l’agent'); }
    if (n.blocage) { score -= 15; why.push('bloquée'); }
    if (todayThemes.has(n.parent)) { score += 20; why.push('créneau à l’agenda aujourd’hui'); }
    n.score = Math.round(score); n.reasons = why;
    delete n._due; delete n._moved;
  }
  const ranked = actions.filter(n => n.cls !== 'done').sort((a, b) => b.score - a.score || a.prio - b.prio);
  ranked.slice(0, 12).forEach((n, i) => { n.rank = i + 1; });
  const suggestions = ranked.slice(0, 12).map(n => ({ id: n.id, rank: n.rank, score: n.score, reasons: n.reasons }));

  // ---------- Routines et workflows ----------
  const runDate = r => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(r.date_paris || ''); return m ? zonedToDate('Europe/Paris', +m[1], +m[2], +m[3], +m[4], +m[5]) : parseDay(r.date_paris); };
  const routines = [];
  if (registry.length) {
    nodes.push({ id: 'routines', parent: 'moi', kind: 'domaine', title: 'Routines', active: 0, total: 0, description: 'Les routines planifiées et les workflows sur commande de l’orchestrateur.' });
    for (const r of registry) {
      if (!r.id_lean) continue;
      const id = 'r-' + slug(r.id_lean);
      const workflow = /sur commande/i.test(r.calendrier_Europe_Paris + r.trigger_id);
      const active = /^(ACTIV|PR[EÊ]T)/i.test(r.etat);
      const mine = runs.filter(x => x.routine === r.id_lean).map(x => ({ ...x, at: runDate(x) })).filter(x => x.at).sort((a, b) => b.at - a.at);
      const cron = !workflow && parseCron(r.cron);
      const n = {
        id, parent: 'routines', kind: 'routine', title: r.nom_dans_Claude.replace(/^LEAN-/, '').replace(/^Workflow\s+/, ''),
        routineId: r.id_lean, workflow, enabled: active, etat: r.etat, calendrier: r.calendrier_Europe_Paris, notes: r.notes,
        cls: active ? 'doing' : 'done',
        runs: mine.slice(0, 10).map(x => ({ at: x.at.toISOString(), type: x.type, resultat: x.resultat, actions: x.actions, notes: x.notes, preuve: x.preuve_url })),
      };
      const trig = /trig_[A-Za-z0-9]+/.exec(r.trigger_id || '');
      if (trig) n.url = 'https://claude.ai/code/routines/' + trig[0];
      if (workflow) {
        const parts = r.nom_dans_Claude.replace(/^Workflow\s+/, '').split(/\s*\|\s*/);
        const def = [parts[0], ...parts.slice(1).map(p => `{${p}}`)].join(' | ');
        n.command = overlay[id]?.command ?? def; n.values = overlay[id]?.values || {};
      }
      if (cron && active) {
        const occ = cronOccurrences(cron, now, 8, 8);
        const next = occ.find(d => d > now), prev = [...occ].reverse().find(d => d <= now);
        if (next) n.nextRun = next.toISOString();
        const last = mine[0];
        if (prev && now - prev > 45 * 60000 && (!last || last.at < prev - 30 * 60000)) { n.alert = `n’a pas tourné comme prévu le ${prev.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}`; n.late = true; }
        else if (last && !/^OK/i.test(last.resultat)) { n.alert = `dernier passage : ${last.resultat}`; n.late = true; }
      }
      if (active) nodes.find(x => x.id === 'routines').active++;
      nodes.find(x => x.id === 'routines').total++;
      nodes.push(n); routines.push(n);
    }
  }

  // ---------- Décisions : la liste du jour la plus récente ----------
  const lastDay = daily.map(d => d.date).filter(Boolean).sort().pop();
  const decisions = daily.filter(d => d.date === lastDay && !/^(true|vrai|oui)$/i.test(d.OK) && !/fait|trait|envoy|annul|clos|termin|ex[ée]cut/i.test(d.statut))
    .map(d => {
      const e = norm(d.entite);
      const hit = e.length >= 3 && (projectList().filter(p => norm(p.title).includes(e)).sort((a, b) => b.active - a.active)[0] || [...groups.values()].find(g => norm(g.title) === e));
      return { id: d.item_id, date: d.date, type: d.type, entite: d.entite, resume: d.resume, action: d.action_par_defaut, statut: d.statut, node: hit ? hit.id : null };
    });
  for (const d of decisions) if (d.node) { const n = nodes.find(x => x.id === d.node); n.decisions = (n.decisions || 0) + 1; }

  const journal = runs.map(x => ({ ...x, at: runDate(x) })).filter(x => x.at).sort((a, b) => b.at - a.at).slice(0, 40)
    .map(x => ({ at: x.at.toISOString(), routine: x.routine, type: x.type, resultat: x.resultat, actions: x.actions }));

  return {
    configured: true, nodes, suggestions, decisions, decisionsDate: lastDay || '', events, journal,
    stats: { tasks: actions.length, active: ranked.length, late: ranked.filter(n => n.late).length, waitme: ranked.filter(n => n.cls === 'waitme').length },
  };
}

module.exports = { build, parseCron, cronOccurrences, statusClass };
