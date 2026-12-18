// Shared helpers of the board pages.
"use strict";
// On the Skydive page (https://yang-ziyi.com/skydive/, remote.js) the board is another site: remote.js sets
// SKYDIVE_REMOTE = {api, key, media} and SKYDIVE_RUN_ID before this file loads. On the board's own pages both are
// unset and everything is same-origin, as before.
const REMOTE = window.SKYDIVE_REMOTE || null;
const RUN_ID = window.SKYDIVE_RUN_ID || (location.pathname.match(/^\/run\/([\w.-]+)/) || [])[1];

async function api(path, body) {
  const headers = body === undefined ? {} : {"Content-Type": "application/json"};
  const opt = body === undefined ? {headers} : {method: "POST", headers, body: JSON.stringify(body)};
  if (REMOTE) {
    headers["X-Board-Key"] = REMOTE.key;
    opt.credentials = "omit";
    opt.cache = "no-store";
  }
  const r = await fetch((REMOTE ? REMOTE.api : "") + path, opt);
  let j = null;
  try { j = await r.json(); } catch (e) { j = {error: "HTTP " + r.status}; }
  if (!r.ok && !j.error) j.error = "HTTP " + r.status;
  return j;
}

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined) e.append(k instanceof Node ? k : String(k));
  return e;
}

function $(id) { return document.getElementById(id); }

// A board URL for an <img>: on the Skydive page, the board's address and the picture token (an image cannot send the
// key header; the token opens pictures and the camera only).
function media(url) {
  if (!REMOTE || !url) return url;
  return REMOTE.api + url + (url.includes("?") ? "&" : "?") + "m=" + encodeURIComponent(REMOTE.media);
}

function zoom(src) {
  const o = el("div", {id: "overlay", onclick: () => o.remove()}, el("img", {src: media(src)}));
  document.body.append(o);
}
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("overlay")) $("overlay").remove(); });

function fmtS(s) {
  if (s === null || s === undefined) return "";
  s = Math.max(0, Math.round(s));
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

function setTabs(container, panes, onShow) {
  const bs = container.querySelectorAll("button[data-pane]");
  bs.forEach(b => b.addEventListener("click", () => {
    bs.forEach(x => x.classList.toggle("on", x === b));
    panes.forEach(p => $(p).classList.toggle("hidden", p !== b.dataset.pane));
    if (onShow) onShow(b.dataset.pane);
  }));
}

function endedBanner(st) {
  const o = st.outcome || {};
  const ok = o.success;
  const when = typeof o.success_t === "number" ? ` First success at ${o.success_t.toFixed(2)} s of simulated time.` : "";
  const what = ok === true ? "The simulator judged the task DONE (success)." :
               ok === false ? "The simulator judged the task NOT done." : "The episode ended.";
  return `${what}${when} Ended by: ${o.status || "?"}.`;
}

// Poll the state; call render(state) when something changed.
function pollState(render) {
  let last = "";
  async function tick() {
    let st;
    try { st = await api(`/api/run/${RUN_ID}/state`); } catch (e) { st = {error: String(e)}; }
    if (!st.phase) { setTimeout(tick, 2000); return; }      // the board did not answer (a network blip): ask again
    const sig = JSON.stringify([st.phase, st.pending, st.live && st.live.length, st.log_tail, st.error]);
    if (sig !== last) { last = sig; render(st, true); } else { render(st, false); }
    setTimeout(tick, st.phase === "ended" ? 5000 : REMOTE ? 1500 : 800);   // through the relay: fewer requests
  }
  tick();
}
