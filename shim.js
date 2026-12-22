// التخزين على الجوال نفسه (IndexedDB) وقراءة الفواتير عن طريق Google Gemini
(() => {
  const open = new Promise((ok, no) => {
    const r = indexedDB.open('qarhi', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('inv'); r.result.createObjectStore('img'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const tx = async (store, mode, fn) => {
    const d = await open;
    return new Promise((ok, no) => { const t = d.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); });
  };
  let heard = null;
  const all = async () => { const [k, v] = await Promise.all([tx('inv', 'readonly', s => s.getAllKeys()), tx('inv', 'readonly', s => s.getAll())]); return k.map((id, i) => ({ id, data: v[i] })); };
  const fire = async () => { if (heard) heard({ docs: (await all()).map(d => ({ id: d.id, data: () => d.data })) }); };
  const db = {
    collection: () => ({ onSnapshot(f, bad) { heard = f; fire().catch(bad); } }),
    doc: p => { const id = p.split('/')[1]; return {
      set: async o => { await tx('inv', 'readwrite', s => s.put(JSON.parse(JSON.stringify(o)), id)); await fire(); },
      delete: async () => { await tx('inv', 'readwrite', s => s.delete(id)); await fire(); } }; }
  };
  const assets = {
    upload: async b => { const id = crypto.randomUUID(); await tx('img', 'readwrite', s => s.put(b, id)); return { id }; },
    delete: id => tx('img', 'readwrite', s => s.delete(id)),
    url: async id => { const b = await tx('img', 'readonly', s => s.get(id)); return b ? URL.createObjectURL(b) : null; }
  };
  const get = k => { try { return localStorage.getItem('qarhi_' + k) || ''; } catch { return ''; } };
  const set = (k, v) => { try { localStorage.setItem('qarhi_' + k, v); } catch {} };
  const b64 = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(b); });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function json(prompt, { images }) {
    const key = get('key'); if (!key) throw { code: 'nokey' };
    const parts = [...await Promise.all(images.map(async b => ({ inline_data: { mime_type: 'image/jpeg', data: await b64(b) } }))), { text: prompt }];
    let last = { code: 'busy' };
    for (const m of ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-2.5-flash']) for (let n = 0; n < 2; n++) {
      let r;
      try { r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } }) }); }
      catch { throw { code: 'offline' }; }
      if (r.status === 404) break;
      if (r.status === 429) { last = { code: 'rate_limited' }; if (!n) { await wait(20000); continue; } break; }
      if (r.status >= 500) { last = { code: 'busy' }; if (!n) await wait(3000); continue; }
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw { code: r.status === 401 || /api key/i.test(j?.error?.message || '') ? 'badkey' : 'refused' }; }
      const j = await r.json(), t = (j?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
      try { const v = JSON.parse(t.replace(/^\s*```(json)?|```\s*$/g, '').trim()); return Array.isArray(v) ? v[0] : v; } catch { throw { code: 'invalid_json' }; }
    }
    throw last;
  }
  const sample = { json, limits: async () => ({ images: { maxCount: 1 } }) };
  const file = async () => new Blob([JSON.stringify({ app: 'qarhi', v: 1, invoices: await all() })], { type: 'application/json' });
  async function restore(text) {
    const j = JSON.parse(text); if (j?.app !== 'qarhi' || !Array.isArray(j.invoices)) throw 0;
    const have = new Set((await tx('inv', 'readonly', s => s.getAllKeys())));
    const add = j.invoices.filter(d => d && typeof d.id === 'string' && d.data && Array.isArray(d.data.items) && !have.has(d.id));
    await tx('inv', 'readwrite', s => { for (const d of add) { const o = { ...d.data }; delete o.img; s.put(o, d.id); } });
    await fire(); return add.length;
  }
  async function send() {
    const b = await file(), name = 'qarhi-backup-' + new Date().toLocaleDateString('en-CA') + '.json', P = window.Capacitor?.Plugins;
    if (P?.Filesystem) { const w = await P.Filesystem.writeFile({ path: name, data: await b64(b), directory: 'CACHE' }); return P.Share.share({ title: name, files: [w.uri] }); }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  window.claude = { use: async k => ({ db, assets, sample })[k] || null };
  window.store = { get, set, send, restore };
  navigator.storage?.persist?.().catch?.(() => {});
  if ('serviceWorker' in navigator && !window.Capacitor) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
})();
