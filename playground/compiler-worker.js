// Gexo playground: the compiler worker (a module worker). Loads Pyodide
// (Python in WebAssembly) and the Gexo compiler, then compiles programs and
// renders error messages.
// Messages in:  {id, type: "compile", source, filename}
//               {id, type: "format", error, source, filename}
// Messages out: {type: "ready"} | {type: "failed", message}
//               {id, ok, text}  (text: bytecode JSON, or an error with ANSI colours)
"use strict";

var PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
var py = null;

function start(bundleUrl) {
  return Promise.all([
    import(PYODIDE + "pyodide.mjs").then(function (m) { return m.loadPyodide({ indexURL: PYODIDE }); }),
    fetch(bundleUrl).then(function (r) {
      if (!r.ok) throw new Error("could not load the compiler (" + r.status + ")");
      return r.json();
    })
  ]).then(function (both) {
    var pyodide = both[0], files = both[1];
    var home = "/home/pyodide/gexo";
    Object.keys(files).forEach(function (name) {
      // compiler/*.py, std/*.gx (the standard library), ...
      var folder = name.lastIndexOf("/") > 0 ? "/" + name.slice(0, name.lastIndexOf("/")) : "";
      pyodide.FS.mkdirTree(home + folder);
      pyodide.FS.writeFile(home + "/" + name, files[name]);
    });
    pyodide.FS.mkdirTree("/home/pyodide/work");
    pyodide.runPython(
      "import os, sys\n" +
      "sys.path.insert(0, " + JSON.stringify(home) + ")\n" +
      "os.chdir('/home/pyodide/work')\n" +
      "import playground_compiler\n");
    py = pyodide.globals.get("playground_compiler");
  });
}

function call(name, args) {
  var fn = py[name];
  try {
    var result = fn.apply(null, args);
    if (typeof result === "string") return result;
    var pair = result.toJs();
    result.destroy();
    return pair;
  } finally {
    fn.destroy();
  }
}

self.onmessage = function (e) {
  var m = e.data;
  if (m.type === "start") {
    start(m.bundle).then(function () { postMessage({ type: "ready" }); },
      function (err) { postMessage({ type: "failed", message: String(err && err.message || err) }); });
    return;
  }
  try {
    if (m.type === "compile") {
      var pair = call("compile_program", [m.source, m.filename]);
      postMessage({ id: m.id, ok: pair[0], text: pair[1] });
    } else if (m.type === "format") {
      postMessage({ id: m.id, ok: true, text: call("format_runtime", [m.error, m.source, m.filename]) });
    }
  } catch (err) {
    // A bug in the compiler itself: show Python's message, not a page crash.
    var text = String(err && err.message || err).trim().split("\n").slice(-1)[0];
    postMessage({ id: m.id, ok: false, internal: true, text: "internal compiler error: " + text });
  }
};
