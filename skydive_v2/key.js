// skydive_v1 on the website: the link https://yang-ziyi.com/skydive_v1/#key=<public key>[&api=<board URL>] keeps the key
// (and a test board's address) in this browser, under the same names as skydive_v0's page (remote.js), and takes them
// out of the address bar at once, before anything else loads, so Skydive's screenshots never show the key. A key link
// opened in a tab that already shows the page only changes the hash: the page loads again to read it.
"use strict";
(function () {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("key")) localStorage.setItem("skydive_key", hash.get("key"));
  if (hash.has("api")) {
    if (hash.get("api")) localStorage.setItem("skydive_api", hash.get("api"));
    else localStorage.removeItem("skydive_api");
  }
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  window.addEventListener("hashchange", () => location.reload());
})();
