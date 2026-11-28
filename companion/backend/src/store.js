import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './config.js';

const FILE = path.join(cfg.dataDir, 'library.json');
let items = [];
try { items = JSON.parse(fs.readFileSync(FILE, 'utf8')).items || []; } catch { items = []; }

function persist() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ items }));
  fs.renameSync(tmp, FILE);
}

export const store = {
  all: () => items,
  get: (id) => items.find(i => i.id === id) || null,
  upsert(item) {
    const i = items.findIndex(x => x.id === item.id);
    if (i >= 0) items[i] = item; else items.unshift(item);
    persist();
    return item;
  },
  remove(id) {
    const n = items.length;
    items = items.filter(i => i.id !== id);
    if (items.length !== n) persist();
    return items.length !== n;
  },
  /** Merge items coming from a client (sync). Newer updatedAt wins. */
  merge(list) {
    let changed = 0;
    for (const it of list || []) {
      if (!it || !it.id) continue;
      const cur = items.find(x => x.id === it.id);
      if (!cur || (it.updatedAt || 0) > (cur.updatedAt || 0)) {
        const i = items.findIndex(x => x.id === it.id);
        if (i >= 0) items[i] = it; else items.push(it);
        changed++;
      }
    }
    if (changed) { items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); persist(); }
    return changed;
  },
  search(q, limit = 50) {
    q = (q || '').toLowerCase().trim();
    if (!q) return items.slice(0, limit);
    const words = q.split(/\s+/).filter(Boolean);
    return items.map(it => ({ it, s: score(it, words) })).filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s).slice(0, limit).map(x => x.it);
  },
};

export function haystack(it) {
  return [
    it.title, it.summary, (it.tags || []).join(' '), (it.key_points || []).join(' '),
    (it.recommendations || []).map(r => `${r.name} ${r.why || ''}`).join(' '),
    (it.steps || []).map(s => `${s.title} ${s.detail || ''}`).join(' '),
    (it.facts || []).join(' '), it.transcript || '', it.caption || '',
  ].join(' \n ').toLowerCase();
}
function score(it, words) {
  const h = haystack(it); const t = (it.title || '').toLowerCase(); let s = 0;
  for (const w of words) { if (!h.includes(w)) return 0; s += 1 + (t.includes(w) ? 3 : 0); }
  return s;
}

const PFILE = path.join(cfg.dataDir, 'profile.json');
export const profile = {
  get() { try { return JSON.parse(fs.readFileSync(PFILE, 'utf8')); } catch { return { facts: [], summary: '', updated: 0 }; } },
  set(p) { fs.writeFileSync(PFILE, JSON.stringify(p)); return p; },
};
