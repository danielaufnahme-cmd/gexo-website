// Gexo docs: search. Type in the search field (or press "/" to jump to it).
(function () {
  "use strict";

  // ------------------------------------------------ theme (light / dark, remembered)
  var root_ = document.documentElement;
  var toggle = document.querySelector(".theme-toggle");
  var systemDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
  function isDark() {
    var t = root_.getAttribute("data-theme");
    return t ? t === "dark" : !!(systemDark && systemDark.matches);
  }
  function label() {
    if (!toggle) return;
    toggle.textContent = isDark() ? "Light" : "Dark";
    toggle.setAttribute("aria-label", isDark() ? "Switch to light mode" : "Switch to dark mode");
  }
  if (toggle) {
    toggle.hidden = false;
    label();
    toggle.addEventListener("click", function () {
      var next = isDark() ? "light" : "dark";
      root_.setAttribute("data-theme", next);
      try { localStorage.setItem("gexo-theme", next); } catch (e) {}
      label();
    });
    if (systemDark && systemDark.addEventListener) systemDark.addEventListener("change", label);
  }

  // ------------------------------------------------ OS tabs (macOS | Linux | Windows)
  // Without JS every panel shows, stacked under its own heading.
  var groups = document.querySelectorAll(".os-tabs");
  function guessOS() {
    var p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    var s = p + " " + navigator.userAgent;
    if (/Win/i.test(s)) return "windows";
    if (/Mac|iPhone|iPad/i.test(s)) return "macos";
    return "linux";
  }
  function showOS(os, focus) {
    for (var g = 0; g < groups.length; g++) {
      var tabs = groups[g].querySelectorAll('[role="tab"]');
      var panels = groups[g].querySelectorAll(".os-panel");
      for (var t = 0; t < tabs.length; t++) {
        var on = tabs[t].getAttribute("data-os") === os;
        tabs[t].setAttribute("aria-selected", String(on));
        tabs[t].tabIndex = on ? 0 : -1;
        panels[t].hidden = !on;
        if (on && focus === groups[g]) tabs[t].focus();
      }
    }
  }
  if (groups.length) {
    // A link to one of the headings (#windows) opens that tab.
    var osFromHash = function () {
      var target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      var panel = target && target.closest && target.closest(".os-panel");
      return panel ? panel.getAttribute("data-os") : null;
    };
    var chosen = osFromHash() || guessOS();
    window.addEventListener("hashchange", function () { var os = osFromHash(); if (os) showOS(os); });
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g], list = group.querySelector(".os-tablist");
      group.classList.add("js");
      list.hidden = false;
      var tabs = list.querySelectorAll('[role="tab"]'), panels = group.querySelectorAll(".os-panel");
      for (var t = 0; t < tabs.length; t++) {
        var id = "os-" + g + "-" + tabs[t].getAttribute("data-os");
        tabs[t].id = id + "-tab"; panels[t].id = id;
        tabs[t].setAttribute("aria-controls", id); panels[t].setAttribute("aria-labelledby", id + "-tab");
      }
      list.addEventListener("click", function (e) {
        var b = e.target.closest('[role="tab"]');
        if (b) showOS(b.getAttribute("data-os"));
      });
      list.addEventListener("keydown", function (e) {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        var all = Array.prototype.slice.call(this.querySelectorAll('[role="tab"]'));
        var i = all.indexOf(document.activeElement);
        if (i < 0) return;
        var n = all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length];
        showOS(n.getAttribute("data-os"), this.parentNode);
      });
    }
    showOS(chosen);
  }

  // ------------------------------------------------ Copy button on shell commands
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var area = document.createElement("textarea");
      area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
      document.body.appendChild(area); area.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(area);
      if (ok) resolve(); else reject(new Error("copy failed"));
    });
  }
  var cmds = document.querySelectorAll(".cmd");
  for (var c = 0; c < cmds.length; c++) {
    var btn = document.createElement("button");
    btn.type = "button"; btn.className = "copy"; btn.textContent = "Copy";
    btn.setAttribute("aria-label", "Copy commands");
    btn.addEventListener("click", function () {
      var b = this, code = b.parentNode.querySelector("code");
      copyText(code.textContent).then(function () { b.textContent = "Copied"; }, function () { b.textContent = "Press Ctrl+C"; })
        .then(function () { clearTimeout(b._t); b._t = setTimeout(function () { b.textContent = "Copy"; }, 1600); });
    });
    cmds[c].appendChild(btn);
  }

  // ------------------------------------------------ search
  var form = document.querySelector(".search");
  if (!form) return;
  var root = form.getAttribute("data-root") || "./";
  var input = form.querySelector(".search-input");
  var list = document.getElementById("search-results");
  var status = document.querySelector(".search-status");
  var index = null, loading = null, selected = -1;

  function loadIndex() {
    if (index) return Promise.resolve(index);
    if (loading) return loading;
    loading = fetch(root + "search-index.json")
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () {
        // file:// pages cannot fetch; load the same data as a script instead.
        return new Promise(function (resolve, reject) {
          var s = document.createElement("script");
          s.src = root + "search-index.js";
          s.onload = function () { resolve(window.GEXO_SEARCH_INDEX); };
          s.onerror = reject;
          document.head.appendChild(s);
        });
      })
      .then(function (data) { index = data; return data; });
    return loading;
  }

  function clearSearch() {
    input.value = ""; list.innerHTML = ""; status.textContent = ""; selected = -1;
    form.classList.remove("open");
  }
  function show() { form.classList.toggle("open", status.textContent !== ""); }
  document.addEventListener("click", function (e) {
    if (!form.contains(e.target)) form.classList.remove("open");
  });

  input.addEventListener("focus", function () {
    loadIndex().then(show).catch(function () { status.textContent = "The search index could not be loaded."; show(); });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    input.focus();
    input.select();
  });

  function esc(s) {
    return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  }
  function snippet(text, terms) {
    var low = text.toLowerCase(), at = -1;
    for (var i = 0; i < terms.length && at < 0; i++) at = low.indexOf(terms[i]);
    if (at < 0) return text.slice(0, 140);
    var start = Math.max(0, at - 50);
    return (start > 0 ? "…" : "") + text.slice(start, start + 160);
  }

  function run() {
    var q = input.value.trim().toLowerCase();
    list.innerHTML = ""; selected = -1; status.textContent = "";
    if (!q || !index) { show(); return; }
    var terms = q.split(/\s+/).filter(Boolean);
    var hits = [];
    index.forEach(function (page) {
      var title = page.t.toLowerCase();
      page.s.forEach(function (sec) {
        var head = sec.h.toLowerCase(), text = sec.x.toLowerCase();
        var score = 0;
        for (var i = 0; i < terms.length; i++) {
          var t = terms[i], s = 0;
          if (head.indexOf(t) >= 0) s += head === t ? 12 : 8;
          if (title.indexOf(t) >= 0) s += 4;
          if (text.indexOf(t) >= 0) s += 2 + Math.min(3, text.split(t).length - 2);
          if (!s) return;  // every term must match somewhere
          score += s;
        }
        if (!sec.a) score += 1;  // page top
        hits.push({ page: page, sec: sec, score: score });
      });
    });
    hits.sort(function (a, b) { return b.score - a.score; });
    hits = hits.slice(0, 12);
    if (!hits.length) { status.textContent = "No results for “" + input.value.trim() + "”."; show(); return; }
    hits.forEach(function (h, i) {
      var li = document.createElement("li");
      li.id = "sr-" + i;
      var href = root + h.page.u + (h.sec.a ? "#" + h.sec.a : "");
      var label = h.page.t + (h.sec.h !== h.page.t ? ", " + h.sec.h : "");
      li.innerHTML = '<a href="' + esc(href) + '">' + esc(label) + '</a><span class="snippet">' + esc(snippet(h.sec.x, terms)) + "</span>";
      list.appendChild(li);
    });
    status.textContent = hits.length + (hits.length === 1 ? " result" : " results");
    show();
    select(0);
  }
  function select(i) {
    var items = list.children;
    if (!items.length) return;
    selected = (i + items.length) % items.length;
    for (var k = 0; k < items.length; k++) items[k].setAttribute("aria-selected", String(k === selected));
    items[selected].scrollIntoView({ block: "nearest" });
  }
  input.addEventListener("input", function () { loadIndex().then(run); });
  input.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); select(selected + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); select(selected - 1); }
    else if (e.key === "Escape") { clearSearch(); input.blur(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      var item = list.children[selected];
      if (item) window.location.href = item.querySelector("a").href;
    }
  });
})();
