import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './src/index.mjs';
const site = 'https://ziyi510.github.io';
const day = 86400000;
function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  t.after(() => db.close());
  const clock = { now: 1800000000000 };
  t.mock.method(Date, 'now', () => clock.now);
  const env = { SITE_ORIGIN: site, IP_HASH_SECRET: 'test-only-secret', VISIT_WINDOW_SECONDS: '86400', DB: {
    prepare(sql) { return { sql, values: [], bind(...values) { this.values = values; return this; },
      async run() { return env.DB.batch([this]); } }; },
    async batch(items) {
      db.exec('BEGIN');
      try {
        const results = items.map(({ sql, values }) => ({ results: db.prepare(sql).all(
          Object.fromEntries(values.map((value, i) => [String(i + 1), value]))
        ) }));
        db.exec('COMMIT');
        return results;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
  } };
  return { db, env, clock, count: () => db.prepare("SELECT n FROM totals WHERE name = 'pageviews'").get().n };
}
function visit(ip = '192.0.2.1', origin = site) {
  const request = new Request('https://example.workers.dev/api/visit', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0', 'CF-Connecting-IP': ip },
    body: JSON.stringify({ first: false }), // Cached clients cannot override server-side counting.
  });
  request.cf = { country: 'SG', city: 'Singapore', latitude: '1.3521', longitude: '103.8198', asn: 7473, asOrganization: 'Singtel' };
  return request;
}
async function stats(env) {
  return worker.fetch(new Request('https://example.workers.dev/api/visitors'), env);
}
test('same IP counts once, refresh does not extend window, exact 24h counts again', async t => {
  const { env, clock, count, db } = setup(t);
  assert.equal((await worker.fetch(visit(), env)).status, 204);
  const first = clock.now;
  clock.now = first + day - 1;
  await worker.fetch(visit(), env);
  assert.equal(count(), 1);
  assert.equal(db.prepare('SELECT last_counted FROM visit_dedupe').get().last_counted, first);
  clock.now = first + day;
  await worker.fetch(visit(), env);
  assert.equal(count(), 2);
  assert.equal((await (await stats(env)).json()).visits, 2);
});
test('simultaneous requests from one IP count once; another IP counts separately', async t => {
  const { env, count, db } = setup(t);
  await Promise.all(Array.from({ length: 20 }, () => worker.fetch(visit(), env)));
  assert.equal(count(), 1);
  await worker.fetch(visit('2001:db8::1'), env);
  assert.equal(count(), 2);
  const rows = db.prepare('SELECT * FROM visit_dedupe').all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => /^[a-f0-9]{64}$/.test(row.ip_hash)));
  assert.ok(!JSON.stringify(rows).includes('192.0.2.1'));
  const data = await (await stats(env)).json();
  assert.equal(data.visits, 2);
  assert.deepEqual(data.places[0], { city: 'Singapore', cc: 'SG', lat: 1.35, lon: 103.82, n: 2 });
  assert.ok(!JSON.stringify(data).includes('ip_hash'));
});
test('preflight, forbidden origins, bots, missing IP and missing secret never count', async t => {
  const { env, count } = setup(t);
  const allowed = await worker.fetch(new Request('https://example.workers.dev/api/visit', { method: 'OPTIONS', headers: { Origin: site } }), env);
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get('Access-Control-Allow-Origin'), site);
  assert.equal((await worker.fetch(visit('192.0.2.1', 'http://localhost:4000'), env)).status, 403);
  const bot = visit(); bot.headers.set('User-Agent', 'Googlebot');
  assert.equal((await worker.fetch(bot, env)).status, 204);
  const missing = visit(); missing.headers.delete('CF-Connecting-IP');
  assert.equal((await worker.fetch(missing, env)).status, 400);
  assert.equal((await worker.fetch(visit(), { ...env, IP_HASH_SECRET: '' })).status, 503);
  assert.equal(count(), 0);
});
test('unknown locations count but are not plotted; existing totals survive migration', async t => {
  const { env, db, count } = setup(t);
  db.exec("UPDATE totals SET n = 8 WHERE name = 'pageviews'");
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  assert.equal(count(), 8);
  const request = visit(); request.cf = {};
  await worker.fetch(request, env);
  const response = await stats(env);
  assert.deepEqual(await response.json(), { pageviews: 9, visits: 1, places: [] });
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
});
test('expired digests are removed on subsequent traffic', async t => {
  const { env, db, clock, count } = setup(t);
  await worker.fetch(visit(), env);
  clock.now += day;
  await worker.fetch(visit('192.0.2.2'), env);
  assert.equal(count(), 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM visit_dedupe').get().n, 1);
});
test('a failed location write rolls back both the counter and dedupe claim', async t => {
  const { env, db, count } = setup(t);
  db.exec("CREATE TRIGGER fail_place BEFORE INSERT ON places BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  await assert.rejects(worker.fetch(visit(), env), /test failure/);
  assert.equal(count(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM visit_dedupe').get().n, 0);
  db.exec('DROP TRIGGER fail_place');
  await worker.fetch(visit(), env);
  assert.equal(count(), 1);
});
test('visits from cloud networks are skipped and only tallied per network', async t => {
  const { env, db, count } = setup(t);
  for (const ip of ['198.51.100.1', '198.51.100.2']) {
    const crawler = visit(ip);
    crawler.headers.set('Accept-Language', 'en-US,en;q=0.9');
    crawler.cf = { country: 'US', city: 'Council Bluffs', latitude: '41.26', longitude: '-95.86', asn: 396982, asOrganization: 'Google Cloud' };
    assert.equal((await worker.fetch(crawler, env)).status, 204);
  }
  assert.equal(count(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM places').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM visit_dedupe').get().n, 0);
  assert.deepEqual({ ...db.prepare('SELECT asn, lang, org, n FROM skipped_networks').get() }, { asn: 396982, lang: 'en-US', org: 'Google Cloud', n: 2 });
  await worker.fetch(visit(), env);
  assert.equal(count(), 1);
});
test('every listed site origin may count, and CORS echoes the matching one', async t => {
  const { env, count } = setup(t);
  const both = { ...env, SITE_ORIGIN: 'https://yang-ziyi.com, ' + site };
  const preflight = await worker.fetch(new Request('https://example.workers.dev/api/visit', { method: 'OPTIONS', headers: { Origin: 'https://yang-ziyi.com' } }), both);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://yang-ziyi.com');
  assert.equal((await worker.fetch(visit('192.0.2.1', 'https://yang-ziyi.com'), both)).status, 204);
  assert.equal((await worker.fetch(visit('192.0.2.2', site), both)).status, 204);
  assert.equal((await worker.fetch(visit('192.0.2.3', 'https://evil.example'), both)).status, 403);
  assert.equal(count(), 2);
});
function sourced(ip, body, ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)') {
  const request = visit(ip);
  request.headers.set('User-Agent', ua);
  return new Request(request, { body: JSON.stringify(body) });
}
const rowsOf = db => db.prepare('SELECT month, source, tag, device, cc, city, n FROM sources ORDER BY source, tag, device').all().map(r => ({ ...r }));
test('a counted visit tallies its source, tag and device; refreshes and old pages do not', async t => {
  const { env, db } = setup(t);
  const cf = visit().cf;
  const send = async (ip, body, ua) => { const r = sourced(ip, body, ua); r.cf = cf; return worker.fetch(r, env); };
  await send('192.0.2.1', { v: 1, ref: 'https://scholar.google.com/citations?user=abc&q=secret+term', from: '' });
  await send('192.0.2.1', { v: 1, ref: 'https://github.com/x' });               // same address within 24h
  await send('192.0.2.2', { v: 1, ref: '', from: 'CV' }, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  await send('192.0.2.3', { v: 1, ref: '' }, 'Mozilla/5.0 (Linux; Android 14; Mobile) MicroMessenger/8.0');
  await send('192.0.2.4', { v: 1, ref: 'https://www.lab.example.edu/people/' }, 'Mozilla/5.0 (Macintosh)');
  await send('192.0.2.5', { first: false });                                        // a page from before the tally
  const month = new Date(1800000000000).toISOString().slice(0, 7);
  assert.deepEqual(rowsOf(db), [
    { month, source: 'Google Scholar', tag: '', device: 'desktop', cc: 'SG', city: 'Singapore', n: 1 },
    { month, source: 'WeChat', tag: '', device: 'mobile', cc: 'SG', city: 'Singapore', n: 1 },
    { month, source: 'direct', tag: 'cv', device: 'mobile', cc: 'SG', city: 'Singapore', n: 1 },
    { month, source: 'lab.example.edu', tag: '', device: 'desktop', cc: 'SG', city: 'Singapore', n: 1 },
  ]);
  assert.ok(!JSON.stringify(rowsOf(db)).includes('secret'));
  assert.equal(db.prepare("SELECT n FROM totals WHERE name = 'pageviews'").get().n, 5);
  assert.ok(!JSON.stringify(await (await stats(env)).json()).includes('Scholar'));
});
test('source names: own site, search engines, apps, junk', async () => {
  const { sourceOf, tagOf, deviceOf } = await import('./src/sources.mjs');
  const own = new Set(['yang-ziyi.com', 'ziyi510.github.io']);
  const of = (ref, ua = '') => sourceOf(ref, ua, own);
  assert.equal(of('https://yang-ziyi.com/gallery/'), 'this site');
  assert.equal(of('https://www.google.co.uk/'), 'Google');
  assert.equal(of('https://mail.google.com/'), 'Gmail');
  assert.equal(of('android-app://com.google.android.gm/'), 'Gmail');
  assert.equal(of('android-app://com.example.reader/'), 'app: com.example.reader');
  assert.equal(of('https://t.co/abc'), 'X (Twitter)');
  assert.equal(of('https://lnkd.in/xyz'), 'LinkedIn');
  assert.equal(of('', 'Mozilla/5.0 QQ/9.0'), 'QQ');
  assert.equal(of('', 'Mozilla/5.0 Safari/605'), 'direct');
  assert.equal(of('javascript:alert(1)'), 'other');
  assert.equal(of('not a url'), 'other');
  assert.equal(of('https://<script>.com/'), 'other');
  assert.equal(tagOf(' Email '), 'email');
  assert.equal(tagOf('<b>'), '');
  assert.equal(tagOf('x'.repeat(33)), '');
  assert.equal(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true), 'tablet');
  assert.equal(deviceOf('Mozilla/5.0 (Linux; Android 14; SM-X710)', false), 'tablet');
});
test('the report needs the key, escapes what it shows, and never sends CORS', async t => {
  const { env, db } = setup(t);
  db.exec("INSERT INTO sources (month, source, tag, device, cc, city, n, last) VALUES ('2026-12', 'a<b>.example', '', 'desktop', 'CN', 'Hangzhou', 3, 0), " +
    "('2026-11', 'Google', 'cv', 'mobile', 'SG', 'Singapore', 1, 0), ('2026-12', 'direct', '', 'desktop', '', '', 1, 0)");
  const keyed = { ...env, SOURCES_KEY: 'k'.repeat(32) };
  const get = (q, e = keyed) => worker.fetch(new Request('https://stats.example/sources' + q), e);
  assert.equal((await get('')).status, 404);
  assert.equal((await get('?key=wrong')).status, 404);
  assert.equal((await get('?key=', env)).status, 404);   // no secret set: always closed
  const ok = await get('?key=' + 'k'.repeat(32));
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(ok.headers.get('Cache-Control'), 'no-store');
  const html = await ok.text();
  assert.ok(html.includes('a&lt;b&gt;.example') && !html.includes('a<b>'));
  assert.ok(html.includes('<th>2026-12</th><th>2026-11</th>'));
  assert.ok(html.includes('Phone') && html.includes('cv'));
  assert.ok(html.includes('<td>Hangzhou, China</td>') && html.includes('<td>Singapore · Google</td>'));
  assert.ok(html.includes('Unknown (before places were kept)'));
});
test('the same source from two cities makes two rows; an unknown place is XX', async t => {
  const { env, db } = setup(t);
  const from = async (ip, cf) => { const r = sourced(ip, { v: 1, ref: 'https://github.com/' }); r.cf = cf; return worker.fetch(r, env); };
  await from('192.0.2.1', { country: 'CN', city: 'Hangzhou', latitude: '30.29', longitude: '120.16', asn: 4134 });
  await from('192.0.2.2', { country: 'CN', city: 'Hangzhou', latitude: '30.29', longitude: '120.16', asn: 4134 });
  await from('192.0.2.3', { country: 'US', city: 'Boston', latitude: '42.36', longitude: '-71.06', asn: 7922 });
  await from('192.0.2.4', {});
  assert.deepEqual(rowsOf(db).map(r => [r.cc, r.city, r.n]).sort(), [['CN', 'Hangzhou', 2], ['US', 'Boston', 1], ['XX', '', 1]]);
});
