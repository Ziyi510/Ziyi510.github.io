/* Where counted visits came from: a monthly tally per source, link tag and device.
   Only the referring site's name or host name is kept, never its path or query
   (those can hold search terms), and nothing that tells visitors apart. */

// Referring hosts with a familiar name; checked in order, so narrower ones first.
const NAMED_HOSTS = [
  [/^scholar\.google\./, 'Google Scholar'],
  [/^mail\.google\.com$/, 'Gmail'],
  [/^gemini\.google\.com$/, 'Gemini'],
  [/(^|\.)google\.[a-z.]+$/, 'Google'],
  [/(^|\.)bing\.com$/, 'Bing'],
  [/(^|\.)baidu\.com$/, 'Baidu'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'],
  [/(^|\.)yandex\.[a-z.]+$/, 'Yandex'],
  [/(^|\.)sogou\.com$/, 'Sogou'],
  [/(^|\.)so\.com$/, '360 Search'],
  [/(^|\.)github\.com$/, 'GitHub'],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, 'LinkedIn'],
  [/^t\.co$|(^|\.)x\.com$|(^|\.)twitter\.com$/, 'X (Twitter)'],
  [/(^|\.)facebook\.com$|^fb\.me$/, 'Facebook'],
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)reddit\.com$/, 'Reddit'],
  [/(^|\.)youtube\.com$|^youtu\.be$/, 'YouTube'],
  [/(^|\.)zhihu\.com$/, 'Zhihu'],
  [/(^|\.)weibo\.(com|cn)$/, 'Weibo'],
  [/(^|\.)bilibili\.com$/, 'Bilibili'],
  [/(^|\.)xiaohongshu\.com$/, 'Xiaohongshu'],
  [/(^|\.)arxiv\.org$/, 'arXiv'],
  [/(^|\.)openreview\.net$/, 'OpenReview'],
  [/(^|\.)semanticscholar\.org$/, 'Semantic Scholar'],
  [/(^|\.)researchgate\.net$/, 'ResearchGate'],
  [/(^|\.)orcid\.org$/, 'ORCID'],
  [/(^|\.)chatgpt\.com$|^chat\.openai\.com$/, 'ChatGPT'],
  [/(^|\.)claude\.ai$/, 'Claude'],
  [/(^|\.)perplexity\.ai$/, 'Perplexity'],
  [/(^|\.)outlook\.(live|office)\.com$|(^|\.)outlook\.office365\.com$/, 'Outlook'],
];

// Android apps report themselves as android-app://<package>.
const ANDROID_APPS = {
  'com.google.android.gm': 'Gmail',
  'com.google.android.googlequicksearchbox': 'Google',
  'com.linkedin.android': 'LinkedIn',
  'com.twitter.android': 'X (Twitter)',
  'com.tencent.mm': 'WeChat',
  'com.slack': 'Slack',
};

// In-app browsers rarely send a referrer but name themselves in the User-Agent.
const IN_APP = [
  [/wxwork/i, 'WeCom'],
  [/MicroMessenger/i, 'WeChat'],
  [/\bQQ\//, 'QQ'],
  [/Weibo/i, 'Weibo'],
  [/Lark|Feishu/i, 'Feishu / Lark'],
  [/DingTalk/i, 'DingTalk'],
  [/LinkedInApp/i, 'LinkedIn'],
  [/FBAN|FBAV/, 'Facebook'],
  [/Instagram/i, 'Instagram'],
  [/Slack/i, 'Slack'],
  [/Telegram/i, 'Telegram'],
];

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export function sourceOf(referrer, userAgent, ownHosts) {
  let url = null;
  try { url = referrer ? new URL(String(referrer).slice(0, 512)) : null; } catch { return 'other'; }
  if (url && url.protocol === 'android-app:') {
    const app = url.hostname.toLowerCase();
    if (ANDROID_APPS[app]) return ANDROID_APPS[app];
    return HOST.test(app) && app.length <= 64 ? 'app: ' + app : 'other';
  }
  if (url && (url.protocol === 'https:' || url.protocol === 'http:')) {
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (ownHosts.has(host)) return 'this site';
    for (const [pattern, name] of NAMED_HOSTS) if (pattern.test(host)) return name;
    return HOST.test(host) && host.length <= 64 ? host : 'other';
  }
  if (url) return 'other';
  for (const [pattern, name] of IN_APP) if (pattern.test(userAgent)) return name;
  return 'direct';
}

export function tagOf(value) {
  const tag = String(value || '').trim().toLowerCase();
  return /^[a-z0-9._-]{1,32}$/.test(tag) ? tag : '';
}

export function deviceOf(userAgent, touch) {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(userAgent)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android/i.test(userAgent)) return 'mobile';
  // iPadOS Safari presents itself as a Mac; only the touch screen tells them apart.
  if (/Macintosh/.test(userAgent) && touch === true) return 'tablet';
  return 'desktop';
}

