// The Skydive page at https://yang-ziyi.com/skydive/ (tools/export_page.py builds it from gui.html). It has no task
// picker. The whole page is there from the start, empty (the form greyed out); when the operator starts an episode on
// the hand computer, the page reloads into it and fills in. It runs the board's own page B scripts (common.js,
// gui_model.js, gui.js) against the board's public door (server.py --public-port), whose requests go through the relay
// (lrd/skydive_v0/relay/) and board/relay_client.py on the hand computer.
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

  function load(src) {
    return new Promise((ok, bad) => {
      const s = document.createElement("script");
      s.src = src + (VER ? "?v=" + VER : "");
      s.onload = ok;
      s.onerror = () => bad(new Error("could not load " + src));
      document.body.append(s);
    });
  }

  async function current() {
    try {
      const r = await fetch(base + "/api/current", {headers: {"X-Board-Key": key}, credentials: "omit", cache: "no-store"});
      let j = {};
      try { j = await r.json(); } catch (e) { j = {}; }
      return {status: r.status, ok: r.ok, j};
    } catch (e) {
      return {status: 0, ok: false, j: {error: "the relay does not answer"}};
    }
  }

  function say(text) {                       // a connection problem: the banner and the status chip say so
    const b = document.getElementById("banner"), chip = document.getElementById("chip");
    if (b) { b.parentElement.classList.remove("hidden"); b.className = "banner err"; b.textContent = text; }
    if (chip) { chip.className = "chip booting"; chip.textContent = "no connection"; }
  }

  let shown = null;                           // the episode this page shows (null: none)
  let lost = false;                           // the last check failed

  async function start() {
    const c = key && base ? await current() : null;
    const j = (c && c.j) || {};
    shown = c && c.ok && j.id && j.phase !== "ended" ? j.id : null;
    window.SKYDIVE_REMOTE = {api: base, key: key || "", media: j.media || ""};
    window.SKYDIVE_RUN_ID = shown;
    if (!key) window.SKYDIVE_IDLE_NOTE = "Not connected: this page needs its link with the key (it ends in #key=…). " +
                                         "Ask the operator for it.";
    else if (!base) window.SKYDIVE_IDLE_NOTE = "Not connected: no board address. Open the page with &api=<board URL>.";
    else if (c.status === 403) {
      localStorage.removeItem("skydive_key");
      window.SKYDIVE_IDLE_NOTE = "Key not accepted: open the page with the link the operator gives you (it ends in #key=…).";
    } else if (!c.ok) {
      lost = true;
      window.SKYDIVE_IDLE_NOTE = "Not connected: " + (j.error || "HTTP " + c.status) + ". This page keeps trying.";
    }
    for (const f of ["common.js", "gui_model.js", "gui.js"]) await load(f);
    document.title = "Skydive · " + (shown ? String(j.task || "").toUpperCase().replace("_", ".") : "waiting for task");
    if (key && base && c.status !== 403) setTimeout(tick, 3000);
  }

  async function tick() {
    const c = await current();
    if (c.status === 403) {                   // a wrong key: stop asking (each wrong try counts towards a lockout)
      localStorage.removeItem("skydive_key");
      return say("Key not accepted: open the page with the link the operator gives you (it ends in #key=…).");
    }
    if (!c.ok) {
      lost = true;
      say((shown ? "Connection lost: " : "Not connected: ") + (c.j.error || "HTTP " + c.status) +
          ". This page keeps trying" + (shown ? "; the episode goes on when it is back." : "."));
    } else {
      const j = c.j, live = j.id && j.phase !== "ended";
      if (shown !== null && j.id !== shown) return location.reload();      // ended and gone, or a new episode
      if (shown === null && (live || lost)) return location.reload();       // a task has started, or now reachable
      if (lost) {                             // back during an episode: no reload (it would drop the form)
        lost = false;
        const b = document.getElementById("banner");
        b.className = "banner wait";
        b.textContent = "The connection is back: carry on.";
        if (document.getElementById("chip").dataset.phase === "your_turn") b.parentElement.classList.add("hidden");
      }
    }
    setTimeout(tick, c.status === 429 ? 60000 : 3000);
  }

  start();
})();
