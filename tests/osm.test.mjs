import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOverpassBody, osmMapToOverpass, fetchOSMMapApi } from '../js/osm.js';

test('parseOverpassBody rejects HTTP 200 XHTML error pages with readable message', () => {
  const xmlErr = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>OSM3S Response</title></head>
<body><p><strong style="color:#FF0000">Error</strong>: runtime error: open64: 2 No such file or directory</p></body>
</html>`;
  assert.throws(
    () => parseOverpassBody(xmlErr, 'overpass.private.coffee'),
    /overpass\.private\.coffee runtime error: open64/
  );
});

test('parseOverpassBody rejects Overpass JSON remark timeout/runtime errors', () => {
  const body = JSON.stringify({ version: 0.6, remark: 'runtime error: Query timed out in "query" at line 1', elements: [] });
  assert.throws(
    () => parseOverpassBody(body, 'overpass-api.de'),
    /overpass-api\.de 查詢錯誤：runtime error: Query timed out/
  );
});

test('parseOverpassBody accepts valid empty elements array for rural/mountain areas', () => {
  const data = parseOverpassBody(JSON.stringify({ version: 0.6, elements: [] }), 'overpass-api.de');
  assert.deepEqual(data.elements, []);
});

test('osmMapToOverpass converts building ways and outer-ring relations and ignores non-buildings', () => {
  const raw = {
    elements: [
      { type: 'node', id: 1, lat: 25.0, lon: 121.0 },
      { type: 'node', id: 2, lat: 25.0, lon: 121.001 },
      { type: 'node', id: 3, lat: 25.001, lon: 121.001 },
      { type: 'node', id: 4, lat: 25.001, lon: 121.0 },
      { type: 'way', id: 10, nodes: [1, 2, 3, 4, 1], tags: { building: 'yes', height: '12' } },
      { type: 'way', id: 11, nodes: [1, 2, 3, 4, 1], tags: { highway: 'residential' } },
      { type: 'way', id: 12, nodes: [1, 2, 3, 4, 1] },
      {
        type: 'relation',
        id: 20,
        tags: { building: 'commercial', name: 'Mall' },
        members: [
          { type: 'way', ref: 12, role: 'outer' },
          { type: 'way', ref: 11, role: 'inner' },
        ],
      },
    ],
  };
  const out = osmMapToOverpass(raw);
  assert.equal(out.elements.length, 2);
  assert.equal(out.elements[0].type, 'way');
  assert.equal(out.elements[0].id, 10);
  assert.equal(out.elements[0].geometry.length, 5);
  assert.deepEqual(out.elements[0].geometry[0], { lat: 25.0, lon: 121.0 });
  assert.equal(out.elements[1].type, 'relation');
  assert.equal(out.elements[1].id, 20);
  assert.equal(out.elements[1].members.length, 1);
  assert.equal(out.elements[1].members[0].geometry.length, 5);
});

test('fetchOSMMapApi splits into 2x2 sub-tiles on HTTP 400 and deduplicates buildings', async () => {
  const calls = [];
  const sampleWay = {
    elements: [
      { type: 'node', id: 1, lat: 25.0, lon: 121.0 },
      { type: 'node', id: 2, lat: 25.0, lon: 121.001 },
      { type: 'node', id: 3, lat: 25.001, lon: 121.001 },
      { type: 'node', id: 4, lat: 25.001, lon: 121.0 },
      { type: 'way', id: 99, nodes: [1, 2, 3, 4, 1], tags: { building: 'yes' } },
    ],
  };
  const fetchImpl = async url => {
    calls.push(url);
    if (calls.length === 1) return { ok: false, status: 400, text: async () => 'Too many nodes' };
    return { ok: true, status: 200, text: async () => JSON.stringify(sampleWay) };
  };
  const data = await fetchOSMMapApi([25.0, 121.0, 25.01, 121.01], { fetchImpl });
  assert.equal(calls.length, 5);
  assert.match(calls[0], /bbox=121\.00000,25\.00000,121\.01000,25\.01000/);
  assert.equal(data.elements.length, 1);
  assert.equal(data.elements[0].id, 99);
});
