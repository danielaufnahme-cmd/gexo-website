// Gexo playground: the editor, the Run/Stop buttons and the output panel.
// Compiling happens in compiler-worker.js (the Python compiler on Pyodide),
// running in run-worker.js (the GVM as WebAssembly). The run worker is
// terminated to stop a program, and a fresh one is started for the next run.
(function () {
  "use strict";

  var config = JSON.parse(document.getElementById("play-config").textContent);
  var presets = config.presets;
  var TIMEOUT_S = config.timeout / 1000;

  var code = document.getElementById("code");
  var view = document.querySelector(".editor-view code");
  var viewPre = document.querySelector(".editor-view");
  var lines = document.querySelector(".editor-lines-inner");
  var runBtn = document.getElementById("run");
  var stopBtn = document.getElementById("stop");
  var presetSel = document.getElementById("preset");
  var output = document.getElementById("output");
  var statusEl = document.getElementById("status");

  var isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  if (isMac) {
    document.getElementById("code-hint").innerHTML = "<kbd>⌘</kbd>+<kbd>Enter</kbd> runs";
  }

  // ------------------------------------------------ highlighting (same rules as the docs)
  var KEYWORDS = "global const void string int float bool char if else true false print println while for break continue return import new class this null".split(" ");
  var TOKEN = new RegExp('(//[^\\n]*|/\\*[\\s\\S]*?\\*/)|("(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])+\')|\\b(' + KEYWORDS.join("|") + ')\\b', "g");
  function esc(s) {
    return s.replace(/[&<>]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]; });
  }
  function highlight(src) {
    var out = "", pos = 0, m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(src))) {
      out += esc(src.slice(pos, m.index));
      var cls = m[1] ? "tc" : m[2] ? "ts" : "tk";
      out += '<span class="' + cls + '">' + esc(m[0]) + "</span>";
      pos = TOKEN.lastIndex;
    }
    return out + esc(src.slice(pos));
  }

  var lineCount = 0;
  function refresh() {
    var src = code.value;
    // A trailing newline needs a character after it to get its own line box.
    view.innerHTML = highlight(src) + "\n ";
    var n = src.split("\n").length;
    if (n !== lineCount) {
      var s = "";
      for (var i = 1; i <= n; i++) s += i + "\n";
      lines.textContent = s;
      lineCount = n;
    }
    syncScroll();
  }
  function syncScroll() {
    viewPre.style.transform = "translate(" + -code.scrollLeft + "px," + -code.scrollTop + "px)";
    lines.style.transform = "translateY(" + -code.scrollTop + "px)";
  }
  code.addEventListener("input", refresh);
  code.addEventListener("scroll", syncScroll);

  // ------------------------------------------------ editing keys
  var escaped = false;  // Escape, then Tab: leave the editor (keyboard users)
  function insert(text) {
    // execCommand keeps the browser's undo history; setRangeText is the fallback.
    if (!document.execCommand || !document.execCommand("insertText", false, text)) {
      code.setRangeText(text, code.selectionStart, code.selectionEnd, "end");
      refresh();
    }
  }
  code.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      run();
      return;
    }
    if (e.key === "Escape") { escaped = true; return; }
    if (e.key === "Tab" && !escaped && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      var v = code.value, start = code.selectionStart, end = code.selectionEnd;
      var lineStart = v.lastIndexOf("\n", start - 1) + 1;
      if (e.shiftKey || start !== end && v.slice(start, end).indexOf("\n") >= 0) {
        indentLines(e.shiftKey);
      } else {
        insert("    ".slice((start - lineStart) % 4));
      }
      return;
    }
    escaped = false;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      // Keep the indentation of the line; one level more after "{".
      var val = code.value, at = code.selectionStart;
      var ls = val.lastIndexOf("\n", at - 1) + 1;
      var indent = /^[ \t]*/.exec(val.slice(ls, at))[0];
      if (/\{\s*$/.test(val.slice(ls, at))) indent += "    ";
      e.preventDefault();
      insert("\n" + indent);
    }
  });
  function indentLines(outdent) {
    var v = code.value, start = code.selectionStart, end = code.selectionEnd;
    var from = v.lastIndexOf("\n", start - 1) + 1;
    var to = end > start && v[end - 1] === "\n" ? end - 1 : end;
    var block = v.slice(from, to).split("\n").map(function (l) {
      return outdent ? l.replace(/^ {1,4}/, "") : "    " + l;
    }).join("\n");
    code.setSelectionRange(from, to);
    insert(block);
    code.setSelectionRange(from, from + block.length);
  }

  // ------------------------------------------------ presets, download, reset
  var current = presets[0];
  presetSel.addEventListener("change", function () {
    current = presets[presetSel.selectedIndex];
    setCode(current.code);
    clearOutput();
    if (ready()) setStatus("");
  });
  function setCode(text) {
    code.value = text;
    code.scrollTop = 0; code.scrollLeft = 0;
    refresh();
  }
  document.getElementById("reset").addEventListener("click", function () {
    setCode(current.code);
    clearOutput();
    if (ready()) setStatus("");
    code.focus();
  });
  document.getElementById("download").addEventListener("click", function () {
    var blob = new Blob([code.value], { type: "text/plain;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = current.file;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });
  document.getElementById("clear").addEventListener("click", function () {
    clearOutput();
    if (ready() && !running) setStatus("");
  });

  // ------------------------------------------------ output
  var pending = "", scheduled = false, shown = 0;
  function write(text) {
    pending += text;
    if (!scheduled) { scheduled = true; requestAnimationFrame(flush); }
  }
  function flush() {
    scheduled = false;
    if (!pending) return;
    var atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 40;
    output.appendChild(document.createTextNode(pending));
    shown += pending.length;
    pending = "";
    if (atBottom) output.scrollTop = output.scrollHeight;
  }
  function clearOutput() {
    pending = ""; shown = 0;
    output.textContent = "";
  }
  // Errors come with terminal colours (ANSI codes): turn them into styled spans.
  var ANSI = { "1;31": "d-err", "1;34": "d-gut", "1;36": "d-help", "1;32": "d-note", "1": "d-bold" };
  function diagnostic(text) {
    flush();
    var box = document.createElement("div");
    box.className = "diag";
    var re = /\x1b\[([\d;]*)m/g, pos = 0, cls = null, m, html = "";
    function add(s) { if (s) html += cls ? '<span class="' + cls + '">' + esc(s) + "</span>" : esc(s); }
    while ((m = re.exec(text))) {
      add(text.slice(pos, m.index));
      cls = m[1] === "0" || m[1] === "" ? null : ANSI[m[1]] || null;
      pos = re.lastIndex;
    }
    add(text.slice(pos));
    box.innerHTML = html;
    if (output.lastChild && output.lastChild.nodeType === 3 && !/\n$/.test(output.lastChild.data)) {
      output.appendChild(document.createTextNode("\n"));
    }
    output.appendChild(box);
    output.scrollTop = output.scrollHeight;
  }
  function note(text, kind) {
    flush();
    var p = document.createElement("div");
    p.className = "play-msg" + (kind ? " play-msg-" + kind : "");
    p.textContent = text;
    if (output.lastChild && output.lastChild.nodeType === 3 && !/\n$/.test(output.lastChild.data)) {
      output.appendChild(document.createTextNode("\n"));
    }
    output.appendChild(p);
    output.scrollTop = output.scrollHeight;
  }
  function setStatus(text) { statusEl.textContent = text; }

  // ------------------------------------------------ workers
  var compiler = null, compilerReady = false, compilerFailed = false;
  var runner = null, runnerReady = false, runnerFailed = false;
  var callbacks = {}, nextId = 1;
  var running = false, timer = null, job = null;

  function ready() { return compilerReady && runnerReady; }
  function updateButtons() {
    runBtn.disabled = !ready() || running;
    stopBtn.disabled = !running;
  }

  function startCompiler() {
    compiler = new Worker(config.compilerWorker, { type: "module" });
    compiler.onmessage = function (e) {
      var m = e.data;
      if (m.type === "ready") { compilerReady = true; loaded(); return; }
      if (m.type === "failed") { compilerFailed = true; loadFailed("the compiler: " + m.message); return; }
      var cb = callbacks[m.id];
      delete callbacks[m.id];
      if (cb) cb(m);
    };
    compiler.onerror = function (e) { compilerFailed = true; loadFailed("the compiler: " + (e.message || "worker error")); };
    compiler.postMessage({ type: "start", bundle: config.bundle });
  }
  function ask(msg, cb) {
    msg.id = nextId++;
    callbacks[msg.id] = cb;
    compiler.postMessage(msg);
  }

  function startRunner() {
    runnerReady = false;
    runner = new Worker(config.runWorker);
    runner.onmessage = onRunnerMessage;
    runner.onerror = function (e) {
      if (running) finish("The GVM failed: " + (e.message || "worker error"), "error");
      else { runnerFailed = true; loadFailed("the GVM: " + (e.message || "worker error")); }
    };
    runner.postMessage({ type: "load", wasm: config.wasm });
  }
  function onRunnerMessage(e) {
    var m = e.data;
    if (m.type === "ready") { runnerReady = true; loaded(); return; }
    if (m.type === "failed") { runnerFailed = true; loadFailed("the GVM: " + m.message); return; }
    if (!running) return;
    if (m.type === "out") { write(m.text); return; }
    if (m.type === "done") {
      clearTimeout(timer);
      var took = "Finished in " + formatMs(m.ms);
      if (m.status === "ok") { finish(took); }
      else if (m.status === "limit") {
        note("Output stopped at " + (config.limit / 1048576) + " MB; the program was stopped.", "warn");
        finish("Stopped: too much output");
      } else if (m.status === "error") {
        var j = job;
        ask({ type: "format", error: m.error, source: j.source, filename: j.filename }, function (r) {
          diagnostic(r.text);
          finish("Runtime error");
        });
      } else {
        note("The GVM crashed: " + m.error, "warn");
        finish("Crashed");
      }
    }
  }
  function formatMs(ms) {
    return ms < 1 ? "under 1 ms" : ms < 1000 ? Math.round(ms) + " ms" : (ms / 1000).toFixed(2) + " s";
  }

  var firstLoad = true;
  function loaded() {
    if (!ready()) return;
    // A restarted GVM worker (after Stop) keeps the "Stopped" status.
    if (firstLoad && !running) setStatus("Ready");
    firstLoad = false;
    updateButtons();
  }
  function loadFailed(why) {
    setStatus("Could not load");
    note("Could not load " + why.replace(/\.+$/, "") + ". Check your connection and reload the page.", "warn");
    updateButtons();
  }

  // ------------------------------------------------ run / stop
  function run() {
    if (!ready() || running) return;
    flush();
    clearOutput();
    running = true;
    updateButtons();
    setStatus("Compiling…");
    var source = code.value;
    job = { source: source, filename: current.file };
    ask({ type: "compile", source: source, filename: current.file }, function (r) {
      if (!running) return;
      if (!r.ok) {
        if (r.internal) note(r.text, "warn"); else diagnostic(r.text);
        finish("Compile error");
        return;
      }
      setStatus("Running…");
      runner.postMessage({ type: "run", json: r.text, limit: config.limit });
      timer = setTimeout(function () { stop("Stopped after " + TIMEOUT_S + " s"); }, config.timeout);
    });
  }
  function stop(why) {
    if (!running) return;
    clearTimeout(timer);
    // The GVM cannot be interrupted from outside: end its worker, start a new one.
    runner.terminate();
    startRunner();
    note(why + ".", "warn");
    finish(why);
  }
  function finish(text) {
    running = false;
    flush();
    setStatus(text);
    updateButtons();
    if (document.activeElement === stopBtn) code.focus();
  }

  runBtn.addEventListener("click", run);
  stopBtn.addEventListener("click", function () { stop("Stopped"); });

  refresh();
  if (typeof WebAssembly !== "object" || typeof Worker !== "function") {
    setStatus("Not supported");
    note("This browser cannot run the playground: it needs WebAssembly and Web Workers.", "warn");
    return;
  }
  startCompiler();
  startRunner();
})();
