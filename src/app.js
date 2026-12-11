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
