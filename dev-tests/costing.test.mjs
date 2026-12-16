/**
 * Costing change (direct labor rate, separate overhead, effective-dated stamps) against an
 * in-memory fake of the Supabase REST shape. No live network. Same jsdom harness style as
 * crew-days.test.mjs. Crew pay numbers below are the ones in the costing spec (2026-10-20).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

const state = { settings: {}, crewRows: [], patches: [], audit: [] };
const consoleErrors = [];

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
function settingsKey(url) {
  const q = String(url).split('?')[1] || '';
  const m = q.match(/(?:^|&)key=eq\.([^&]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
function mockFetch(url, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const u = String(url);
  let body = null;
  if (opts.body && typeof opts.body === 'string') {
    try { body = JSON.parse(opts.body); } catch { body = opts.body; }
  }
  if (!u.includes('/rest/v1/') && !u.includes('/storage/')) return Promise.resolve(new Response('', { status: 200 }));
  if (u.includes('/rest/v1/settings')) {
    if (method === 'GET') {
      const key = settingsKey(u);
      if (key && Object.prototype.hasOwnProperty.call(state.settings, key)) return Promise.resolve(jsonResponse([{ key, value: state.settings[key] }]));
      return Promise.resolve(jsonResponse([]));
    }
    if (method === 'POST') { if (body && body.key) state.settings[body.key] = body.value; return Promise.resolve(jsonResponse([body])); }
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  const table = (u.split('/rest/v1/')[1] || '').split('?')[0];
  if (table === 'crew' && method === 'GET') return Promise.resolve(jsonResponse(state.crewRows));
  if (table === 'crew' && method === 'PATCH') { state.patches.push({ url: u, body }); return Promise.resolve(new Response(null, { status: 204 })); }
  if (table === 'audit_log' && method === 'POST') { state.audit.push(body); return Promise.resolve(jsonResponse([{ id: state.audit.length, ...body }])); }
  if (method === 'GET') return Promise.resolve(jsonResponse([]));
  if (method === 'POST') return Promise.resolve(jsonResponse([{ id: 1 }]));
  return Promise.resolve(new Response(null, { status: 204 }));
}

let dom, w;
const ev = (src) => w.eval(src);
const plain = (v) => JSON.parse(JSON.stringify(v));
function call(name, ...args) { w.__fpArgs = args; return w.eval(name + '.apply(undefined, window.__fpArgs)'); }

// Live crew table order (sort_order): Seth 0, Brendon 1, Will 2, Cody 3, Hunter 4.
const base = { hours: '40', ss: '6.20', medicare: '1.45', futa: '0.60', wc: '3.62', gl: '0', pto_days: '10', role: 'Installer', color: '#888', initials: 'XX', phone: '', specialties: '[]' };
const CREW_ROWS = [
  { ...base, id: 'seth', full_name: 'Seth West', first_name: 'Seth', last_name: 'West', hourly: '30.25', benefits: '135', pto_days: '12', sort_order: 0,
    futa_wage_base: 7000, suta_rate: 1.848, suta_wage_base: 9000, k401_match_pct: 4, fixed_fees_yr: 830, clothing_yr: 204, field_rate_override: null, is_owner: false },
  { ...base, id: 'brendon', full_name: 'Brendon Bennett', first_name: 'Brendon', last_name: 'Bennett', hourly: '27.60', benefits: '100', pto_days: '11', sort_order: 1,
    futa_wage_base: 7000, suta_rate: 1.848, suta_wage_base: 9000, k401_match_pct: 4, fixed_fees_yr: 830, clothing_yr: 204, field_rate_override: null, is_owner: false },
  { ...base, id: 'will', full_name: 'Will Bradford', first_name: 'Will', last_name: 'Bradford', hourly: '72.11', benefits: '0', wc: '5.61', futa: '2.70', sort_order: 2,
    futa_wage_base: null, suta_rate: null, suta_wage_base: null, k401_match_pct: null, fixed_fees_yr: null, clothing_yr: null, field_rate_override: 40.27, is_owner: true },
  { ...base, id: 'cody', full_name: 'Cody Faulkner', first_name: 'Cody', last_name: 'Faulkner', hourly: '25.20', benefits: '0', wc: '5.61', futa: '2.70', sort_order: 3,
    futa_wage_base: null, suta_rate: null, suta_wage_base: null, k401_match_pct: null, fixed_fees_yr: null, clothing_yr: null, field_rate_override: null, is_owner: false },
  { ...base, id: 'hunter', full_name: 'Hunter Schuler', first_name: 'Hunter', last_name: 'Schuler', hourly: '24.00', benefits: '0', sort_order: 4,
    futa_wage_base: 7000, suta_rate: 1.848, suta_wage_base: 9000, k401_match_pct: 0, fixed_fees_yr: 830, clothing_yr: 204, field_rate_override: null, is_owner: false },
];

async function freshCrewAndSettings({ settings } = {}) {
  state.settings = settings ? { ...settings } : {};
  state.crewRows = plain(CREW_ROWS);
  state.patches = [];
  state.audit = [];
  ev(`CREW_INACTIVE = {3:{since:'2026-09-28',name:'Cody Faulkner'}}; JOB_RECORDS.splice(0, JOB_RECORDS.length); _jrBaseline = [];`);
  await ev('loadCrew()');
  await ev('loadCostingSettings()');
}
const r2 = (n) => Math.round(n * 100) / 100;

test.before(async () => {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (err) => {
    const msg = String(err && err.message ? err.message : err);
    if (/Could not parse CSS|css/i.test(msg)) return;
    consoleErrors.push(msg);
  });
  virtualConsole.on('error', (...args) => { consoleErrors.push(args.map(a => (a && a.stack) ? a.stack : String(a)).join(' ')); });
  dom = new JSDOM(html, {
    url: 'http://127.0.0.1/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole,
    beforeParse(window) {
      window.fetch = mockFetch;
      window.AbortController = AbortController;
      window.confirm = () => true;
      window.CSS = window.CSS || { escape(s) { return String(s).replace(/[^a-zA-Z0-9_-]/g, '\\$&'); } };
    },
  });
  w = dom.window;
  await new Promise(r => setTimeout(r, 50));
});
test.after(() => { if (w) w.close(); });

test('overhead per hour is 15.32 and the owner and inactive crew are not in the divisor', async () => {
  await freshCrewAndSettings();
  assert.equal(ev('_costingSettingsLoadOk'), true);
  assert.equal(r2(ev('overheadPerHour()')), 15.32);
  const names = plain(ev('_overheadCrew().map(c=>c.full)'));
  assert.deepEqual(names, ['Seth West', 'Brendon Bennett', 'Hunter Schuler']);
  assert.equal(ev('overheadAnnualLaborHours()'), 3 * 2080 * 0.9);
  // Sensitivity shown on the Overhead page
  assert.equal(r2(ev('overheadPerHour(undefined,0.85)')), 16.22);
  assert.equal(r2(ev('overheadPerHour(undefined,0.92)')), 14.98);
  // overheadMode 'pool' is the default; 'items' divides the itemized list instead
  assert.equal(ev('costingCurrentModel().entry.overheadMode'), 'pool');
  ev(`OVERHEAD = {items:[{id:'a',name:'Rent',amount:'2000',period:'mo'},{id:'b',name:'GL',amount:'5616',period:'yr'}]}`);
  assert.equal(r2(ev(`overheadPerHour({...costingCurrentModel().entry, overheadMode:'items'})`)), r2((24000 + 5616) / 5616));
  ev('OVERHEAD = {items:[]}');
  // A missing settings row is seeded once (owner session) and audit-logged
  const saved = JSON.parse(state.settings.costing_settings);
  assert.equal(saved.history.length, 2);
  assert.equal(saved.history[1].overheadPool, 86014);
  assert.ok(state.audit.some(a => a.action === 'costing_settings_changed'));
});

test('direct rates match the spec, and OT is 1.5 x hourly x (1+SS+Medicare+WC)', async () => {
  await freshCrewAndSettings();
  const rate = (i) => plain(ev(`calcDirectRate(CREW_DATA[${i}])`));
  assert.equal(rate(0).direct, 40.27);          // Seth
  assert.equal(rate(0).ot, 50.49);
  assert.equal(r2(rate(0).annual), 75390.2);
  assert.ok(Math.abs(rate(1).direct - 36.66) <= 0.03, 'Brendon ' + rate(1).direct);
  assert.equal(rate(2).direct, 40.27);          // Will: field_rate_override
  assert.equal(rate(2).override, 40.27);
  assert.equal(rate(4).direct, 30.34);          // Hunter with 830 + 204 (spec says 29.97 — see notes)
  // Cody has no new fields filled in → old burden math, without overhead
  const cody = plain(ev('crewLaborRates(CREW_DATA[3])'));
  assert.equal(cody.model, 'fallback');
  assert.equal(cody.direct, parseFloat(ev('calcBurdenForCrew(CREW_DATA[3])')));
});

test('a crew pick stamps directRate 40.27 and overheadRate 15.32; save never re-stamps', async () => {
  await freshCrewAndSettings();
  const ds = '2026-10-20';
  w.__job = { id: 'j1', customer: 'Test Garage', status: 'in_progress', startDate: ds, endDate: ds,
    dayLogs: { [ds]: { crewPresent: [{ crewIdx: -1, name: '', burdenedRate: '' }], startTime: '7:00 AM', endTime: '3:00 PM' } } };
  ev('JOB_RECORDS.push(window.__job); _jcId="j1"; _jrBaseline=JSON.parse(JSON.stringify(JOB_RECORDS));');
  state.settings.job_records = JSON.stringify(plain(ev('JOB_RECORDS')));
  ev(`jcLogPickCrewMember('${ds}', 0, {value:'0'})`);
  const c = plain(ev(`getJobRecord('j1').dayLogs['${ds}'].crewPresent[0]`));
  assert.equal(c.name, 'Seth West');
  assert.equal(c.directRate, 40.27);
  assert.equal(c.overheadRate, 15.32);
  assert.equal(c.otRate, 50.49);
  assert.equal(c.rateVersion, 'cs_20261020');
  assert.equal(c.burdenedRate, '55.59');
  // Change Seth's pay, then save: the stamped entry keeps its rate
  ev(`CREW_DATA[0].hourly='35.00'`);
  ev(`_jcStampMissingRates()`);
  assert.equal(ev(`getJobRecord('j1').dayLogs['${ds}'].crewPresent[0].directRate`), 40.27);
  // ...until the person is explicitly picked again
  ev(`jcLogPickCrewMember('${ds}', 0, {value:'0'})`);
  assert.ok(ev(`getJobRecord('j1').dayLogs['${ds}'].crewPresent[0].directRate`) > 40.27);
  ev(`CREW_DATA[0].hourly='30.25'`);
});

test('save stamps missing rates only on direct-model days, never on older days', async () => {
  await freshCrewAndSettings();
  w.__job = { id: 'j2', customer: 'Mixed', status: 'in_progress', startDate: '2026-10-01', endDate: '2026-10-20', dayLogs: {
    '2026-10-01': { crewPresent: [{ crewIdx: 1, name: 'Brendon Bennett', burdenedRate: '38.58' }], fullDay: true },
    '2026-10-20': { crewPresent: [{ crewIdx: 1, name: 'Brendon Bennett', burdenedRate: '38.58' }, { crewIdx: 2, name: 'Will Bradford', burdenedRate: '' }], fullDay: true },
    '2099-01-05': { crewPresent: [{ crewIdx: 0, name: 'Seth West', burdenedRate: '' }], fullDay: true },
  } };
  ev('JOB_RECORDS.push(window.__job); _jrBaseline=JSON.parse(JSON.stringify(JOB_RECORDS));');
  state.settings.job_records = JSON.stringify(plain(ev('JOB_RECORDS')));
  await ev('saveJobRecords()');
  const saved = JSON.parse(state.settings.job_records).find(j => j.id === 'j2');
  const old = saved.dayLogs['2026-10-01'].crewPresent[0];
  assert.equal(old.burdenedRate, '38.58');
  assert.equal(old.directRate, undefined, 'an older day is never re-stamped');
  const [b, will] = saved.dayLogs['2026-10-20'].crewPresent;
  assert.equal(b.burdenedRate, '38.58', 'a legacy burdenedRate is a stamp');
  assert.equal(b.directRate, undefined, 'a saved burdenedRate is never replaced with a direct rate');
  assert.equal(will.directRate, 40.27);
  assert.equal(will.fieldOverride, true);
  assert.equal(will.overheadRate, 15.32, "the owner's field hours carry overhead too");
  assert.equal(saved.dayLogs['2099-01-05'].crewPresent[0].directRate, undefined, 'future days wait for their date');
});

test('a missing stamp uses the rate on the work date, and a full day with no times is 8 hours', async () => {
  await freshCrewAndSettings();
  ev(`CREW_HISTORY={id_seth:{events:[
    {type:'pay_change',date:'2026-01-15',rate:20},
    {type:'pay_change',date:'2026-11-01',rate:30.25}
  ]}};`);
  ev(`window.__at20=calcDirectRate(Object.assign({}, CREW_DATA[0], {hourly:'20'}));`);
  const expectDirect = ev('window.__at20.direct');
  w.__job = { id: 'hist', customer: 'History', status: 'complete', value: '5000', startDate: '2026-10-21', endDate: '2026-10-24', dayLogs: {
    '2026-10-21': { fullDay: true, crewPresent: [{ crewIdx: 0, name: 'Seth West' }, { crewIdx: 1, name: 'Brendon Bennett', burdenedRate: '38.58' }] },
    '2026-10-24': { fullDay: true, crewPresent: [{ crewIdx: 0, name: 'Seth West', directRate: 33.1 }] },
    '2026-09-10': { fullDay: true, crewPresent: [{ crewIdx: 0, name: 'Seth West' }] },
  } };
  ev('JOB_RECORDS.push(window.__job); _jcId="hist"; _jrBaseline=JSON.parse(JSON.stringify(JOB_RECORDS));');
  state.settings.job_records = JSON.stringify(plain(ev('JOB_RECORDS')));
  await ev('saveJobRecords()');
  const saved = JSON.parse(state.settings.job_records).find(j => j.id === 'hist');
  const seth = saved.dayLogs['2026-10-21'].crewPresent[0];
  const kept = saved.dayLogs['2026-10-21'].crewPresent[1];
  const already = saved.dayLogs['2026-10-24'].crewPresent[0];
  const old = saved.dayLogs['2026-09-10'].crewPresent[0];
  assert.equal(seth.baseRate, 20, 'pay_change on 2026-01-15 is the hourly on 2026-10-21');
  assert.equal(seth.directRate, expectDirect);
  assert.equal(seth.otRate, ev('window.__at20.ot'));
  assert.equal(seth.overheadRate, 15.32);
  assert.equal(seth.rateVersion, 'cs_20261020');
  assert.equal(seth.burdenedRate, (expectDirect + 15.32).toFixed(2));
  assert.equal(kept.burdenedRate, '38.58');
  assert.equal(kept.directRate, undefined);
  assert.equal(already.directRate, 33.1, 'a saved directRate is not replaced, even on a Saturday');
  assert.equal(saved.dayLogs['2026-10-24'].overtimeWage, undefined, 'a weekend does not turn overtime on');
  assert.equal(old.directRate, undefined, 'a day before the model does not gain a direct rate');
  assert.equal(old.burdenedRate, (parseFloat(ev(`calcBurdenForCrew(Object.assign({}, CREW_DATA[0], {hourly:'20'}))`)) + 4.83).toFixed(2));
  const L = lines('hist');
  const row = L.laborRows.find(r => r.ds === '2026-10-21' && r.name === 'Seth West');
  assert.equal(row.hrs, 8, 'full day with no clock times is 8 hours');
  assert.equal(row.estimated, false, 'the save wrote the stamp');
  assert.equal(L.laborRows.find(r => r.name === 'Brendon Bennett').estimated, false);
  // No history covers a brand-new blank day for Brendon: current hourly, and the screen flags it until saved.
  ev(`CREW_HISTORY={};`);
  putJob({ id: 'open', customer: 'Open Day', status: 'in_progress', value: '1000', startDate: '2026-10-22', endDate: '2026-10-22',
    dayLogs: { '2026-10-22': { fullDay: true, crewPresent: [{ crewIdx: 1, name: 'Brendon Bennett' }] } } });
  const open = lines('open');
  assert.equal(open.hours, 8);
  assert.ok(open.labor > 0, 'an unstamped day is not $0');
  assert.equal(open.laborRows[0].estimated, true);
  assert.equal(open.estimatedRows, 1);
  ev(`document.body.insertAdjacentHTML('beforeend','<div id=jc-costing-content></div><div id=jc-cost-page-content></div><div id=payroll-content></div>');`);
  ev(`_jcId='open'; renderJobCosting();`);
  assert.match(ev(`document.getElementById('jc-costing-content').textContent`), /Estimated/);
  ev(`_jcrRecost=false; renderJobCostingPage();`);
  // open is not complete; the stamped history job is. It should not say estimated.
  const page = ev(`document.getElementById('jc-cost-page-content').textContent`);
  assert.equal(page.includes('estimated'), false);
  putJob({ id: 'estjob', customer: 'Needs Stamp', status: 'complete', value: '1000', jobType: 'flake-good', startDate: '2026-10-22', endDate: '2026-10-22',
    dayLogs: { '2026-10-22': { fullDay: true, crewPresent: [{ crewIdx: 1, name: 'Brendon Bennett' }] } } });
  ev('renderJobCostingPage();');
  assert.match(ev(`document.getElementById('jc-cost-page-content').textContent`), /estimated/);
  // Saturday with no overtime checkbox stays regular pay. Full day, no times, current base hourly.
  putJob({ id: 'sat', customer: 'Saturday', status: 'in_progress', startDate: '2026-06-27', endDate: '2026-06-27',
    dayLogs: { '2026-06-27': { fullDay: true, crewPresent: [{ crewIdx: 0, name: 'Seth West' }] } } });
  const pay = plain(ev('_payrollCompute(0)'));
  const sethPay = pay.rows.find(r => r.label === 'Seth West');
  const sat = sethPay.days.find(d => d.date === '2026-06-27');
  assert.equal(sat.hrs, 8);
  assert.equal(sat.type, 'Regular');
  assert.equal(sat.estimated, true);
  assert.equal(sethPay.regPay, 8 * 30.25);
  // Period 0 is the anchor fortnight that contains 2026-06-27. The screen otherwise
  // follows today's date, so the assertion would depend on when the test runs.
  ev(`_payrollPeriodOffset=0; renderPayroll();`);
  assert.match(ev(`document.getElementById('payroll-content').textContent`), /estimated/);
  // A prevailing-wage day keeps the PW branch after a stamp is written.
  ev(`window.__seth={crewIdx:0,name:'Seth West'}; jcStampEntryRates(window.__seth,'2026-10-21');`);
  const pw = plain(ev(`jcEntryRate(window.__seth,{prevailingWage:true,prevailingWageRate:44.7,prevailingWageBurden:true},{},'2026-10-21')`));
  assert.equal(pw.kind, 'pw');
  assert.equal(pw.ot, false);
  const cash = plain(ev(`jcEntryRate(window.__seth,{cashWages:true},{},'2026-10-21')`));
  assert.equal(cash.kind, 'cash');
  assert.equal(cash.labor, ev('window.__seth.baseRate'));
  // No costing entry covers the date: the fill uses the latest set, not the oldest.
  ev(`COSTING_SETTINGS={history:[
    {id:'cs_a',effective:'2026-11-01',utilization:0.9,paidHoursPerYear:2080,overheadPool:50000,overheadMode:'pool',excludeOwnerFromDivisor:true},
    {id:'cs_b',effective:'2026-12-01',utilization:0.9,paidHoursPerYear:2080,overheadPool:100000,overheadMode:'pool',excludeOwnerFromDivisor:true}
  ]};`);
  assert.equal(ev(`costingSetFor('2026-10-21').version`), 'cs_a');
  assert.equal(ev(`costingSetForStamp('2026-10-21').version`), 'cs_b');
  ev(`window.__late={crewIdx:0,name:'Seth West'}; jcStampEntryRates(window.__late,'2026-10-21');`);
  assert.equal(ev('window.__late.rateVersion'), 'cs_b');
  assert.equal(ev('window.__late.overheadRate'), r2(100000 / (3 * 2080 * 0.9)));
  ev('CREW_HISTORY={};');
});

test('a new $20 overhead set leaves a stamped $15.66 day and prices the next day at $20', async () => {
  await freshCrewAndSettings();
  ev(`window.__base={id:'cs_1566',effective:'2026-10-20',utilization:0.9,paidHoursPerYear:2080,overheadMode:'pool',excludeOwnerFromDivisor:true,ownerCostPerHour:17.25,targetNetPct:15,cashDayBurden:'none',consumablesDefaultPct:19,consumablesBySystem:{flake:16,epoxy:16,metallic:16,overlay:16,clean_seal:16,polish:51}};`);
  ev(`window.__base.overheadPool=overheadPoolForTargetRate(window.__base, 15.66);`);
  ev(`window.__next=Object.assign({}, window.__base, {id:'cs_20261109_oh20', effective:'2026-11-09'}); window.__next.overheadPool=overheadPoolForTargetRate(window.__next, 20);`);
  ev(`COSTING_SETTINGS={history:[{id:'cs_legacy',effective:'1900-01-01',legacyOverheadPerHour:4.83}, window.__base, window.__next]}; _costingSettingsLoadOk=true;`);
  assert.equal(r2(ev(`overheadPerHour(costingSetFor('2026-11-08').entry)`)), 15.66);
  assert.equal(r2(ev(`overheadPerHour(costingCurrentModel().entry)`)), 20);
  assert.equal(ev(`costingSetFor('2026-11-09').entry.ownerCostPerHour`), 17.25);
  assert.equal(ev(`costingSetFor('2026-11-08').version`), 'cs_1566');
  assert.equal(ev(`costingSetFor('2026-11-09').version`), 'cs_20261109_oh20');
  putJob({
    id: 'oh20', customer: 'Overhead proof', status: 'in_progress', value: '1000', jobType: 'flake-good',
    startDate: '2026-11-08', endDate: '2026-11-09',
    dayLogs: {
      '2026-11-08': { fullDay: true, crewPresent: [{ crewIdx: 0, name: 'Seth West', directRate: 40.27, overheadRate: 15.66, rateVersion: 'cs_1566', burdenedRate: '55.93' }] },
      '2026-11-09': { fullDay: true, crewPresent: [{ crewIdx: 0, name: 'Seth West' }] },
    },
  });
  assert.equal(ev('_jcStampMissingRates()'), 1, 'only the unstamped day is filled');
  const oldDay = plain(ev(`getJobRecord('oh20').dayLogs['2026-11-08'].crewPresent[0]`));
  const newDay = plain(ev(`getJobRecord('oh20').dayLogs['2026-11-09'].crewPresent[0]`));
  assert.equal(oldDay.overheadRate, 15.66);
  assert.equal(oldDay.rateVersion, 'cs_1566');
  assert.equal(oldDay.directRate, 40.27);
  assert.equal(newDay.overheadRate, 20);
  assert.equal(newDay.rateVersion, 'cs_20261109_oh20');
  assert.equal(ev(`jcEntryRate(getJobRecord('oh20').dayLogs['2026-11-08'].crewPresent[0], getJobRecord('oh20'), {}, '2026-11-08', 'recorded').overhead`), 15.66);
  assert.equal(ev(`jcEntryRate(getJobRecord('oh20').dayLogs['2026-11-09'].crewPresent[0], getJobRecord('oh20'), {}, '2026-11-09', 'recorded').overhead`), 20);
  // A trailing 12-month expense total is a rate input. It is not pulled from Wave.
  assert.equal(r2(ev('overheadRateFromRolling12(112320, 5616)')), 20);
  assert.equal(ev('overheadPoolForRolling12(window.__next, 112320, 5616)'), ev('overheadPoolForTargetRate(window.__next, 20)'));
  assert.equal(ev('overheadRateFromRolling12(1000, 0)'), 0);
});

test('a pre-model fill matches the all-in the page wrote before 2026-10-20', async () => {
  await freshCrewAndSettings();
  ev(`window.__cs=JSON.parse(JSON.stringify(COSTING_SETTINGS)); window.__oh=JSON.parse(JSON.stringify(OVERHEAD));`);
  ev(`COSTING_SETTINGS.history[0].legacyFutaPct=2.70; COSTING_SETTINGS.history[0].legacyWcPct=5.61;`);
  ev(`OVERHEAD={items:[{id:'pool',name:'Live pool',amount:'86014',period:'yr'}]};`);
  ev(`CREW_HISTORY={
    id_cody:{events:[{type:'pay_change',date:'2026-06-01',rate:25.2,note:'Previous wage was $24.00'}]},
    id_hunter:{events:[{type:'pay_change',date:'2026-08-01',rate:24,oldRate:22,note:'Previous wage was $20.00'}]}
  };`);
  const stamp = (name, idx, ds) => {
    ev(`window.__row={crewIdx:${idx},name:'${name}'}; jcStampEntryRates(window.__row,'${ds}');`);
    return plain(ev('window.__row'));
  };
  const seth = stamp('Seth West', 0, '2026-10-02');
  const hunter = stamp('Hunter Schuler', 4, '2026-10-01');
  const may = stamp('Cody Faulkner', 3, '2026-05-15');
  const june = stamp('Cody Faulkner', 3, '2026-06-15');
  const prior = stamp('Hunter Schuler', 4, '2026-07-01');
  assert.equal(seth.burdenedRate, '42.08');
  assert.equal(seth.directRate, undefined);
  assert.equal(seth.rateEstimated, undefined);
  assert.equal(hunter.burdenedRate, '33.58');
  assert.equal(hunter.rateEstimated, undefined);
  assert.equal(may.burdenedRate, '33.58');
  assert.equal(may.rateEstimated, true);
  assert.equal(june.burdenedRate, '35.02');
  assert.equal(june.rateEstimated, undefined);
  assert.equal(prior.burdenedRate, '31.19', 'a structured oldRate beats the note');
  assert.equal(prior.rateEstimated, undefined);
  const model = stamp('Seth West', 0, '2026-10-21');
  assert.equal(model.overheadRate, 15.32, 'a model day uses the dated pool, not the $86,014 list');
  assert.equal(model.directRate, 40.27);
  assert.equal(model.rateEstimated, undefined);
  ev(`delete COSTING_SETTINGS.history[0].legacyOverheadPerHour;`);
  const missing = stamp('Seth West', 0, '2026-10-02');
  assert.equal(missing.burdenedRate, '42.08', 'a missing stored figure falls back to 4.83, not the list');
  assert.equal(missing.rateEstimated, true);
  ev(`CREW_HISTORY={id_cody:{events:[{type:'pay_change',date:'2026-06-01',rate:25.2,note:'Raise approved'}]}};`);
  const blank = stamp('Cody Faulkner', 3, '2026-05-01');
  assert.equal(blank.burdenedRate, '35.02', 'no amount in the note keeps today hourly');
  assert.equal(blank.rateEstimated, true);
  ev(`COSTING_SETTINGS=window.__cs; OVERHEAD=window.__oh; CREW_HISTORY={};`);
});

test('old unstamped logs cost exactly what they did before (as recorded)', async () => {
  await freshCrewAndSettings();
  const job = { id: 'j3', customer: 'Old', status: 'complete' };
  const ds = '2026-09-10';
  w.__a = [job, ds];
  // Plain day: stored all-in rate, unchanged
  const plainDay = ev(`jcGetBurdenedRate({crewIdx:0,burdenedRate:'41.12'}, window.__a[0], {}, window.__a[1])`);
  assert.equal(r2(plainDay), 41.12);
  const split = plain(ev(`jcEntryRate({crewIdx:0,burdenedRate:'41.12'}, window.__a[0], {}, window.__a[1])`));
  assert.equal(split.kind, 'legacy');
  assert.equal(r2(split.labor), r2(41.12 - 4.83));
  assert.equal(split.overhead, 4.83);
  // OT day: old code was stored × 1.5
  assert.equal(r2(ev(`jcGetBurdenedRate({crewIdx:0,burdenedRate:'41.12'}, window.__a[0], {overtimeWage:true}, window.__a[1])`)), r2(41.12 * 1.5));
  // Cash day: base hourly × multiplier, no overhead
  assert.equal(ev(`jcGetBurdenedRate({crewIdx:0,burdenedRate:'41.12'}, {cashWages:true,overtimeWage:true}, {}, window.__a[1])`), 30.25 * 1.5);
  // Old prevailing-wage job (no burden flag): flat PW rate, no overhead
  assert.equal(ev(`jcGetBurdenedRate({crewIdx:0,burdenedRate:'41.12'}, {prevailingWage:true,prevailingWageRate:44.7}, {}, window.__a[1])`), 44.7);
});

test('prevailing wage, cash and owner rules on direct-model days', async () => {
  await freshCrewAndSettings();
  const ds = '2026-10-20';
  ev(`window.__seth={crewIdx:0,name:'Seth West'}; jcStampEntryRates(window.__seth,'${ds}'); window.__will={crewIdx:2,name:'Will Bradford'}; jcStampEntryRates(window.__will,'${ds}');`);
  const mult = 1 + 0.062 + 0.0145 + 0.0362;
  const pwNew = plain(ev(`jcEntryRate(window.__seth,{prevailingWage:true,prevailingWageRate:44.7,prevailingWageBurden:true},{},'${ds}')`));
  assert.equal(r2(pwNew.labor), r2(44.7 * mult));
  assert.equal(pwNew.overhead, 15.32);
  const pwOld = plain(ev(`jcEntryRate(window.__seth,{prevailingWage:true,prevailingWageRate:44.7},{},'${ds}')`));
  assert.equal(pwOld.labor, 44.7, 'a PW job without the new flag stays unburdened');
  const cash = plain(ev(`jcEntryRate(window.__seth,{cashWages:true},{},'${ds}')`));
  assert.equal(cash.labor, 30.25);
  assert.equal(cash.overhead, 15.32, 'cash hours still carry overhead');
  const ot = plain(ev(`jcEntryRate(window.__seth,{},{overtimeWage:true},'${ds}')`));
  assert.equal(ot.labor, 50.49);
  const ownerCashOt = plain(ev(`jcEntryRate(window.__will,{cashWages:true,overtimeWage:true},{},'${ds}')`));
  assert.equal(ownerCashOt.labor, 40.27, "the owner's override applies on cash/OT days");
  // Re-cost mode prices an old legacy entry at today's rates (nothing written)
  const re = plain(ev(`jcEntryRate({crewIdx:0,burdenedRate:'41.12'},{},{},'2026-09-10','recost')`));
  assert.equal(re.labor, 40.27);
  assert.equal(r2(re.overhead), 15.32);
});

// ── Part B: job P&L lines, report, data guards ──
function putJob(job) {
  w.__job = job;
  ev('JOB_RECORDS.push(window.__job); _jcId=window.__job.id; _jrBaseline=JSON.parse(JSON.stringify(JOB_RECORDS));');
  state.settings.job_records = JSON.stringify(plain(ev('JOB_RECORDS')));
}
const lines = (id, mode) => plain(ev(`jcJobCostLines(getJobRecord(${JSON.stringify(id)}),${JSON.stringify(mode || 'recorded')})`));

test('job P&L: direct cost, gross margin, overhead, net, break-even, price for target, flag', async () => {
  await freshCrewAndSettings();
  const ds = '2026-10-20';
  ev(`window.__s={crewIdx:0,name:'Seth West'}; jcStampEntryRates(window.__s,'${ds}');`);
  putJob({ id: 'p1', customer: 'Flake Garage', status: 'complete', jobType: 'flake-good', value: '2000', startDate: ds, endDate: ds,
    supplierInvoices: [{ vendor: 'Supplier', amount: '500' }],
    dayLogs: { [ds]: { fullDay: true, crewPresent: [plain(w.__s)] } } });
  const L = lines('p1');
  assert.equal(L.labor, r2(8 * 40.27));
  assert.equal(L.overhead, r2(8 * 15.32));
  assert.equal(L.consPct, 16, 'flake default from settings (no 10% on the job)');
  assert.equal(L.consumables, 80);
  assert.equal(L.directCost, r2(322.16 + 500 + 80));
  assert.equal(L.grossProfit, r2(2000 - 902.16));
  assert.equal(L.netProfit, r2(2000 - 902.16 - 122.56));
  assert.equal(L.breakEven, r2(902.16 + 122.56));
  assert.equal(L.ownerCost, r2(8 * 17.25));
  assert.equal(L.priceForTarget, r2((902.16 + 122.56 + 138) / 0.85));
  assert.equal(L.flag, 'profitable');
  assert.equal(ev(`getJobRecord('p1').consumablesPct`), undefined, 'rendering never writes a default % onto the job');
  ev(`document.body.insertAdjacentHTML('beforeend','<div id=jc-costing-content></div>'); renderJobCosting();`);
  assert.equal(ev(`getJobRecord('p1').consumablesPct`), undefined);
  const cardText = ev(`document.querySelector('#jc-costing-content .jc-pnl-card').textContent`);
  const guideText = ev(`document.querySelector('#jc-costing-content .jc-pricing-guide').textContent`);
  const order = ['Revenue','Direct cost','Labor','Materials','Consumables','Mileage','Gross margin','Overhead','8.0 hrs × $15.32/hr','Net profit'];
  let pos = -1;
  for (const label of order) {
    const i = cardText.indexOf(label);
    assert.ok(i > pos, 'summary order: ' + label);
    pos = i;
  }
  assert.equal(cardText.includes('Net after overhead'), false);
  assert.equal(cardText.includes('Minimum GM to break even'), false);
  assert.equal(cardText.includes('Break-even price'), false);
  assert.equal(cardText.includes('Price for 15% net'), false);
  assert.match(cardText, /\$2,000\.00/);
  assert.match(cardText, /\$902\.16/);
  assert.match(cardText, /\$322\.16/);
  assert.match(cardText, /\$500\.00/);
  assert.match(cardText, /\$80\.00/);
  assert.match(cardText, /\$1,097\.84/);
  assert.match(cardText, /\$122\.56/);
  assert.match(cardText, /\$975\.28/);
  assert.equal(ev(`document.querySelectorAll('#jc-costing-content .jc-pnl-card .jc-pnl-net').length`), 1);
  assert.equal(ev(`document.querySelector('#jc-costing-content details.jc-pnl-details').open`), false);
  assert.match(ev(`document.querySelector('#jc-costing-content details.jc-pnl-details').textContent`), /After owner cost/);
  assert.match(ev(`document.querySelector('#jc-costing-content details.jc-pnl-details').textContent`), /\$17\.25/);
  assert.match(ev(`document.querySelector('#jc-costing-content details.jc-pnl-details').textContent`), /\$138\.00/);
  assert.equal(ev(`document.querySelector('#jc-costing-content .jc-pnl-card .jc-pricing-guide')`), null);
  assert.equal(ev(`document.querySelector('#jc-costing-content .jc-pricing-title').textContent`), 'Pricing guide for similar jobs');
  assert.ok(guideText.indexOf('Break-even price') < guideText.indexOf('Price for 15% net'));
  assert.match(guideText, /\$1,024\.72/);
  assert.match(guideText, /\$1,367\.91/);
  assert.equal(ev('jcProfitFlag(9.9)'), 'thin');
  assert.equal(ev('jcProfitFlag(-0.1)'), 'losing');
});

test('consumables: a saved 10% counts as unset, other saved % are kept, typed 10% sticks', async () => {
  await freshCrewAndSettings();
  putJob({ id: 'c1', customer: 'Old Polish', status: 'complete', jobType: 'concrete', value: '1000', consumablesPct: 10, startDate: '2026-08-03', endDate: '2026-08-03', dayLogs: {} });
  putJob({ id: 'c2', customer: 'Old Flake', status: 'complete', jobType: 'flake-good', value: '1000', startDate: '2026-08-03', endDate: '2026-08-03', dayLogs: {} });
  putJob({ id: 'c3', customer: 'Overlay 31', status: 'complete', jobType: 'overlay', value: '1000', consumablesPct: 31, startDate: '2026-08-03', endDate: '2026-08-03', dayLogs: {} });
  putJob({ id: 'c4', customer: 'Typed 10', status: 'complete', jobType: 'flake-good', value: '1000', consumablesPct: 10, consumablesPctSet: true, startDate: '2026-08-03', endDate: '2026-08-03', dayLogs: {} });
  putJob({ id: 'c5', customer: 'Other type', status: 'complete', jobType: 'commercial-bid-spec', value: '1000', startDate: '2026-08-03', endDate: '2026-08-03', dayLogs: {} });
  for (const mode of ['recorded', 'recost']) {
    assert.equal(lines('c1', mode).consPct, 51, 'saved 10 on a polish job → 51% (' + mode + ')');
    assert.equal(lines('c2', mode).consPct, 16, 'unset flake → 16% (' + mode + ')');
    assert.equal(lines('c3', mode).consPct, 31, 'any other saved % is kept (' + mode + ')');
    assert.equal(lines('c4', mode).consPct, 10, 'a 10 typed on purpose is kept (' + mode + ')');
    assert.equal(lines('c5', mode).consPct, 19, 'no system → settings default (' + mode + ')');
  }
  // Time & material: the bill keeps the % it was billed with (even an old 10%), in both views
  ev(`window.__s={crewIdx:0,name:'Seth West',burdenedRate:'41.12'}`);
  putJob({ id: 'tm1', customer: 'T&M Doors', status: 'complete', jobType: 'metallic', tmJob: true, tmLaborMarkup: 50, tmMaterialMarkup: 50, consumablesPct: 10,
    startDate: '2026-06-22', endDate: '2026-06-22', supplierInvoices: [{ vendor: 'S', amount: '100' }],
    dayLogs: { '2026-06-22': { fullDay: true, crewPresent: [plain(w.__s)] } } });
  const tmR = lines('tm1'), tmC = lines('tm1', 'recost');
  assert.equal(tmR.consPct, 16, 'cost side uses the default');
  assert.equal(tmR.revenue, r2(r2(8 * 41.12 * 1.5) + 150 + 10), 'billed: all-in labor +50%, materials +50%, consumables at the billed 10%');
  assert.equal(tmC.revenue, tmR.revenue, 're-costing never changes what was billed');
  ev(`_jcId='c2'; jcSetConsumablesPct('10');`);
  assert.equal(ev(`getJobRecord('c2').consumablesPctSet`), true);
  assert.equal(lines('c2').consPct, 10);
  ev(`jcResetConsumablesPct();`);
  assert.equal(lines('c2').consPct, 16);
  assert.equal(ev(`jcCostCategory(getJobRecord('c1'))`), 'polishing');
  assert.equal(ev(`jcCostCategory({jobType:'flake-good',prevailingWage:true})`), 'commercial');
  assert.equal(ev(`jcCostCategory({jobType:'flake-better'})`), 'res_flake');
  assert.equal(ev(`jcCostCategory({jobType:'overlay'})`), 'res_other');
  assert.equal(ev(`jcScopeSqft({scope:'848 SF Garage with small stem walls.'})`), 848);
  assert.equal(ev(`jcScopeSqft({scope:'about 1,250 sq ft'})`), 1250);
});

test('report: re-cost writes nothing, combined phases sum, worst-first sort', async () => {
  await freshCrewAndSettings();
  const mk = (id, cust, value, br, link) => putJob({ id, customer: cust, status: 'complete', jobType: 'flake-good', value: String(value), consumablesPct: 0, costLinkId: link,
    startDate: '2026-09-01', endDate: '2026-09-01', endDateX: 0, dayLogs: { '2026-09-01': { fullDay: true, crewPresent: [{ crewIdx: 0, name: 'Seth West', burdenedRate: br }] } } });
  mk('r1', 'GC Phase 1', 1000, '41.12', 'grp'); mk('r2', 'GC Phase 2', 500, '41.12', 'grp'); mk('r3', 'Loser', 100, '41.12');
  ev(`document.body.insertAdjacentHTML('beforeend','<div id=jc-cost-page-content></div>')`);
  const before = JSON.stringify(state.settings);
  ev('_jcrRecost=true; _jcrSort="worst"; renderJobCostingPage();');
  await new Promise(r => setTimeout(r, 30));
  assert.equal(JSON.stringify(state.settings), before, 're-cost mode saves nothing');
  const text = ev(`document.getElementById('jc-cost-page-content').textContent`);
  assert.ok(text.indexOf('Loser') < text.indexOf('GC Phase 1'), 'worst net % first');
  assert.ok(text.includes('Combined — 2 phases'));
  ev('_jcrRecost=false; _jcrSort="finish"; renderJobCostingPage();');
  // Combined row = sum of its phases (as recorded: 8h × (41.12 − 4.83) labor + 8h × 4.83 overhead each)
  const a = lines('r1'), b = lines('r2');
  const s = plain(ev(`_jcSumCostRows([jcJobCostLines(getJobRecord('r1')),jcJobCostLines(getJobRecord('r2'))])`));
  assert.equal(s.revenue, 1500);
  assert.equal(s.overhead, r2(a.overhead + b.overhead));
  assert.equal(s.netProfit, r2(a.netProfit + b.netProfit));
  assert.equal(r2(a.labor + a.overhead), r2(8 * 41.12), 'as recorded: same all-in cost as before');
});

test('a one-person day does not nag for an owner entry, and logged owner hours still cost', async () => {
  await freshCrewAndSettings();
  putJob({ id: 'g1', customer: 'Solo', status: 'in_progress', jobType: 'flake-good', value: '3000', startDate: '2026-09-02', endDate: '2026-09-03',
    dayLogs: {
      '2026-09-02': { startTime: '7:00 AM', endTime: '3:00 PM', crewPresent: [{ crewIdx: 4, name: 'Hunter Schuler', burdenedRate: '33.59' }] },
      '2026-09-03': { noWork: true, crewPresent: [] },
    } });
  ev(`document.body.insertAdjacentHTML('beforeend','<div id=jc-costing-content></div><div id=jc-cost-page-content></div>'); _jcId='g1'; renderJobCosting(); renderJobCostingPage();`);
  const card = ev(`document.getElementById('jc-costing-content').textContent`);
  const report = ev(`document.getElementById('jc-cost-page-content').textContent`);
  assert.equal(card.includes('Owner on site?'), false);
  assert.equal(card.includes('no owner entry'), false);
  assert.equal(report.includes('solo day'), false);
  assert.ok(card.includes('No Work Completed'));
  const before = lines('g1');
  assert.equal(before.ownerHours, 0);
  // Will logged himself the normal way. His hours still cost at the stamped field rate.
  ev(`getJobRecord('g1').dayLogs['2026-09-02'].crewPresent.push({crewIdx:2,name:'Will Bradford',startTime:'7:00 AM',endTime:'3:00 PM',directRate:'40.27',overheadRate:'4.83'});`);
  const L = lines('g1');
  assert.equal(L.ownerHours, 8);
  assert.equal(L.labor, r2(before.labor + 8 * 40.27));
  assert.equal(L.overhead, r2(before.overhead + 8 * 4.83));
  ev('renderJobCosting();');
  const unfinished = ev(`document.getElementById('jc-costing-content').textContent`);
  assert.equal(unfinished.includes('Owner on site?'), false);
  assert.equal(unfinished.includes('Minimum GM to break even'), false);
  assert.ok(unfinished.includes('Net profit'));
  assert.ok(unfinished.includes('Pricing guide for similar jobs'));
  assert.ok(unfinished.includes('Will Bradford'));
});

test('saving a crew member writes back every existing column value', async () => {
  await freshCrewAndSettings();
  for (let i = 0; i < CREW_ROWS.length; i++) {
    state.patches = [];
    await ev(`dbSaveCrew(CREW_DATA[${i}], ${i})`);
    assert.equal(state.patches.length, 1);
    const sent = state.patches[0].body;
    const orig = CREW_ROWS[i];
    for (const [k, v] of Object.entries(orig)) {
      if (k === 'id') continue;
      assert.deepEqual(sent[k], v, `${orig.full_name}: column ${k}`);
    }
  }
});

test('a failed or unreadable costing_settings read stops stamping', async () => {
  await freshCrewAndSettings({ settings: { costing_settings: 'not json' } });
  assert.equal(ev('_costingSettingsLoadOk'), false);
  ev(`window.__c={crewIdx:0,name:'Seth West'}; jcStampEntryRates(window.__c,'2026-10-20');`);
  assert.equal(ev('window.__c.directRate'), undefined);
  assert.equal(state.settings.costing_settings, 'not json', 'a bad row is never overwritten by the seed');
});

test('crew cannot write costing_settings (it is not on the crew settings allowlist)', () => {
  const sql = fs.readFileSync(path.join(root, 'supabase/migrations/20261009143000_rls_pin_auth_private_storage.sql'), 'utf8');
  const lists = [...sql.matchAll(/key IN \(([^)]*)\)/g)].map(m => m[1]);
  assert.ok(lists.length >= 3, 'found the crew allowlists');
  for (const l of lists) assert.ok(!l.includes('costing_settings'), 'crew allowlist must not include costing_settings');
  const mig = fs.readFileSync(path.join(root, 'supabase/migrations/20261020120000_crew_costing_columns.sql'), 'utf8');
  assert.ok(!/\bDROP\b|\bRENAME\b|job_records/i.test(mig.replace(/--.*$/gm, '')), 'migration only adds columns');
});

test('a crew person past the five seed names is locked on the request forms', async () => {
  const extra = { ...base, id: 'rls', full_name: 'RLS Test Crew', first_name: 'RLS Test', last_name: 'Crew', hourly: '19.00', phone: '555-0100', sort_order: 5, is_owner: false, specialties: '[]' };
  state.crewRows = plain(CREW_ROWS).concat([extra]);
  ev(`localStorage.setItem('fpRole','crew'); localStorage.setItem('fpClockCrew','5'); localStorage.setItem('fpCvCrew','5');`);
  await ev('loadCrew()');
  const read = (id) => ev(`(function(){ const sel=document.getElementById('${id}'); _fillCrewNameSelect(sel,-1); return [sel.options.length, sel.value, sel.options[0]&&sel.options[0].text, sel.disabled].join('|'); })()`);
  assert.equal(read('ptoreq-crew'), '1|5|RLS Test Crew|true');
  assert.equal(read('mrq-crew'), '1|5|RLS Test Crew|true');
  assert.equal(ev('CREW_DATA[5].hourly'), '');
  assert.equal(ev('CREW_DATA[5].phone'), '');
  assert.equal(ev('CREW[0].full'), 'Seth West');
  ev(`localStorage.removeItem('fpRole'); localStorage.removeItem('fpClockCrew'); CREW_DATA.length=5; CREW.length=5;`);
  state.crewRows = plain(CREW_ROWS);
  await ev('loadCrew()');
});

test('a saved unit cost of 0 is priced from the kit, and a blank crew price is not stamped as 0', async () => {
  await freshCrewAndSettings();
  const ds = '2026-10-31';
  ev(`MATERIALS.splice(0, MATERIALS.length,
    { db_id: 'sable', name: 'Epoxy -  DT454 - Sable', unit: '15 Gallon', price: '700' },
    { db_id: 'flake', name: 'Flake - Shale', unit: 'Lbs', price: '2.7' },
    { db_id: 'kit', name: 'TEST Kit Urethane S248', unit: '1.075 Gallon', price: '212.30' }
  );`);
  assert.equal(ev(`unitPackSize('15 Gallon')`), 15);
  assert.equal(ev(`unitPackSize('1.075 Gallon')`), 1.075);
  putJob({
    id: 'zero-cost', customer: 'Haeffner - Pool House Garage', status: 'in_progress', value: '1000',
    startDate: ds, endDate: ds,
    dayLogs: { [ds]: { materialsUsed: [
      { matIdx: 0, name: 'Epoxy -  DT454 - Sable', qty: '6', usageUnit: 'Gallon', matId: 'sable', unitCost: 0 },
      { matIdx: 1, name: 'Flake - Shale', qty: '157', usageUnit: 'Lbs', matId: 'flake', unitCost: 2.7 },
      { matIdx: 2, name: 'TEST Kit Urethane S248', qty: '1.075', usageUnit: 'Gallon', matId: 'kit' },
    ] } },
  });
  const byName = (L) => Object.fromEntries(L.matRows.map(r => [r.name, r]));
  let rows = byName(lines('zero-cost'));
  assert.equal(rows['Epoxy -  DT454 - Sable'].unitCost, 46.67);
  assert.equal(rows['Epoxy -  DT454 - Sable'].cost, 280.02);
  assert.equal(rows['Epoxy -  DT454 - Sable'].pkgNote, '$700.00/15 Gallon');
  assert.equal(rows['Flake - Shale'].unitCost, 2.7);
  assert.equal(rows['Flake - Shale'].cost, r2(157 * 2.7));
  assert.equal(rows['TEST Kit Urethane S248'].unitCost, 197.49);
  assert.equal(rows['TEST Kit Urethane S248'].cost, 212.3);
  // The zero was not rewritten on the job. Costing only reads it as missing.
  assert.equal(ev(`getJobRecord('zero-cost').dayLogs['${ds}'].materialsUsed[0].unitCost`), 0);
  ev(`_jcId='zero-cost'; renderJobCosting();`);
  const card = ev(`document.getElementById('jc-costing-content').textContent`);
  assert.match(card, /\$280\.02/);
  assert.match(card, /\$700\.00\/15 Gallon/);
  assert.match(card, /\$423\.90/);
  // A real stamp still wins after the list price changes.
  ev(`MATERIALS[1].price='9.00';`);
  rows = byName(lines('zero-cost'));
  assert.equal(rows['Flake - Shale'].cost, r2(157 * 2.7));
  ev(`MATERIALS[1].price='2.7';`);
  // String "0" is the same miss. A positive stamp is left alone.
  ev(`getJobRecord('zero-cost').dayLogs['${ds}'].materialsUsed[0].unitCost='0';`);
  rows = byName(lines('zero-cost'));
  assert.equal(rows['Epoxy -  DT454 - Sable'].cost, 280.02);

  // Crew session: the price list is blank, so entering a quantity must not save 0.
  ev(`MATERIALS.forEach(m=>{ m.price=''; }); localStorage.setItem('fpRole','crew');`);
  ev(`getJobRecord('zero-cost').dayLogs['${ds}'].materialsUsed.push({ matIdx: 0, name: 'Epoxy -  DT454 - Sable', qty: '', usageUnit: 'Gallon', matId: 'sable' });`);
  const idx = ev(`getJobRecord('zero-cost').dayLogs['${ds}'].materialsUsed.length-1`);
  ev(`jcLogSetMaterial('${ds}', ${idx}, 'qty', '4');`);
  assert.equal(ev(`getJobRecord('zero-cost').dayLogs['${ds}'].materialsUsed[${idx}].unitCost`), undefined);
  const dayHtml = ev(`jcDayMatsHtml('${ds}', getJobRecord('zero-cost').dayLogs['${ds}'])`);
  assert.equal(dayHtml.includes('$'), false);
  assert.equal(dayHtml.includes('700'), false);
  // An office quantity with the price loaded still stamps price ÷ kit size.
  ev(`localStorage.removeItem('fpRole'); MATERIALS[0].price='700';`);
  ev(`jcLogSetMaterial('${ds}', 0, 'qty', '6');`);
  assert.equal(ev(`getJobRecord('zero-cost').dayLogs['${ds}'].materialsUsed[0].unitCost`), 700 / 15);
});

test('logged units convert into the priced unit, and a mismatch is not costed', async () => {
  await freshCrewAndSettings();
  const ds = '2026-11-18';
  ev(`MATERIALS.splice(0, MATERIALS.length,
    { db_id: 'rs', name: 'Rapid Set 100', unit: '2 Gallon', price: '93.32' },
    { db_id: 'gal', name: 'Polyurea', unit: 'Gallon', price: '80' },
    { db_id: 'kit', name: 'Urethane Kit', unit: '1.075 Gallon', price: '212.30' },
    { db_id: 'stick', name: 'Wall Base', unit: '4-ft stick', price: '8' },
    { db_id: 'sand', name: 'Broadcast Sand', unit: 'Lbs', price: '2.50' },
    { db_id: 'e15', name: 'Epoxy 15', unit: '15 Gallon', price: '700' }
  );`);
  // 32 fl oz = 0.25 gal. $93.32 / 2 gal = $46.66/gal. 0.25 * 46.66 = $11.67.
  assert.equal(ev(`jcFmtMeasure(32/128)`), '0.25');
  assert.equal(ev(`jcFmtMeasure(22/4)`), '5.5');
  const oz = plain(ev(`jcMaterialUsage(32, 'Oz', '2 Gallon')`));
  assert.equal(oz.ok, true);
  assert.equal(oz.baseQty, 0.25);
  assert.equal(plain(ev(`jcMaterialUsage(1, 'Quart', 'Gallon')`)).baseQty, 0.25);
  assert.equal(plain(ev(`jcMaterialUsage(1, 'Pint', 'Gallon')`)).baseQty, 0.125);
  assert.equal(plain(ev(`jcMaterialUsage(1, 'Gallons ', '2 Gallon')`)).mode, 'plain');
  assert.equal(plain(ev(`jcMaterialUsage(1, 'Kits', '1.075 Gallon')`)).mode, 'package');
  assert.equal(plain(ev(`jcMaterialUsage(1, 'EA', '4-ft stick')`)).mode, 'package');
  assert.equal(plain(ev(`jcMaterialUsage(8, 'Oz', 'Lbs')`)).ok, false);
  assert.equal(plain(ev(`jcMaterialUsage(1, 'Ea', 'Gallon')`)).ok, false);

  putJob({
    id: 'units', customer: 'Wallace - Garage', status: 'complete', value: '4000',
    startDate: ds, endDate: ds,
    dayLogs: { [ds]: { materialsUsed: [
      { matIdx: 0, name: 'Rapid Set 100', qty: '32', usageUnit: 'Oz', matId: 'rs', unitCost: 46.66 },
      { matIdx: 0, name: 'Rapid Set 100', qty: '1', usageUnit: 'Gallon', matId: 'rs', unitCost: 46.66 },
      { matIdx: 1, name: 'Polyurea', qty: '1', usageUnit: 'Quart', matId: 'gal' },
      { matIdx: 1, name: 'Polyurea', qty: '1', usageUnit: 'Pint', matId: 'gal' },
      { matIdx: 1, name: 'Polyurea', qty: '1', usageUnit: 'Gallons', matId: 'gal' },
      { matIdx: 1, name: 'Polyurea', qty: '1', usageUnit: 'Gallons ', matId: 'gal' },
      { matIdx: 3, name: 'Wall Base', qty: '22', usageUnit: 'LF', matId: 'stick' },
      { matIdx: 3, name: 'Wall Base', qty: '22', usageUnit: 'LF', matId: 'stick' },
      { matIdx: 3, name: 'Wall Base', qty: '30', usageUnit: 'LF', matId: 'stick' },
      { matIdx: 3, name: 'Cove Base', qty: '1', usageUnit: 'Ea', matId: 'stick' },
      { matIdx: 3, name: 'Cove Base', qty: '2', usageUnit: 'EA', matId: 'stick' },
      { matIdx: 2, name: 'Urethane Kit', qty: '2', usageUnit: 'Kits', matId: 'kit', unitCost: 197.49 },
      { matIdx: 4, name: 'Broadcast Sand', qty: '16', usageUnit: 'Oz', matId: 'sand', unitCost: 2.5 },
      { matIdx: 5, name: 'Epoxy 15', qty: '6', usageUnit: 'Gallon', matId: 'e15', unitCost: 0 },
    ] } },
  });
  const savedBefore = ev(`JSON.stringify(getJobRecord('units').dayLogs)`);
  const L = lines('units');
  assert.equal(ev(`JSON.stringify(getJobRecord('units').dayLogs)`), savedBefore, 'costing does not rewrite the log');
  const row = (name, unit) => L.matRows.find(r => r.name === name && (unit == null || r.unit === unit));
  const rapidOz = row('Rapid Set 100', 'Oz');
  assert.equal(rapidOz.cost, 11.67);
  assert.equal(rapidOz.note, '= 0.25 gal');
  assert.equal(rapidOz.unitCost, 46.66);
  assert.equal(row('Rapid Set 100', 'Gallon').cost, 46.66);
  assert.equal(row('Polyurea', 'Quart').cost, 20);
  assert.equal(row('Polyurea', 'Pint').cost, 10);
  const gallons = L.matRows.find(r => r.name === 'Polyurea' && r.unit !== 'Quart' && r.unit !== 'Pint');
  assert.equal(gallons.totalQty, 2);
  assert.equal(gallons.cost, 160);
  const wall = row('Wall Base');
  assert.equal(wall.totalQty, 74);
  assert.equal(wall.cost, 148);
  assert.equal(wall.note, '= 18.5 sticks');
  const cove = row('Cove Base');
  assert.equal(cove.totalQty, 3);
  assert.equal(cove.cost, 24);
  assert.equal(row('Urethane Kit').cost, 424.6);
  assert.equal(row('Urethane Kit').unitCost, 212.3);
  const sand = row('Broadcast Sand');
  assert.equal(sand.review, true);
  assert.equal(sand.cost, 0);
  assert.equal(row('Epoxy 15').cost, 280.02);
  assert.equal(row('Epoxy 15').unitCost, 46.67);
  const priced = L.matRows.filter(r => !r.review).reduce((s, r) => s + r.cost, 0);
  assert.equal(L.materials, r2(priced));
  assert.equal(L.matReviewCount, 1);
  assert.ok(Math.abs(L.materials - (11.67 + 1493.12)) > 100, 'ounces are not priced as gallons');

  ev(`MATERIALS[0].price='200';`);
  const held = lines('units');
  assert.equal(held.matRows.find(r => r.name === 'Rapid Set 100' && r.unit === 'Oz').cost, 11.67);
  ev(`MATERIALS[0].price='93.32';`);

  ev(`document.body.insertAdjacentHTML('beforeend','<div id=jc-costing-content></div><div id=jc-cost-page-content></div>');`);
  ev(`_jcId='units'; renderJobCosting();`);
  const card = ev(`document.getElementById('jc-costing-content').textContent`);
  assert.match(card, /\$11\.67/);
  assert.match(card, /0\.25 gal/);
  assert.match(card, /18\.5 sticks/);
  assert.match(card, /\$280\.02/);
  assert.match(card, /needs a unit check/);
  assert.match(card, /Review/);
  assert.equal(card.includes('$1,493.12'), false);
  assert.equal(card.includes('$46.66/Oz'), false);
  assert.equal(card.includes('$2.50/Oz'), false);
  ev(`renderJobCostingPage();`);
  assert.match(ev(`document.getElementById('jc-cost-page-content').textContent`), /unit check/);

  // No matId: still qty × the saved rate. Not converted from the catalog.
  putJob({
    id: 'nomid', customer: 'Unlinked', status: 'in_progress', value: '100',
    startDate: ds, endDate: ds,
    dayLogs: { [ds]: { materialsUsed: [
      { matIdx: -1, name: 'Rapid Set 100', qty: '32', usageUnit: 'Oz', unitCost: 46.66 },
    ] } },
  });
  const loose = lines('nomid');
  assert.equal(loose.matRows[0].cost, r2(32 * 46.66));
  assert.equal(loose.matReviewCount, 0);

  const legacyLine = { matIdx: -1, name: 'Custom', qty: '1', usageUnit: 'bucket' };
  const legacyBefore = JSON.stringify(legacyLine);
  const probe = plain(ev(`(function(){
    const line = ${legacyBefore};
    const html = jcDayMatsHtml('${ds}', {materialsUsed:[
      {matIdx:0,name:'Rapid Set 100',qty:'32',usageUnit:'Oz',matId:'rs'},
      {matIdx:4,name:'Broadcast Sand',qty:'4',usageUnit:'Lbs',matId:'sand'},
      line
    ]});
    const wrap=document.createElement('div');
    wrap.innerHTML=html;
    const selects=[...wrap.querySelectorAll('select.jc-mat-unit')].map(s=>[...s.options].map(o=>o.textContent));
    const picks=[...wrap.querySelectorAll('select.jc-mat-pick')].map(s=>s.selectedOptions[0]&&s.selectedOptions[0].textContent);
    return {
      selects,
      dollars: html.includes('$'),
      custom: !!wrap.querySelector('input.jc-mat-unit'),
      customOption: html.includes('— Custom —') || html.includes('value="custom"'),
      nameBox: !!wrap.querySelector('input.jc-mat-name') || html.includes('Material name'),
      placeholder: (wrap.querySelector('select.jc-mat-pick option[value=""]')||{}).textContent||'',
      savedName: (wrap.querySelector('.jc-mat-saved')||{}).textContent||'',
      picks,
      prompts: wrap.querySelectorAll('.jc-mat-prompt').length,
      line: line
    };
  })()`));
  assert.deepEqual(probe.selects[0], ['Gallon', 'Quart', 'Pint', 'Oz', 'Kit']);
  assert.deepEqual(probe.selects[1], ['Lbs']);
  assert.equal(probe.dollars, false);
  assert.equal(probe.custom, true);
  assert.equal(probe.customOption, false);
  assert.equal(probe.nameBox, false);
  assert.equal(probe.placeholder, 'Material Selection');
  assert.equal(probe.savedName, 'Custom');
  assert.deepEqual(probe.picks, ['Rapid Set 100', 'Broadcast Sand']);
  assert.equal(probe.prompts, 0);
  assert.equal(JSON.stringify(probe.line), legacyBefore);

  ev(`_jcId='units'; jcLogPickMaterial('${ds}', 0, {value:'0'});`);
  assert.equal(ev(`getJobRecord('units').dayLogs['${ds}'].materialsUsed[0].usageUnit`), 'Gallon');
  ev(`jcLogPickMaterial('${ds}', 0, {value:'3'});`);
  const stickChoices = plain(ev(`jcUsageUnitChoices('4-ft stick')`));
  assert.deepEqual(stickChoices, ['LF', 'Ea']);
  assert.equal(ev(`getJobRecord('units').dayLogs['${ds}'].materialsUsed[0].usageUnit`), '4-ft stick');
  const kept = ev(`JSON.stringify(getJobRecord('units').dayLogs['${ds}'].materialsUsed[0])`);
  ev(`jcLogPickMaterial('${ds}', 0, {value:'custom'});`);
  ev(`jcLogPickMaterial('${ds}', 0, {value:''});`);
  assert.equal(ev(`JSON.stringify(getJobRecord('units').dayLogs['${ds}'].materialsUsed[0])`), kept);

  // A new row is not a saved material until a list item is chosen. Save says so and writes nothing.
  const beforeLogs = ev(`JSON.stringify(getJobRecord('units').dayLogs)`);
  ev(`Object.keys(_jcMatDrafts).forEach(k=>delete _jcMatDrafts[k]);`);
  ev(`jcLogAddMat('${ds}');`);
  assert.equal(ev(`JSON.stringify(getJobRecord('units').dayLogs)`), beforeLogs);
  assert.equal(ev(`jcJobHasMaterialDraft()`), true);
  const draftHtml = ev(`jcDayMatsHtml('${ds}', getJobRecord('units').dayLogs['${ds}'])`);
  assert.match(draftHtml, /Material Selection/);
  assert.match(draftHtml, /Pick a material\./);
  assert.equal(draftHtml.includes('— Custom —'), false);
  assert.equal(draftHtml.includes('jc-mat-name'), false);
  assert.equal(draftHtml.includes('$'), false);
  await ev(`saveJobCard()`);
  assert.equal(ev(`JSON.stringify(getJobRecord('units').dayLogs)`), beforeLogs);
  assert.match(ev(`document.body.textContent`), /Pick a material\./);

  const draftIdx = ev(`getJobRecord('units').dayLogs['${ds}'].materialsUsed.length`);
  ev(`jcLogSetMaterial('${ds}', ${draftIdx}, 'qty', '3');`);
  ev(`jcLogSetMaterial('${ds}', ${draftIdx}, 'name', 'typed name');`);
  ev(`jcLogPickMaterial('${ds}', ${draftIdx}, {value:'0'});`);
  const added = plain(ev(`getJobRecord('units').dayLogs['${ds}'].materialsUsed.slice(-1)[0]`));
  assert.equal(added.name, 'Rapid Set 100');
  assert.equal(added.matId, 'rs');
  assert.equal(added.matIdx, 0);
  assert.equal(added.qty, '3');
  assert.equal(added.usageUnit, 'Gallon');
  assert.equal(ev(`jcJobHasMaterialDraft()`), false);
  assert.equal(ev(`getJobRecord('units').dayLogs['${ds}'].materialsUsed.some(m=>!String(m.name||'').trim())`), false);

  // An already-saved free-typed name stays put, including when something tries to rename it.
  putJob({
    id: 'old-custom', customer: 'Old Custom', status: 'in_progress', value: '100',
    startDate: ds, endDate: ds,
    dayLogs: { [ds]: { materialsUsed: [
      { matIdx: -1, name: 'Shop mix', qty: '2', usageUnit: 'bucket' }
    ] } }
  });
  ev(`_jcId='old-custom'; jcLogSetMaterial('${ds}', 0, 'name', 'Renamed');`);
  const oldLine = plain(ev(`getJobRecord('old-custom').dayLogs['${ds}'].materialsUsed[0]`));
  assert.equal(oldLine.name, 'Shop mix');
  assert.equal(oldLine.matIdx, -1);
  assert.equal(oldLine.qty, '2');
  assert.equal(oldLine.usageUnit, 'bucket');
  assert.equal(oldLine.matId, undefined);
  const oldHtml = ev(`jcDayMatsHtml('${ds}', getJobRecord('old-custom').dayLogs['${ds}'])`);
  assert.match(oldHtml, /Shop mix/);
  assert.equal(oldHtml.includes('— Custom —'), false);
  assert.equal(oldHtml.includes('jc-mat-name'), false);
  assert.equal(ev(`JSON.stringify(getJobRecord('old-custom').dayLogs['${ds}'].materialsUsed[0])`), JSON.stringify(oldLine));
  const oldCost = lines('old-custom');
  assert.equal(oldCost.matRows[0].name, 'Shop mix');
  assert.equal(oldCost.matRows[0].review, false);
});

test('planned material units keep 4-ft stick and Gallon through display and save', async () => {
  await freshCrewAndSettings();
  ev(`MATERIALS.splice(0, MATERIALS.length,
    {name:'VPI Wall Base', unit:'4-ft stick', price:'8'},
    {name:'Dur-A-Flex Urethane', unit:'Gallon', price:'78'},
    {name:'ArmorSeal', unit:'2 Gallon', price:'90'}
  );`);
  putJob({
    id: 'plan-units', customer: 'Unit Job', status: 'in_progress', value: '1000',
    startDate: '2026-10-20', endDate: '2026-10-20', jobType: 'epoxy',
    plannedMaterials: [
      { name: 'VPI Wall Base', qty: '12', unit: '4-ft stick' },
      { name: 'Dur-A-Flex Urethane', qty: '2', unit: 'Gallon' },
    ],
  });
  ev(`document.getElementById('jc-customer').value='Unit Job';`);
  ev(`document.getElementById('jc-phone').value='';`);
  ev(`document.getElementById('jc-address').value='';`);
  ev(`document.getElementById('jc-scope').value='';`);
  ev(`document.getElementById('jc-jobtype').innerHTML='<option value="epoxy">Epoxy</option>';`);
  ev(`document.getElementById('jc-jobtype').value='epoxy';`);
  ev(`document.getElementById('jc-value').value='1000';`);
  ev('jcRenderMaterials()');
  const shown = plain(ev(`(() => {
    const sel = i => document.getElementById('jc-mat-unit-'+i);
    const opts = i => [...sel(i).options].map(o => o.value);
    return {
      v0: sel(0).value, t0: sel(0).selectedOptions[0].textContent, o0: opts(0),
      v1: sel(1).value, t1: sel(1).selectedOptions[0].textContent, o1: opts(1),
    };
  })()`));
  assert.equal(shown.v0, '4-ft stick');
  assert.equal(shown.t0, '4-ft stick');
  assert.equal(shown.v1, 'Gallon');
  assert.equal(shown.t1, 'Gallon');
  assert.ok(shown.o0.includes('4-ft stick'));
  assert.ok(shown.o0.includes('Gallon'));
  assert.ok(shown.o0.includes('2 Gallon'));
  assert.ok(shown.o1.includes('Gallons'));
  assert.notEqual(shown.v1, 'Gallons');
  // The control's current value is what a change or a form read would write.
  // It must be the stored unit, not the old first option.
  ev(`jcMatSet(0,'unit', document.getElementById('jc-mat-unit-0').value);`);
  ev(`jcMatSet(1,'unit', document.getElementById('jc-mat-unit-1').value);`);
  ev(`jcMatSet(0,'qty','13');`);
  const beforeSave = plain(ev(`getJobRecord('plan-units').plannedMaterials`));
  assert.equal(beforeSave[0].unit, '4-ft stick');
  assert.equal(beforeSave[1].unit, 'Gallon');
  await ev('saveJobCard()');
  const saved = JSON.parse(state.settings.job_records).find(j => j.id === 'plan-units');
  assert.equal(saved.plannedMaterials[0].unit, '4-ft stick');
  assert.equal(saved.plannedMaterials[1].unit, 'Gallon');
  assert.equal(saved.plannedMaterials[0].qty, '13');
  assert.equal(saved.plannedMaterials[1].qty, '2');

  // Picking the wall base fills 4-ft stick. It does not leave the Gallons default.
  ev(`_jcId='plan-units'; jcAddMaterial();`);
  const added = ev(`getJobRecord('plan-units').plannedMaterials.length-1`);
  assert.equal(ev(`getJobRecord('plan-units').plannedMaterials[${added}].unit`), 'Gallons');
  ev(`jcMatPick(${added}, 'VPI Wall Base');`);
  assert.equal(ev(`getJobRecord('plan-units').plannedMaterials[${added}].unit`), '4-ft stick');
  assert.equal(ev(`document.getElementById('jc-mat-unit-${added}').value`), '4-ft stick');
  ev(`jcMatPick(${added}, 'Dur-A-Flex Urethane');`);
  assert.equal(ev(`getJobRecord('plan-units').plannedMaterials[${added}].unit`), 'Gallon');
  assert.equal(ev(`document.getElementById('jc-mat-unit-${added}').value`), 'Gallon');
});

test('no page errors', () => {
  assert.deepEqual(consoleErrors.filter(e => !/fetch|network|Not implemented|loadCostingSettings: saved value is not usable/i.test(e)), []);
});
