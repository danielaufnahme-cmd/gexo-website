// Gexo playground: the run worker. Runs compiled bytecode on the GVM, built
// as WebAssembly (playground/ in the Gexo repository). The page terminates
// this worker to stop a program that runs too long.
// Messages in:  {type: "load", wasm} then {type: "run", json, limit}
// Messages out: {type: "ready"} | {type: "failed", message}
//               {type: "out", text} (while running)
//               {type: "done", status: "ok" | "error" | "limit", error, ms}
"use strict";

var module_ = null;

function run(json, limit) {
  var instance = null;
  var decoder = new TextDecoder("utf-8");
  instance = new WebAssembly.Instance(module_, {
    env: {
      gexo_write: function (ptr, len) {
        var bytes = new Uint8Array(instance.exports.memory.buffer, ptr, len);
        postMessage({ type: "out", text: decoder.decode(bytes, { stream: true }) });
      }
    }
  });
  var x = instance.exports;
  var input = new TextEncoder().encode(json);
  var ptr = x.gexo_alloc(input.length);
  new Uint8Array(x.memory.buffer, ptr, input.length).set(input);
  var t0 = performance.now();
  var code = x.gexo_run(ptr, input.length, limit);
  var ms = performance.now() - t0;
  var tail = decoder.decode();
  if (tail) postMessage({ type: "out", text: tail });
  var error = null;
  if (code === 1) {
    error = new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.gexo_error_ptr(), x.gexo_error_len()));
  }
  postMessage({ type: "done", status: ["ok", "error", "limit"][code], error: error, ms: ms });
}

self.onmessage = function (e) {
  var m = e.data;
  if (m.type === "load") {
    var loading = fetch(m.wasm).then(function (r) {
      if (!r.ok) throw new Error("could not load the GVM (" + r.status + ")");
      // compileStreaming needs the application/wasm type; otherwise compile the bytes.
      var type = r.headers.get("Content-Type") || "";
      if (WebAssembly.compileStreaming && type.indexOf("application/wasm") === 0) return WebAssembly.compileStreaming(r);
      return r.arrayBuffer().then(WebAssembly.compile);
    });
    loading.then(function (mod) { module_ = mod; postMessage({ type: "ready" }); },
      function (err) { postMessage({ type: "failed", message: String(err && err.message || err) }); });
  } else if (m.type === "run") {
    try {
      run(m.json, m.limit);
    } catch (err) {
      // A trap in the GVM (a bug, or out of memory).
      postMessage({ type: "done", status: "crash", error: String(err && err.message || err), ms: 0 });
    }
  }
};
