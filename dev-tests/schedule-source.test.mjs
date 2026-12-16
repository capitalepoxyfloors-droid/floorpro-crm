/**
 * The grid is scheduled_slots. An office load rewrites slot_job_map when the
 * mapped job's customer does not match the slot label, and that rewrite is saved.
 * A tab that still holds the old map, and has not edited those keys, does not.
 * No live network.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261201140000_set_crew_schedule.sql'), 'utf8');
const rollback = fs.readFileSync(path.join(root, 'supabase/rollback/20261201140000_set_crew_schedule.sql'), 'utf8');

const CASA = 'casa-job';
const DIERKES = 'dierkes-job';

const state = { settings: {}, slots: [] };
const calls = [];

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function mockFetch(url, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const u = String(url);
  let body = null;
  if (opts.body && typeof opts.body === 'string') {
    try { body = JSON.parse(opts.body); } catch { body = opts.body; }
  }
  calls.push({ url: u, method, body });
  if (u.includes('/rest/v1/rpc/')) {
    return Promise.resolve(jsonResponse({ code: 'PGRST202', message: 'missing' }, 404));
  }
  if (u.includes('/rest/v1/settings')) {
    if (method === 'GET') {
      const m = u.match(/key=eq\.([^&]+)/);
      const key = m ? decodeURIComponent(m[1]) : '';
      if (Object.prototype.hasOwnProperty.call(state.settings, key)) {
        return Promise.resolve(jsonResponse([{ key, value: state.settings[key] }]));
      }
      return Promise.resolve(jsonResponse([]));
    }
    if (method === 'POST' && body && body.key) {
      state.settings[body.key] = body.value;
      return Promise.resolve(jsonResponse([body]));
    }
  }
  if (u.includes('/rest/v1/scheduled_slots') && method === 'GET') {
    return Promise.resolve(jsonResponse(state.slots));
  }
  if (u.includes('/rest/v1/audit_log') && method === 'POST') {
    return Promise.resolve(jsonResponse([{ id: 1 }]));
  }
  if (method === 'GET') return Promise.resolve(jsonResponse([]));
  if (method === 'POST') return Promise.resolve(jsonResponse([{ id: 1 }]));
  return Promise.resolve(new Response(null, { status: 204 }));
}

let dom;
let w;
let cell;
const lex = (name) => w.eval(name);
function setLex(name, value) {
  w.__fpTmp = value;
  w.eval(name + ' = window.__fpTmp');
}
const call = (name, ...args) => {
  w.__fpArgs = args;
  return w.eval(name + '.apply(undefined, window.__fpArgs)');
};

function jobsCovering(dateStr) {
  return [
    { id: CASA, customer: 'CASA Example', jobType: 'epoxy', startDate: dateStr, endDate: dateStr, crewNames: 'Brendon Bennett', crewDays: { 'Brendon Bennett': [dateStr] }, status: 'scheduled', dayLogs: {} },
    { id: DIERKES, customer: 'Dierkes Example', jobType: 'flake-good', startDate: dateStr, endDate: dateStr, crewNames: 'Brendon Bennett', crewDays: { 'Brendon Bennett': [dateStr] }, status: 'scheduled', dayLogs: {} },
  ];
}

function arm(localJobId, serverJobId) {
  calls.length = 0;
  state.slots = [{
    id: 9001,
    crew_idx: 2,
    week_offset: cell.wOff,
    day_idx: cell.dIdx,
    label: 'CASA Example',
    job_type: 'epoxy:' + cell.ymd,
  }];
  state.settings.job_records = JSON.stringify(jobsCovering(cell.ymd));
  state.settings.slot_job_map = JSON.stringify({ [cell.key]: serverJobId });
  w.eval('Object.keys(SLOT_JOB_MAP).forEach(k => delete SLOT_JOB_MAP[k])');
  w.eval(`SLOT_JOB_MAP[${JSON.stringify(cell.key)}] = ${JSON.stringify(localJobId)}`);
  w.eval('_kvBaselines.slot_job_map = JSON.parse(JSON.stringify(SLOT_JOB_MAP))');
  setLex('_jobRecordsLoadOk', true);
  setLex('_slotsLoadOk', true);
  setLex('_slotMapLoadOk', true);
  w.localStorage.removeItem('fpRole');
}

function savedMap() {
  return JSON.parse(state.settings.slot_job_map);
}

test.before(async () => {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (err) => {
    const msg = String(err && err.message ? err.message : err);
    if (/Could not parse CSS|css/i.test(msg)) return;
    throw err;
  });
  dom = new JSDOM(html, {
    url: 'http://127.0.0.1/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      window.fetch = mockFetch;
      window.AbortController = AbortController;
      window.CSS = window.CSS || { escape(s) { return String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&'); } };
    },
  });
  w = dom.window;
  await new Promise(r => setTimeout(r, 30));
  cell = w.eval(`(() => {
    const mon = getMonday(0);
    const dt = new Date(mon);
    dt.setDate(mon.getDate() + 2);
    const ymd = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
    const parsed = new Date(ymd + 'T00:00:00');
    const wOff = weekOffsetOf(parsed);
    const dow = parsed.getDay();
    const dIdx = dow === 0 ? 6 : dow - 1;
    return { ymd, wOff, dIdx, key: jcSlotKey(2, wOff, dIdx) };
  })()`);
});
test.after(() => { if (w) w.close(); });

test('a stale tab does not put its old map over keys it did not change', async () => {
  arm(CASA, DIERKES);
  await call('saveSlotJobMap');
  assert.equal(savedMap()[cell.key], DIERKES);
  assert.equal(lex('SLOT_JOB_MAP')[cell.key], DIERKES);
  assert.equal(lex('SLOT_JOB_MAP')[cell.key], DIERKES);
  assert.equal(state.slots.length, 1);
  assert.equal(calls.filter(c => c.method === 'DELETE').length, 0);
});

test('an office load rewrites the map to the job named on the slot row', async () => {
  arm(DIERKES, DIERKES);
  await call('deduplicateSlotsByJobRecord');
  assert.equal(savedMap()[cell.key], CASA);
  assert.equal(lex('SLOT_JOB_MAP')[cell.key], CASA);
  assert.equal(state.slots.length, 1, 'the slot row stays; the map is what changes');
  const post = calls.filter(c => c.method === 'POST' && c.body && c.body.key === 'slot_job_map');
  assert.equal(post.length, 1);
});

test('the schedule helper is service-role only and has a rollback', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.fp_set_crew_schedule\([\s\S]*?p_job_id text[\s\S]*?p_crew text[\s\S]*?p_dates date\[\]/);
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /SET search_path = ''/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.fp_set_crew_schedule\(text, text, date\[\]\) FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.fp_set_crew_schedule\(text, text, date\[\]\) TO service_role/);
  assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION public\.fp_set_crew_schedule\(text, text, date\[\]\) TO authenticated/);
  assert.match(migration, /app_role = 'crew'/);
  assert.match(migration, /crewDays/);
  assert.match(migration, /scheduled_slots/);
  assert.match(migration, /slot_job_map/);
  assert.match(rollback, /DROP FUNCTION IF EXISTS public\.fp_set_crew_schedule\(text, text, date\[\]\)/);
  const doc = fs.readFileSync(path.join(root, 'docs/schedule-data-model.md'), 'utf8');
  assert.match(doc, /scheduled_slots/);
  assert.match(doc, /slot_job_map/);
  assert.match(doc, /crewDays/);
  assert.match(doc, /not been applied/i);
});
