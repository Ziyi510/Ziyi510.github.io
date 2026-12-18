// The Skydive page at https://yang-ziyi.com/skydive/ (tools/export_page.py builds it from gui.html). It has no task
// picker: it waits for the episode the operator starts on the hand computer, then runs the board's own page B scripts
// (common.js, gui_model.js, gui.js) against the board's public door (server.py --public-port), whose requests go
// through the relay (lrd/skydive_v0/relay/) and board/relay_client.py on the hand computer. When the operator
// starts the next episode, the page reloads into it.
//
// Link: https://yang-ziyi.com/skydive/#key=<public key>[&api=<board URL>]. The key is kept in this browser
// (localStorage) and taken out of the address bar; #api= (kept too) points the page at another board, for tests.
"use strict";
(function () {
  const VER = window.SKYDIVE_VERSION || "";
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("key")) localStorage.setItem("skydive_key", hash.get("key"));
  if (hash.has("api")) {
    if (hash.get("api")) localStorage.setItem("skydive_api", hash.get("api"));
    else localStorage.removeItem("skydive_api");
  }
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  // the key link opened in a tab that already shows this page only changes the hash: read it again
  window.addEventListener("hashchange", () => location.reload());
  const key = localStorage.getItem("skydive_key");
  const base = (localStorage.getItem("skydive_api") || window.SKYDIVE_API || "").replace(/\/+$/, "");

  // ---- the waiting screen, over the episode page until there is an episode to show
  const wait = document.createElement("div");
  wait.id = "waiting";
  wait.style.cssText = "position:fixed;inset:0;z-index:50;background:var(--bg);flex-direction:column;" +
    "align-items:center;justify-content:center;gap:18px;text-align:center;padding:40px";
  const title = document.createElement("div");
  title.style.cssText = "font-size:34px;font-weight:700";
  const line = document.createElement("div");
  line.style.cssText = "font-size:19px;max-width:860px;color:var(--text)";
  const small = document.createElement("div");
  small.style.cssText = "font-size:14px;color:var(--dim);font-family:var(--mono)";
  wait.append(title, line, small);
  document.body.append(wait);

  function show(t, l, s) {
    title.textContent = t;
    line.textContent = l;
    small.textContent = s || "";
    wait.style.display = "flex";              // (not the hidden attribute: a display style would override it)
    document.title = "Skydive · " + t;
  }

  function hide() { wait.style.display = "none"; }

  const WAITING = ["Waiting for the next task",
    "The operator starts the task on the hand computer. This page switches to it by itself: " +
    "stay on this page, do not reload it or open anything else."];

  let shown = null;                       // the episode this page is showing

  function load(src) {
    return new Promise((ok, bad) => {
      const s = document.createElement("script");
      s.src = src + (VER ? "?v=" + VER : "");
      s.onload = ok;
      s.onerror = () => bad(new Error("could not load " + src));
      document.body.append(s);
    });
  }

  async function enter(cur) {
    shown = cur.id;
    window.SKYDIVE_REMOTE = {api: base, key, media: cur.media};
    window.SKYDIVE_RUN_ID = cur.id;
    show("Opening the task…", "", "");
    try {
      for (const f of ["common.js", "gui_model.js", "gui.js"]) await load(f);
    } catch (e) {
      show("The page could not load", String(e.message || e) + ". Reload the page.", "");
      return;
    }
    hide();
    document.title = "Skydive · " + String(cur.task || "").toUpperCase().replace("_", ".");
  }

  async function tick() {
    let r, j;
    try {
      r = await fetch(base + "/api/current", {headers: {"X-Board-Key": key}, credentials: "omit", cache: "no-store"});
      j = await r.json();
    } catch (e) {
      if (shown === null) show("Not connected", "The relay does not answer. This page keeps trying.", base);
      else offline();
      return setTimeout(tick, 3000);
    }
    if (r.status === 403) {               // a wrong key: stop asking (each wrong try counts towards a lockout)
      localStorage.removeItem("skydive_key");
      return show("Key not accepted", "Open the page with the link the operator gives you (it ends in #key=…).", "");
    }
    if (r.status === 429) {
      if (shown === null) show("Too many wrong keys", "This address is locked out for a few minutes.", "");
      return setTimeout(tick, 60000);
    }
    if (!r.ok) {
      if (shown === null) show("Not connected", (j.error || "HTTP " + r.status) + ". This page keeps trying.", base);
      else offline();
      return setTimeout(tick, 3000);
    }
    if (shown !== null && j.id !== shown) return location.reload();       // a new episode: start clean
    if (shown === null) {
      if (j.id && j.phase !== "ended") await enter(j);
      else show(WAITING[0], WAITING[1], j.id ? `last episode: ${j.id} (ended)` : "");
    }
    setTimeout(tick, 3000);
  }

  // the episode page stays up when the connection drops (the next answer brings it back); its status chip says so
  function offline() {
    const chip = document.getElementById("chip");
    if (chip) { chip.className = "chip booting"; chip.textContent = "no connection"; }
  }

  if (!key) show("Not connected", "This page needs its link with the key (it ends in #key=…). " +
                 "Ask the operator for it.", "");
  else if (!base) show("Not connected", "No board address: open the page with &api=<board URL> in its link.", "");
  else tick();
})();
