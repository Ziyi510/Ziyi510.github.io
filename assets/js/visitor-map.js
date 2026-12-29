/* Map rendering adapted from ChenAnno/ChenAnno.github.io (MIT). */
(function () {
  var map = document.getElementById('visitor-map');
  if (!map || !window.fetch) return;
  var base = map.dataset.api.replace(/\/$/, '');
  var status = document.querySelector('.visitor-map__status');
  var recorded = Promise.resolve();
  // Local previews can display data but never add visits. A visit reports the site
  // the visitor came from (the server keeps only its name) and the link's ?from= tag.
  var params = new URLSearchParams(location.search);
  var tag = params.get('from') || params.get('utm_source') || '';
  if (location.origin === map.dataset.siteOrigin) {
    recorded = fetch(base + '/api/visit', {
      method: 'POST', keepalive: true, credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, ref: document.referrer, from: tag, touch: navigator.maxTouchPoints > 1 })
    }).catch(function () {});
  }
  // Take the tag off the address, so a link copied from here does not carry it on.
  if (tag && window.history && history.replaceState) {
    ['from', 'utm_source', 'utm_medium', 'utm_campaign'].forEach(function (k) { params.delete(k); });
    var rest = params.toString();
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
  }
  recorded.then(function () {
    return fetch(base + '/api/visitors', { credentials: 'omit' });
  }).then(function (r) {
    if (!r.ok) throw new Error('Statistics unavailable');
    return r.json();
  }).then(function (data) {
    if (!Array.isArray(data.places) || !Number.isFinite(data.pageviews)) throw new Error('Invalid statistics');
    draw(data.places.filter(function (p) {
      return Number.isFinite(p.lat) && Math.abs(p.lat) < 90 && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 && p.n > 0;
    }));
    status.textContent = 'Total Views: ' + data.pageviews.toLocaleString('en-US');
  }).catch(function () { status.textContent = 'Visitor map · Statistics temporarily unavailable'; });

  // jVectorMap's world_mill frame: Miller projection, central meridian 11.5,
  // 900 x 440.7 (the land image is cropped to 409 high)
  function project(lat, lon) {
    var R = 6381372, D = Math.PI / 180;
    if (lon < -168.5) lon += 360;
    var x = R * (lon - 11.5) * D;
    var y = -R * Math.log(Math.tan((45 + 0.4 * lat) * D)) / 0.8;
    return [(x + 20004297.151525836) / 40030869.546275226 * 900,
            (y + 12671671.123330014) / 19602063.148465134 * 440.70631074413296];
  }

  // Large countries are split into regions: each place goes to the region of its
  // nearest reference point (state and province centres, plus the big cities of
  // large states), so the split follows state and province lines approximately.
  // Every other country is one marker.
  var REGIONS = {
    US: {
      West: [[47.0,-109.6],[44.4,-114.6],[43.0,-107.5],[39.0,-105.5],[34.4,-106.1],[34.3,-111.7],[39.3,-111.7],
        [39.3,-116.6],[37.2,-119.5],[34.05,-118.2],[37.8,-122.4],[32.7,-117.2],[38.6,-121.5],[43.9,-120.6],
        [47.4,-120.5],[47.6,-122.3],[64.0,-152.0],[20.8,-156.3]],
      Midwest: [[40.3,-82.8],[39.9,-86.3],[40.0,-89.2],[41.9,-87.6],[43.5,-84.6],[46.4,-87.4],[44.6,-89.9],
        [46.3,-94.3],[42.0,-93.5],[38.4,-92.5],[38.6,-90.2],[39.1,-94.6],[47.5,-100.5],[44.4,-100.2],
        [41.5,-99.8],[38.5,-98.4],[37.7,-97.3]],
      South: [[39.0,-75.5],[39.0,-76.8],[38.9,-77.0],[37.5,-78.8],[38.6,-80.6],[35.6,-79.4],[33.9,-80.9],
        [32.7,-83.4],[28.6,-82.4],[25.8,-80.2],[30.3,-81.7],[30.4,-87.2],[28.5,-81.4],[37.5,-85.3],
        [35.9,-86.4],[32.8,-86.8],[32.7,-89.7],[34.9,-92.4],[31.1,-92.0],[35.6,-97.5],[31.5,-99.3],
        [32.8,-96.8],[29.8,-95.4],[31.8,-106.4],[35.2,-101.8],[29.4,-98.5]],
      Northeast: [[45.4,-69.2],[43.7,-71.6],[44.0,-72.7],[42.3,-71.8],[41.7,-71.5],[41.6,-72.7],[42.9,-75.5],
        [40.7,-74.0],[42.9,-78.9],[40.2,-74.6],[40.9,-77.8],[40.0,-75.2],[40.4,-80.0]]
    },
    CN: {
      North: [[39.9,116.4],[39.1,117.2],[38.0,114.5],[37.9,112.5],[40.8,111.7],[40.65,109.8],[40.1,113.3],
        [40.8,114.9],[42.3,118.9],[36.6,114.5]],
      Northeast: [[41.8,123.4],[38.9,121.6],[43.9,125.3],[45.8,126.5],[47.3,123.9]],
      East: [[31.2,121.5],[32.1,118.8],[31.3,120.6],[30.3,120.2],[29.9,121.6],[28.0,120.7],[31.8,117.3],
        [26.1,119.3],[24.5,118.1],[28.7,115.9],[25.8,114.9],[36.7,117.0],[36.1,120.4],[34.3,117.2],
        [35.1,118.4],[33.6,119.0]],
      Central: [[34.8,113.7],[34.6,112.4],[33.0,112.5],[30.6,114.3],[30.7,111.3],[32.0,112.1],[28.2,112.9],
        [26.9,112.6],[27.6,110.0]],
      South: [[23.1,113.3],[22.5,114.1],[23.35,116.7],[21.3,110.4],[22.8,108.3],[25.3,110.3],[24.3,109.4],
        [20.0,110.3],[18.3,109.5]],
      Southwest: [[29.6,106.5],[30.7,104.1],[26.6,106.7],[27.7,106.9],[25.0,102.7],[29.65,91.1],[27.9,102.3],
        [25.6,100.2]],
      Northwest: [[34.3,108.9],[36.6,109.5],[36.1,103.8],[36.6,101.8],[38.5,106.3],[43.8,87.6],[39.5,76.0],
        [36.4,94.9],[39.7,98.5]]
    }
  };
  function regionOf(p) {
    var parts = REGIONS[p.cc], best = '', far = Infinity;
    if (!parts) return '';
    var k = Math.cos(p.lat * Math.PI / 180);
    Object.keys(parts).forEach(function (name) {
      parts[name].forEach(function (q) {
        var dy = p.lat - q[0], dx = (p.lon - q[1]) * k, d = dx * dx + dy * dy;
        if (d < far) { far = d; best = name; }
      });
    });
    return best;
  }

  function draw(places) {
    var svg = map.querySelector('svg'), tip = map.querySelector('.visitor-map__tip');
    var names = window.Intl && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
    function country(cc) {
      try { return (names && names.of(cc)) || cc; } catch (e) { return cc; }
    }
    // from the light blue of a single visit to the headings' blue at 50 or more,
    // on a log scale, so one busy place does not wash out all the others
    var LIGHT = [122, 167, 217], DEEP = [34, 75, 119];   // #7aa7d9, #224b77
    function shade(n) {
      var t = Math.min(1, Math.log(Math.max(1, n)) / Math.log(50));
      return 'rgb(' + LIGHT.map(function (c, i) { return Math.round(c + (DEEP[i] - c) * t); }).join(',') + ')';
    }
    var visits = function (n) { return n + (n > 1 ? ' visits' : ' visit'); };

    // One marker per country or region, at the visit-weighted centre of its places;
    // its cities are listed by name (one city can have several coordinates).
    var groups = {};
    places.forEach(function (p) {
      var region = regionOf(p), key = p.cc + '|' + region;
      var g = groups[key] || (groups[key] = { cc: p.cc, region: region, n: 0, lat: 0, lon: 0, cities: {} });
      g.n += p.n; g.lat += p.lat * p.n; g.lon += p.lon * p.n;
      g.cities[p.city] = (g.cities[p.city] || 0) + p.n;
    });
    var list = Object.keys(groups).map(function (k) { return groups[k]; });

    var shown = null;
    function hide() { tip.hidden = true; shown = null; }
    function show(g, at) {
      tip.textContent = '';
      var title = document.createElement('strong');
      title.textContent = country(g.cc) + (g.region ? ' · ' + g.region : '') + ' · ' + visits(g.n);
      tip.appendChild(title);
      var cities = Object.keys(g.cities).sort(function (a, b) { return g.cities[b] - g.cities[a] || a.localeCompare(b); });
      if (cities.length > 1) {
        var MAX = 8;
        cities.slice(0, MAX).forEach(function (c) {
          var line = document.createElement('span');
          line.textContent = (c || 'City unknown') + ' · ' + g.cities[c];
          tip.appendChild(line);
        });
        if (cities.length > MAX) {
          var more = document.createElement('span');
          var rest = cities.slice(MAX).reduce(function (s, c) { return s + g.cities[c]; }, 0);
          more.textContent = (cities.length - MAX) + ' more places · ' + rest;
          tip.appendChild(more);
        }
      } else if (cities[0] && cities[0] !== country(g.cc)) {
        title.textContent = cities[0] + ', ' + title.textContent;
      }
      tip.hidden = false;
      // centred above the marker (below it when there is no room above), kept inside the map
      var w = map.clientWidth, h = map.clientHeight, half = tip.offsetWidth / 2;
      var x = Math.max(half, Math.min(w - half, at[0] / 900 * w)), y = at[1] / 409 * h;
      tip.classList.toggle('is-below', y - tip.offsetHeight - 12 < 0);
      tip.style.left = x + 'px';
      tip.style.top = y + 'px';
      shown = g;
    }

    // larger markers first, so the small ones stay on top and can be hovered
    list.sort(function (a, b) { return b.n - a.n; }).forEach(function (g) {
      var at = project(g.lat / g.n, g.lon / g.n);
      if (at[1] > 409) return;
      var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', at[0].toFixed(1));
      dot.setAttribute('cy', at[1].toFixed(1));
      dot.setAttribute('r', (3 + Math.min(4, Math.log(g.n + 1) / Math.LN10 * 2.4)).toFixed(1));
      dot.style.fill = shade(g.n);
      // A mouse shows the details on hover. Touch has no hover: a tap shows them and
      // a second tap (or a tap elsewhere) hides them. A tap also sends emulated mouse
      // events, so hover listens to real mouse pointers only.
      var pointer = 'mouse';
      dot.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') show(g, at); });
      dot.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') hide(); });
      dot.addEventListener('pointerdown', function (e) { pointer = e.pointerType; });
      dot.addEventListener('click', function (e) {
        e.stopPropagation();
        if (pointer !== 'mouse' && shown === g) hide(); else show(g, at);
      });
      svg.appendChild(dot);
    });
    document.addEventListener('click', function () { if (shown) hide(); });
    map.setAttribute('aria-label', 'Visitor map: visits from ' + list.length + ' countries and regions');
  }
})();
