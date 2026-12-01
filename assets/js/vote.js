/* PMF Factory — Best Presentation vote.
   Votes are stored as messages on a private ntfy.sh topic (no login, no backend).
   Each device gets a random voter id; only its latest vote counts.
   A "reset" message clears everything that came before it.
   A "lock" message freezes the result: votes after it are ignored until an "unlock". Messages expire after ~12 h. */
(function () {
  "use strict";
  var TOPIC = "pmf-vote-cd90c43851d5b75d";
  var BASE = "https://ntfy.sh/" + TOPIC;

  var CASES = [
    { id: "notion", name: "Notion", time: "13:30" },
    { id: "gymshark", name: "Gymshark", time: "13:50" },
    { id: "netflix", name: "Netflix", time: "14:10" },
    { id: "duolingo", name: "Duolingo", time: "14:30" },
    { id: "canva", name: "Canva", time: "15:00" },
    { id: "whatsapp", name: "WhatsApp", time: "15:20" },
    { id: "spotify", name: "Spotify", time: "15:40" },
    { id: "twint", name: "TWINT", time: "16:00" }
  ];
  var VALID = {};
  CASES.forEach(function (c) { VALID[c.id] = c; });

  function store(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; }
  }
  function voterId() {
    var id = store("pmf-voter");
    if (!id) {
      var a = new Uint8Array(8);
      (window.crypto || window.msCrypto).getRandomValues(a);
      id = Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
      store("pmf-voter", id);
    }
    return id;
  }

  /* Publish one message, retrying politely if the relay throttles (shared Wi-Fi). */
  function publish(text, tries) {
    tries = tries || 0;
    return fetch(BASE, { method: "POST", body: text })
      .then(function (r) {
        if (r.ok) return r.json();
        if ((r.status === 429 || r.status >= 500) && tries < 8) {
          return new Promise(function (res) { setTimeout(res, 2000 + Math.random() * 4000 * (tries + 1)); })
            .then(function () { return publish(text, tries + 1); });
        }
        throw new Error("HTTP " + r.status);
      });
  }

  /* Read all cached messages, oldest first. */
  function fetchAll() {
    return fetch(BASE + "/json?poll=1&since=all", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
      .then(function (t) {
        return t.split("\n").filter(Boolean).map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } })
          .filter(function (m) { return m && m.event === "message"; });
      });
  }

  /* Turn the message list into the current state. */
  function tally(msgs) {
    msgs = msgs.slice().sort(function (a, b) { return a.time - b.time; });
    var lastReset = -1;
    msgs.forEach(function (m, i) { if (m.message === "reset") lastReset = i; });
    var latest = {}, locked = false;
    msgs.slice(lastReset + 1).forEach(function (m) {
      var t = String(m.message || "");
      if (t === "lock") { locked = true; return; }
      if (t === "unlock") { locked = false; return; }
      if (locked) return; // votes sent while results are locked never count
      var p = t.split("|");
      if (p.length === 3 && p[0] === "v" && /^[0-9a-f]{16}$/.test(p[1]) && VALID[p[2]]) latest[p[1]] = p[2];
    });
    var counts = {}; CASES.forEach(function (c) { counts[c.id] = 0; });
    var total = 0;
    Object.keys(latest).forEach(function (v) { counts[latest[v]]++; total++; });
    return { counts: counts, total: total, latest: latest, locked: locked, resetId: lastReset >= 0 ? msgs[lastReset].id : "none" };
  }

  /* Live updates: one streaming connection, plus a full re-read on every event. */
  function watch(onState, onStatus) {
    var busy = false, again = false;
    function refresh() {
      if (busy) { again = true; return; }
      busy = true;
      fetchAll().then(function (m) { onStatus("live"); onState(tally(m)); })
        .catch(function () { onStatus("offline"); })
        .then(function () { busy = false; if (again) { again = false; refresh(); } });
    }
    refresh();
    if (window.EventSource) {
      var es = new EventSource(BASE + "/sse?since=" + Math.floor(Date.now() / 1000));
      es.onmessage = function () { setTimeout(refresh, 1500); }; // relay caches new messages after ~1 s
      // the browser reconnects the stream by itself; status comes from the reads above
    }
    setInterval(refresh, 20000); // safety net if the stream drops silently
    return refresh;
  }

  window.PMFVote = { CASES: CASES, VALID: VALID, voterId: voterId, publish: publish, watch: watch, store: store };
})();
