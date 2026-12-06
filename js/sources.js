// GIF search providers. Wikimedia Commons works without a key;
// GIPHY and Tenor can be enabled with your own API key (stored locally).

const KEY_STORE = 'gl.keys.v1';

export function loadKeys() {
  try { return JSON.parse(window.localStorage.getItem(KEY_STORE)) || {}; } catch { return {}; }
}
export function saveKeys(keys) {
  try { window.localStorage.setItem(KEY_STORE, JSON.stringify(keys)); } catch { /* ignore */ }
}

function commonsThumb(url, width, target) {
  // url: original upload url. Build a standard-bucket thumbnail url.
  if (width <= target) return url;
  try {
    const u = new URL(url);
    u.search = '';
    const parts = u.pathname.split('/');
    const name = parts[parts.length - 1];
    const idx = parts.indexOf('commons');
    if (idx < 0) return url;
    parts.splice(idx + 1, 0, 'thumb');
    u.pathname = parts.join('/') + '/' + target + 'px-' + name;
    return u.toString();
  } catch {
    return url;
  }
}

const commons = {
  id: 'commons',
  label: 'Commons',
  needsKey: false,
  async search(q, cursor, signal) {
    const term = (q || 'animation').trim();
    const params = new URLSearchParams({
      action: 'query',
      format: 'json',
      origin: '*',
      generator: 'search',
      gsrnamespace: '6',
      gsrlimit: '36',
      gsrsearch: `${term} filemime:image/gif`,
      prop: 'imageinfo',
      iiprop: 'url|size|mime',
      iiurlwidth: '500',
    });
    if (cursor) params.set('gsroffset', cursor);
    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, { signal });
    if (!res.ok) throw new Error(`Commons ${res.status}`);
    const json = await res.json();
    const pages = Object.values(json?.query?.pages || {}).sort((a, b) => a.index - b.index);
    const items = [];
    for (const pg of pages) {
      const ii = pg.imageinfo?.[0];
      if (!ii || ii.mime !== 'image/gif') continue;
      // Skip near-static micro images and absurdly large originals.
      if (ii.width < 64 || ii.height < 64) continue;
      const full = ii.thumburl || ii.url;
      items.push({
        id: String(pg.pageid),
        title: pg.title.replace(/^File:/, '').replace(/\.gif$/i, '').replace(/_/g, ' '),
        thumb: (ii.thumburl && ii.thumburl.includes('/500px-')) ? ii.thumburl.replace('/500px-', '/250px-') : commonsThumb(ii.url, ii.width, 250),
        full,
        width: ii.width,
        height: ii.height,
        credit: 'Wikimedia Commons',
        page: ii.descriptionurl,
      });
    }
    const next = json?.continue?.gsroffset;
    return { items, cursor: next != null ? String(next) : null };
  },
};

const giphy = {
  id: 'giphy',
  label: 'GIPHY',
  needsKey: true,
  async search(q, cursor, signal, key) {
    const offset = Number(cursor || 0);
    const params = new URLSearchParams({ api_key: key, limit: '30', offset: String(offset), rating: 'pg-13', bundle: 'messaging_non_clips' });
    let url;
    if (q && q.trim()) {
      params.set('q', q.trim());
      url = `https://api.giphy.com/v1/gifs/search?${params}`;
    } else {
      url = `https://api.giphy.com/v1/gifs/trending?${params}`;
    }
    const res = await fetch(url, { signal });
    if (res.status === 401 || res.status === 403) throw new Error('GIPHY-Key ungültig');
    if (!res.ok) throw new Error(`GIPHY ${res.status}`);
    const json = await res.json();
    const items = (json.data || []).map((g) => {
      const im = g.images || {};
      const thumb = im.fixed_width?.url || im.fixed_width_downsampled?.url || im.preview_gif?.url;
      const full = im.downsized_medium?.url || im.downsized?.url || im.original?.url || thumb;
      const w = Number(im.downsized_medium?.width || im.original?.width || 200);
      const h = Number(im.downsized_medium?.height || im.original?.height || 200);
      return { id: g.id, title: g.title || 'GIF', thumb, full, width: w, height: h, credit: 'GIPHY', page: g.url };
    }).filter((it) => it.thumb && it.full);
    const total = json.pagination?.total_count ?? 0;
    const nextOffset = offset + (json.pagination?.count ?? items.length);
    return { items, cursor: nextOffset < total ? String(nextOffset) : null };
  },
};

const tenor = {
  id: 'tenor',
  label: 'Tenor',
  needsKey: true,
  async search(q, cursor, signal, key) {
    const params = new URLSearchParams({
      key,
      client_key: 'gif-lab',
      limit: '30',
      media_filter: 'gif,tinygif',
      contentfilter: 'medium',
    });
    if (cursor) params.set('pos', cursor);
    let url;
    if (q && q.trim()) {
      params.set('q', q.trim());
      url = `https://tenor.googleapis.com/v2/search?${params}`;
    } else {
      url = `https://tenor.googleapis.com/v2/featured?${params}`;
    }
    const res = await fetch(url, { signal });
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error('Tenor-Key ungültig');
    if (!res.ok) throw new Error(`Tenor ${res.status}`);
    const json = await res.json();
    const items = (json.results || []).map((r) => {
      const mf = r.media_formats || {};
      const thumb = mf.tinygif?.url || mf.gif?.url;
      const full = mf.gif?.url || thumb;
      const dims = mf.gif?.dims || mf.tinygif?.dims || [200, 200];
      return { id: r.id, title: r.content_description || 'GIF', thumb, full, width: dims[0], height: dims[1], credit: 'Tenor', page: r.itemurl };
    }).filter((it) => it.thumb);
    return { items, cursor: json.next || null };
  },
};

export const providers = { commons, giphy, tenor };

export async function searchGifs(providerId, q, cursor, signal) {
  const p = providers[providerId] || commons;
  const keys = loadKeys();
  if (p.needsKey && !keys[p.id]) throw new Error(`Für ${p.label} wird ein API-Key benötigt`);
  return p.search(q, cursor, signal, keys[p.id]);
}

export async function fetchBytes(url, onProgress, signal) {
  const res = await fetch(url, { signal, mode: 'cors' });
  if (!res.ok) throw new Error(`Download fehlgeschlagen (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !onProgress) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(total ? got / total : -1);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
