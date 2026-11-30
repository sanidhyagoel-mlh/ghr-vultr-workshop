// Aqueduct: admin dashboard. Talks to exactly two routes:
//   POST/DELETE /api/login   and   GET /api/stats

(function () {
  "use strict";

  var POLL_MS = 5000;
  var $ = function (id) { return document.getElementById(id); };
  var loginView = $("login");
  var dashView = $("dash");
  var timer = null;
  var lockTimer = null;
  var shown = {}; // last number shown per element, for the count-up animation

  // ---- Roman numerals (the Romans wrote zero as N, for "nulla") ----------
  function roman(n) {
    if (n <= 0) return "N";
    if (n >= 4000) return n.toLocaleString();
    var map = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
      [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
    var out = "";
    map.forEach(function (pair) { while (n >= pair[0]) { out += pair[1]; n -= pair[0]; } });
    return out;
  }

  function countTo(id, value) {
    var el = $(id);
    var from = shown[id] || 0;
    shown[id] = value;
    if (from === value || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.textContent = value.toLocaleString();
      return;
    }
    var start = performance.now();
    (function step(now) {
      var t = Math.min(1, (now - start) / 700);
      var eased = 1 - Math.pow(1 - t, 3);
      el.textContent = Math.round(from + (value - from) * eased).toLocaleString();
      if (t < 1) requestAnimationFrame(step);
    })(start);
  }

  // ---- Views ----------------------------------------------------------------
  function showLogin(message) {
    stopPolling();
    dashView.hidden = true;
    loginView.hidden = false;
    $("login-msg").textContent = message || "";
    $("password").focus();
  }

  function showDash() {
    loginView.hidden = true;
    dashView.hidden = false;
    startPolling();
  }

  // ---- Login ----------------------------------------------------------------
  function lockFor(seconds) {
    var btn = $("login-btn");
    var until = Date.now() + seconds * 1000;
    btn.disabled = true;
    clearInterval(lockTimer);
    function tick() {
      var left = Math.max(0, Math.round((until - Date.now()) / 1000));
      var mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, "0");
      $("login-msg").textContent = "Too many wrong passwords. Locked for " + mm + ":" + ss + ".";
      if (left === 0) {
        clearInterval(lockTimer);
        btn.disabled = false;
        $("login-msg").textContent = "";
      }
    }
    tick();
    lockTimer = setInterval(tick, 1000);
  }

  $("login-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var btn = $("login-btn");
    var input = $("password");
    btn.disabled = true;
    fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ password: input.value })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        input.value = "";
        if (res.ok) { btn.disabled = false; showDash(); return; }
        if (res.status === 429) {
          var retry = body.retryAfter || Number(res.headers.get("Retry-After")) || 60;
          lockFor(retry);
          return;
        }
        btn.disabled = false;
        if (res.status === 401) {
          var left = body.attemptsLeft;
          $("login-msg").textContent = "Wrong password. " + left + (left === 1 ? " attempt" : " attempts") + " left.";
        } else {
          $("login-msg").textContent = "Something went wrong (" + res.status + ").";
        }
      });
    }).catch(function () {
      btn.disabled = false;
      $("login-msg").textContent = "Can't reach the server.";
    });
  });

  $("logout").addEventListener("click", function () {
    fetch("/api/login", { method: "DELETE", credentials: "same-origin" })
      .finally(function () { showLogin(""); });
  });

  // ---- Polling --------------------------------------------------------------
  function startPolling() {
    stopPolling();
    poll();
  }
  function stopPolling() { clearTimeout(timer); timer = null; }

  function setStatus(text, stale) {
    $("live-text").textContent = text;
    $("live-pill").classList.toggle("is-stale", !!stale);
  }

  function poll() {
    fetch("/api/stats", { credentials: "same-origin", cache: "no-store" })
      .then(function (res) {
        if (res.status === 401) { showLogin(""); return null; }
        if (res.status === 503) { setStatus("Starting", true); $("updated").textContent = "Analytics is starting up…"; return null; }
        if (res.status === 429) { setStatus("Slowing down", true); return null; }
        if (!res.ok) { setStatus("Reconnecting", true); return null; }
        return res.json();
      })
      .then(function (data) {
        if (data) { render(data); setStatus("Live", false); }
      })
      .catch(function () { setStatus("Offline", true); })
      .finally(function () {
        if (!dashView.hidden) timer = setTimeout(poll, POLL_MS);
      });
  }

  // ---- Rendering ------------------------------------------------------------
  function render(d) {
    $("active-roman").textContent = roman(d.active);
    countTo("active", d.active);
    countTo("visitors", d.visitors);
    countTo("pageviews", d.pageviews);
    countTo("salutes", d.salutes);
    $("window-label").textContent = "last " + d.windowHours + " hours";
    $("updated").textContent = "Updated " + new Date(d.generatedAt).toLocaleTimeString();

    // Verdict
    var up = d.thumbs.up, down = d.thumbs.down, total = up + down;
    countTo("thumbs-up", up);
    countTo("thumbs-down", down);
    $("split-up").style.width = total ? (up / total * 100) + "%" : "0";
    $("split-down").style.width = total ? (down / total * 100) + "%" : "0";
    $("verdict-text").textContent = !total ? "No votes yet"
      : up === down ? "The crowd is split, " + total + " votes"
      : (up > down ? "Spared" : "Condemned") + " · " + Math.round(Math.max(up, down) / total * 100) + "% of " + total + " votes";

    renderProvinces(d.provinces);
    renderChart(d.arrivals);
  }

  function renderProvinces(list) {
    var bars = $("bars");
    var sorted = list.slice().sort(function (a, b) { return b.count - a.count; });
    var max = Math.max(1, sorted[0] ? sorted[0].count : 1);
    var total = sorted.reduce(function (s, p) { return s + p.count; }, 0);
    $("province-total").textContent = total + (total === 1 ? " answer" : " answers");

    // Build rows once, then reorder and resize them.
    sorted.forEach(function (p, i) {
      var row = bars.querySelector('[data-key="' + p.key + '"]');
      if (!row) {
        row = document.createElement("li");
        row.className = "bar-row";
        row.setAttribute("data-key", p.key);
        row.innerHTML = '<span class="bar-name"></span><span class="bar-track"><span class="bar-fill"></span></span><span class="bar-count"></span>';
        row.querySelector(".bar-name").textContent = p.name;
      }
      bars.appendChild(row);
      row.classList.toggle("is-top", i === 0 && p.count > 0);
      row.querySelector(".bar-fill").style.width = (p.count / max * 100) + "%";
      row.querySelector(".bar-count").textContent = p.count;
    });
  }

  // Area chart of arrivals per minute, drawn as SVG (no chart library).
  var SVG_NS = "http://www.w3.org/2000/svg";
  function renderChart(points) {
    var W = 600, H = 200, MIN = 60000;
    var now = Math.floor(Date.now() / MIN) * MIN;
    var buckets = new Array(60).fill(0);
    (points || []).forEach(function (p) {
      var iso = String(p.t).replace(" ", "T");
      if (!/[zZ]|[+-]\d\d:?\d\d$/.test(iso)) iso += "Z";
      var t = Date.parse(iso);
      var idx = 59 - Math.round((now - t) / MIN);
      if (idx >= 0 && idx < 60) buckets[idx] += p.n;
    });
    var max = Math.max.apply(null, buckets);
    $("peak").textContent = "Peak " + max + " / min";
    var top = Math.max(4, max);
    var step = W / 59;
    var coords = buckets.map(function (v, i) {
      return [i * step, H - (v / top) * (H - 16)];
    });
    var line = coords.map(function (c, i) { return (i ? "L" : "M") + c[0].toFixed(1) + " " + c[1].toFixed(1); }).join(" ");
    var area = line + " L" + W + " " + H + " L0 " + H + " Z";

    var svg = $("chart");
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    var defs = document.createElementNS(SVG_NS, "defs");
    var grad = document.createElementNS(SVG_NS, "linearGradient");
    grad.setAttribute("id", "fade");
    grad.setAttribute("x1", "0"); grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "0"); grad.setAttribute("y2", "1");
    [["0", "0.45"], ["1", "0"]].forEach(function (s) {
      var stop = document.createElementNS(SVG_NS, "stop");
      stop.setAttribute("offset", s[0]);
      stop.setAttribute("stop-color", "#d7773d");
      stop.setAttribute("stop-opacity", s[1]);
      grad.appendChild(stop);
    });
    defs.appendChild(grad);
    svg.appendChild(defs);

    [0.25, 0.5, 0.75].forEach(function (f) {
      var g = document.createElementNS(SVG_NS, "line");
      g.setAttribute("x1", "0"); g.setAttribute("x2", String(W));
      g.setAttribute("y1", String(H * f)); g.setAttribute("y2", String(H * f));
      g.setAttribute("stroke", "rgba(251,238,228,0.08)");
      g.setAttribute("vector-effect", "non-scaling-stroke");
      svg.appendChild(g);
    });

    var a = document.createElementNS(SVG_NS, "path");
    a.setAttribute("d", area);
    a.setAttribute("fill", "url(#fade)");
    svg.appendChild(a);

    var l = document.createElementNS(SVG_NS, "path");
    l.setAttribute("d", line);
    l.setAttribute("fill", "none");
    l.setAttribute("stroke", "#f3b98c");
    l.setAttribute("stroke-width", "2");
    l.setAttribute("stroke-linejoin", "round");
    l.setAttribute("vector-effect", "non-scaling-stroke");
    svg.appendChild(l);
  }

  // ---- Boot: already logged in? Try the stats endpoint. -------------------
  fetch("/api/stats", { credentials: "same-origin", cache: "no-store" })
    .then(function (res) { if (res.status === 401) showLogin(""); else showDash(); })
    .catch(function () { showLogin("Can't reach the server."); });
})();
