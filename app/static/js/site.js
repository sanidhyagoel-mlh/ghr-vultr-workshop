// Aqueduct: public page.
// Every button sends a custom event to Umami (the tracker in <head>).
// The admin dashboard reads those event counts through /api/stats.

(function () {
  "use strict";

  document.documentElement.classList.add("js");

  // localStorage can be missing or throw (private mode, blocked storage).
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  };

  // Events fired before the tracker has loaded wait here.
  var pending = [];
  function track(name) {
    if (window.umami && typeof window.umami.track === "function") {
      window.umami.track(name);
    } else {
      pending.push(name);
    }
  }
  var tries = 0;
  (function flush() {
    if (window.umami && typeof window.umami.track === "function") {
      while (pending.length) window.umami.track(pending.shift());
      return;
    }
    if (++tries < 40) setTimeout(flush, 500);
  })();

  function showDone(container) {
    container.classList.add("is-done");
    var fb = container.querySelector(".feedback") ||
      (container.nextElementSibling && container.nextElementSibling.classList.contains("feedback")
        ? container.nextElementSibling : null);
    if (fb) fb.textContent = fb.getAttribute("data-done-text");
  }

  // "Ave!": one salute per browser.
  document.querySelectorAll("[data-once]").forEach(function (box) {
    var name = box.getAttribute("data-once");
    var key = "aqueduct:" + name;
    var btn = box.querySelector("button");
    if (store.get(key)) { showDone(box); btn.disabled = true; return; }
    btn.addEventListener("click", function () {
      if (store.get(key)) return;
      store.set(key, "1");
      track(name);
      btn.disabled = true;
      showDone(box);
    });
  });

  // Pick-one groups: the thumbs vote and the province picker.
  var prefixes = { vote: "thumb-", province: "from-" };
  document.querySelectorAll("[data-group]").forEach(function (group) {
    var name = group.getAttribute("data-group");
    var key = "aqueduct:" + name;
    var buttons = group.querySelectorAll("button[data-choice]");

    function lock(choice) {
      buttons.forEach(function (b) {
        b.disabled = true;
        if (b.getAttribute("data-choice") === choice) {
          b.classList.add("is-picked");
          b.setAttribute("aria-pressed", "true");
        }
      });
      showDone(group);
    }

    var saved = store.get(key);
    if (saved) { lock(saved); return; }

    buttons.forEach(function (b) {
      b.addEventListener("click", function () {
        if (store.get(key)) return;
        var choice = b.getAttribute("data-choice");
        store.set(key, choice);
        track(prefixes[name] + choice);
        lock(choice);
      });
    });
  });

  // Presence ping: Umami counts a visitor as "active" for 5 minutes after
  // their last event. A ping every 2 minutes (only while the tab is visible)
  // keeps people who are sitting on the page in the live count.
  setInterval(function () {
    if (document.visibilityState === "visible") track("presence");
  }, 120000);

  // Fade sections in as they scroll into view.
  var items = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) {
    items.forEach(function (el) { el.classList.add("is-visible"); });
    return;
  }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15 });
  items.forEach(function (el) { io.observe(el); });
})();