export const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);

// ---- the private report at /sources?key=... ----

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const LABELS = {
  'direct': 'Direct (typed, bookmark, email, PDF)',
  'this site': 'This site',
  'other': 'Other',
  'mobile': 'Phone', 'tablet': 'Tablet', 'desktop': 'Computer',
  '': '(no tag)',
};

async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export async function keyMatches(given, expected) {
  if (!given || !expected) return false;
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

let regions = null;
try { regions = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { /* codes only */ }
function country(cc) {
  if (!cc) return 'Unknown (before places were kept)';
  if (cc === 'XX') return 'Unknown';
  try { return regions ? regions.of(cc) : cc; } catch { return cc; }
}
const place = (r) => {
  const name = country(r.cc);
  return r.cc && r.city && r.city !== name ? `${r.city}, ${name}` : name;
};
const label = (key) => LABELS[key] ?? key;

// key(r) gives the row a table line; lines are labelled with the key itself.
function table(title, key, rows, months, limit = Infinity) {
  const totals = new Map();
  for (const r of rows) {
    const k = key(r);
    const t = totals.get(k) || { all: 0 };
    t.all += r.n; t[r.month] = (t[r.month] || 0) + r.n;
    totals.set(k, t);
  }
  const sum = [...totals.values()].reduce((s, t) => s + t.all, 0);
  const sorted = [...totals.entries()].sort((x, y) => y[1].all - x[1].all || String(x[0]).localeCompare(String(y[0]))).slice(0, limit);
  const head = `<tr><th></th><th>Total</th><th>%</th>${months.map((m) => `<th>${escape(m)}</th>`).join('')}</tr>`;
  const body = sorted.map(([k, t]) => `<tr><td>${escape(k)}</td><td>${t.all}</td>` +
    `<td>${sum ? Math.round((100 * t.all) / sum) : 0}</td>${months.map((m) => `<td>${t[m] || ''}</td>`).join('')}</tr>`).join('');
  return `<h2>${escape(title)}</h2><table>${head}${body || `<tr><td colspan="${3 + months.length}">No visits yet</td></tr>`}</table>`;
}

export function report(rows, now) {
  const months = [...new Set(rows.map((r) => r.month))].sort().reverse().slice(0, 6);
  const total = rows.reduce((s, r) => s + r.n, 0);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Visitor sources</title><style>
body { font: 15px/1.45 -apple-system, system-ui, sans-serif; margin: 24px auto; max-width: 820px; padding: 0 16px; color: #222; }
h1 { font-size: 22px; margin-bottom: 4px; } h2 { font-size: 17px; margin: 28px 0 8px; }
p { color: #666; margin: 4px 0; }
.wrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { padding: 5px 8px; border-bottom: 1px solid #e5e5e5; text-align: right; white-space: nowrap; }
th:first-child, td:first-child { text-align: left; white-space: normal; }
th { font-weight: 600; color: #555; }
</style></head><body>
<h1>Visitor sources</h1>
<p>${total} counted visits since this tally began (each address at most once per 24 hours; the totals on the homepage go back further). Months are UTC; the last six are shown.</p>
<p>Updated ${escape(new Date(now).toISOString().slice(0, 16).replace('T', ' '))} UTC.</p>
<div class="wrap">${table('Where they came from', (r) => label(r.source), rows, months)}</div>
<div class="wrap">${table('Country', (r) => country(r.cc), rows, months)}</div>
<div class="wrap">${table('City', place, rows, months)}</div>
<div class="wrap">${table('City and source (top 50)', (r) => `${place(r)} · ${label(r.source)}`, rows, months, 50)}</div>
<div class="wrap">${table('Link tag (?from=)', (r) => label(r.tag), rows, months)}</div>
<div class="wrap">${table('Device', (r) => label(r.device), rows, months)}</div>
</body></html>`;
}
