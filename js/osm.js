/* ===== OpenStreetMap / Overpass response parsing and OSM Map API fallback ===== */

export function parseOverpassBody(text, host = 'overpass') {
  const s = String(text || '').trim();
  if (!s.startsWith('{')) {
    const m = s.match(/<strong[^>]*>Error<\/strong>[:\s]*([^<]+)/i) || s.match(/<title>([^<]+)<\/title>/i);
    const detail = m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 120) : '回傳非 JSON（伺服器錯誤）';
    throw new Error(`${host} ${detail}`);
  }
  let data;
  try { data = JSON.parse(s); }
  catch (e) { throw new Error(`${host} 回傳 JSON 解析失敗`); }
  if (data && data.remark && /error|timed out|out of memory|quota/i.test(data.remark)) {
    throw new Error(`${host} 查詢錯誤：${String(data.remark).slice(0, 120)}`);
  }
  if (!data || !Array.isArray(data.elements)) {
    throw new Error(`${host} 回傳格式錯誤`);
  }
  return data;
}

export function osmMapToOverpass(raw) {
  const nodes = new Map(), ways = new Map(), out = [];
  for (const e of (raw && raw.elements) || []) {
    if (e.type === 'node') nodes.set(e.id, { lat: e.lat, lon: e.lon });
    else if (e.type === 'way') ways.set(e.id, e);
  }
  const wayGeom = w => (w && Array.isArray(w.nodes))
    ? w.nodes.map(id => nodes.get(id)).filter(Boolean)
    : [];
  for (const w of ways.values()) {
    if (!w.tags || !w.tags.building) continue;
    const geometry = wayGeom(w);
    if (geometry.length > 3) out.push({ type: 'way', id: w.id, tags: w.tags, geometry });
  }
  for (const e of (raw && raw.elements) || []) {
    if (e.type !== 'relation' || !e.tags || !e.tags.building || !Array.isArray(e.members)) continue;
    const members = [];
    for (const m of e.members) {
      if (m.type === 'way' && m.role === 'outer') {
        const geometry = wayGeom(ways.get(m.ref));
        if (geometry.length > 3) members.push({ type: 'way', ref: m.ref, role: 'outer', geometry });
      }
    }
    if (members.length) out.push({ type: 'relation', id: e.id, tags: e.tags, members });
  }
  return { elements: out };
}

export async function fetchOSMMapApi(bounds, { signal, fetchImpl = fetch } = {}) {
  const fetchTile = async ([s, w, n, e]) => {
    const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`;
    const res = await fetchImpl(url, { signal });
    return res;
  };
  const parseTile = async res => {
    const txt = await res.text();
    const s = txt.trim();
    if (!s.startsWith('{')) throw new Error('api.openstreetmap.org 回傳非 JSON');
    return osmMapToOverpass(JSON.parse(s));
  };
  const res = await fetchTile(bounds);
  if (res.ok) return parseTile(res);
  // HTTP 400 typically means >50,000 nodes in the bbox; split into 2x2 sub-tiles once.
  if (res.status === 400) {
    const [s, w, n, e] = bounds, mLat = (s + n) / 2, mLon = (w + e) / 2;
    const sub = [
      [s, w, mLat, mLon], [s, mLon, mLat, e],
      [mLat, w, n, mLon], [mLat, mLon, n, e],
    ];
    const seen = new Set(), elements = [];
    for (const b of sub) {
      const r = await fetchTile(b);
      if (!r.ok) throw new Error('api.openstreetmap.org 回應 ' + r.status);
      const d = await parseTile(r);
      for (const el of d.elements) {
        const k = el.type + '/' + el.id;
        if (!seen.has(k)) { seen.add(k); elements.push(el); }
      }
    }
    return { elements };
  }
  throw new Error('api.openstreetmap.org 回應 ' + res.status);
}
