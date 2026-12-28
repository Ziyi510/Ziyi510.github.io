/* Adapted from ChenAnno/ChenAnno.github.io (MIT; assets/licenses/chenanno-LICENSE.txt).
   Count each IP once per rolling window. Store city aggregates and temporary
   keyed IP digests, never raw IP addresses. */
import { sourceOf, tagOf, deviceOf, monthOf, keyMatches, report } from './sources.mjs';

const BOTS = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python/i;
// Cloud and hosting networks. Headless crawlers there run the page's script with
// an ordinary Chrome User-Agent, so the pattern above cannot catch them; real
// visitors arrive from ISP and mobile networks. (VPN/Private Relay egress such as
// Cloudflare 13335 or Akamai 36183 is deliberately not listed.)
const DATACENTER_ASNS = new Set([
  15169, 19527, 36040, 36384, 36492, 139070, 139190, 396982, // Google, Google Cloud
  7224, 8987, 14618, 16509, 38895,                            // Amazon / AWS
  8068, 8069, 8075,                                           // Microsoft / Azure
  31898,                                                      // Oracle Cloud
  14061, 20473, 63949, 51167, 12876, 24940, 213230, 16276, 60781, // DigitalOcean, Vultr, Linode, Contabo, Scaleway, Hetzner, OVH, Leaseweb
  37963, 45102, 45090, 132203, 136907, 396986, 32934,          // Alibaba, Tencent, Huawei Cloud, ByteDance, Meta
]);

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    // SITE_ORIGIN may list several comma-separated origins (e.g. a domain move).
    const origins = String(env.SITE_ORIGIN || '').split(',').map(o => o.trim()).filter(Boolean);
    const origin = request.headers.get('Origin');
    const allowed = origins.includes(origin);
    const headers = {
      'Access-Control-Allow-Origin': allowed ? origin : origins[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin',
    };
    const reply = (body, status = 200, extra = {}) => new Response(body, {
      status, headers: { ...headers, ...extra },
    });
    if (pathname === '/sources' && request.method === 'GET') {
      // Private report of where visitors came from, behind the SOURCES_KEY secret.
      const page = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" };
      if (!(await keyMatches(new URL(request.url).searchParams.get('key'), env.SOURCES_KEY))) {
        return new Response('Not found', { status: 404, headers: page });
      }
      const [{ results }] = await env.DB.batch([env.DB.prepare('SELECT month, source, tag, device, cc, city, n FROM sources')]);
      return new Response(report(results, Date.now()), { headers: page });
    }
    if (pathname !== '/api/visit' && pathname !== '/api/visitors') return reply('Not found', 404);
    if (request.method === 'OPTIONS') {
      return allowed ? reply(null, 204) : reply('Forbidden', 403);
    }
    if (pathname === '/api/visit' && request.method === 'POST') {
      if (!allowed) return reply('Forbidden', 403);
      const userAgent = request.headers.get('User-Agent') || '';
      if (BOTS.test(userAgent)) return reply(null, 204);
      const asn = Number((request.cf || {}).asn);
      if (DATACENTER_ASNS.has(asn)) {
        // Keep only a tally per network and browser language, to check the filter:
        // crawlers mostly send en-US, people behind a cloud-hosted proxy their own.
        const lang = (request.headers.get('Accept-Language') || '').split(/[,;]/)[0].trim().slice(0, 16);
        await env.DB.prepare(
          'INSERT INTO skipped_networks (asn, lang, org, n, last) VALUES (?1, ?2, ?3, 1, ?4) ' +
          'ON CONFLICT (asn, lang) DO UPDATE SET n = n + 1, org = excluded.org, last = excluded.last'
        ).bind(asn, lang, String(request.cf.asOrganization || ''), Date.now()).run();
        return reply(null, 204);
      }
      const ip = request.headers.get('CF-Connecting-IP');
      if (!ip) return reply('Missing visitor address', 400);
      if (!env.IP_HASH_SECRET) return reply('Counter not configured', 503);
      const windowSeconds = Number(env.VISIT_WINDOW_SECONDS || 86400);
      if (!Number.isFinite(windowSeconds) || windowSeconds <= 0) return reply('Invalid counter window', 503);
      const encoder = new TextEncoder();
      const key = await crypto.subtle.importKey('raw', encoder.encode(env.IP_HASH_SECRET),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const digest = await crypto.subtle.sign('HMAC', key, encoder.encode(ip));
      const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      const now = Date.now(), cutoff = now - windowSeconds * 1000;
      const event = crypto.randomUUID();
      // The event token lets every subsequent write check whether THIS request
      // claimed the window. D1 executes this batch as one atomic transaction.
      const writes = [env.DB.prepare(
        'INSERT INTO visit_dedupe (ip_hash, last_counted, event_id) VALUES (?1, ?2, ?3) ' +
        'ON CONFLICT (ip_hash) DO UPDATE SET last_counted = excluded.last_counted, event_id = excluded.event_id ' +
        'WHERE visit_dedupe.last_counted <= ?4'
      ).bind(hash, now, event, cutoff), env.DB.prepare(
        "UPDATE totals SET n = n + 1 WHERE name = 'pageviews' " +
        'AND EXISTS (SELECT 1 FROM visit_dedupe WHERE ip_hash = ?1 AND event_id = ?2)'
      ).bind(hash, event)];
      const cf = request.cf || {};
      const city = cf.city || '', cc = cf.country || 'XX';
      {
        const coordinate = (value, limit) => {
          if (value === null || value === undefined || value === '') return null;
          const n = Number(value);
          return Number.isFinite(n) && Math.abs(n) <= limit ? Math.round(n * 100) / 100 : null;
        };
        const lat = coordinate(cf.latitude, 90), lon = coordinate(cf.longitude, 180);
        writes.push(env.DB.prepare(
          'INSERT INTO places (key, city, cc, lat, lon, n, last) SELECT ?1, ?2, ?3, ?4, ?5, 1, ?6 ' +
          'WHERE EXISTS (SELECT 1 FROM visit_dedupe WHERE ip_hash = ?7 AND event_id = ?8) ' +
          'ON CONFLICT (key) DO UPDATE SET n = n + 1, last = ?6'
        ).bind(`${cc}|${city}|${lat}|${lon}`, city, cc, lat, lon, now, hash, event));
      }
      // Pages from before the source tally send {}; only v:1 pages report a referrer.
      let sent = null;
      try {
        const text = await request.text();
        if (text.length <= 2048) sent = JSON.parse(text);
      } catch { /* no usable body */ }
      if (sent && sent.v === 1) {
        const ownHosts = new Set(origins.map((o) => { try { return new URL(o).hostname; } catch { return ''; } }));
        writes.push(env.DB.prepare(
          'INSERT INTO sources (month, source, tag, device, cc, city, n, last) SELECT ?1, ?2, ?3, ?4, ?8, ?9, 1, ?5 ' +
          'WHERE EXISTS (SELECT 1 FROM visit_dedupe WHERE ip_hash = ?6 AND event_id = ?7) ' +
          'ON CONFLICT (month, source, tag, device, cc, city) DO UPDATE SET n = n + 1, last = ?5'
        ).bind(monthOf(now), sourceOf(sent.ref, userAgent, ownHosts), tagOf(sent.from),
          deviceOf(userAgent, sent.touch), now, hash, event, cc, city));
      }
      writes.push(env.DB.prepare('DELETE FROM visit_dedupe WHERE last_counted <= ?1').bind(cutoff));
      await env.DB.batch(writes);
      return reply(null, 204);
    }
    if (pathname === '/api/visitors' && request.method === 'GET') {
      const [places, totals] = await env.DB.batch([
        env.DB.prepare('SELECT city, cc, lat, lon, n FROM places ORDER BY n DESC'),
        env.DB.prepare("SELECT n FROM totals WHERE name = 'pageviews'"),
      ]);
      return reply(JSON.stringify({
        pageviews: totals.results[0]?.n || 0,
        visits: places.results.reduce((sum, p) => sum + p.n, 0),
        places: places.results.filter(p => p.lat !== null && p.lon !== null),
      }), 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    }
    return reply('Method not allowed', 405);
  },
};
