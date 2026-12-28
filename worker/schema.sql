-- Tables for the visitor counter (src/index.mjs). Apply with
--   npx wrangler d1 execute ziyi510-visitors --remote --file schema.sql

-- one row per place: city-level coordinates from Cloudflare, visits, last visit (ms)
CREATE TABLE IF NOT EXISTS places (
  key  TEXT PRIMARY KEY,          -- "country|city|lat|lon"
  city TEXT NOT NULL,
  cc   TEXT NOT NULL,             -- ISO country code, XX if unknown
  lat  REAL,
  lon  REAL,
  n    INTEGER NOT NULL DEFAULT 0,
  last INTEGER NOT NULL
);

-- Running totals: accepted visits; historical counts are preserved.
CREATE TABLE IF NOT EXISTS totals (
  name TEXT PRIMARY KEY,
  n    INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO totals (name, n) VALUES ('pageviews', 0);

-- Temporary HMAC digests; ignored refreshes do not extend last_counted.
CREATE TABLE IF NOT EXISTS visit_dedupe (
  ip_hash TEXT PRIMARY KEY,
  last_counted INTEGER NOT NULL,
  event_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS visit_dedupe_expiry ON visit_dedupe (last_counted);

-- Visits skipped because they came from a cloud/hosting network: a tally per
-- network and browser language (first Accept-Language tag) only.
CREATE TABLE IF NOT EXISTS skipped_networks (
  asn  INTEGER NOT NULL,
  lang TEXT NOT NULL,
  org  TEXT NOT NULL,
  n    INTEGER NOT NULL DEFAULT 0,
  last INTEGER NOT NULL,
  PRIMARY KEY (asn, lang)
);

-- Where counted visits came from (src/sources.mjs): a tally per UTC month, the
-- referring site's name or host (never its path), the link's ?from= tag, the
-- device kind and the visitor's country and city (as on the map). Read it at
-- /sources?key=<SOURCES_KEY>.
CREATE TABLE IF NOT EXISTS sources (
  month  TEXT NOT NULL,             -- "YYYY-MM", UTC
  source TEXT NOT NULL,             -- e.g. "Google Scholar", "lab.example.edu", "WeChat", "direct"
  tag    TEXT NOT NULL,             -- ?from= or utm_source of the link, '' if none
  device TEXT NOT NULL,             -- mobile | tablet | desktop
  cc     TEXT NOT NULL DEFAULT '',  -- ISO country code, XX if unknown ('' for rows from before places were kept)
  city   TEXT NOT NULL DEFAULT '',
  n      INTEGER NOT NULL DEFAULT 0,
  last   INTEGER NOT NULL,
  PRIMARY KEY (month, source, tag, device, cc, city)
);
