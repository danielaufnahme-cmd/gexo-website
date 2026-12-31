"""Build the Gexo documentation website from the Markdown docs.

The Markdown lives in the gexo repository's docs/ folder, which is
expected at ../docs relative to this website folder.

Run from anywhere:

    uv run --with markdown python build.py

Output (next to this file): index.html, docs/**/index.html, playground/,
assets/, search-index.json and search-index.js.

The playground (playground/) also needs the GVM built as WebAssembly by
../playground/build.sh; see build_playground() and README.md.
"""

import hashlib
import html
import json
import posixpath
import re
import shutil
import sys
from pathlib import Path

try:
    import markdown
except ImportError:
    sys.exit("build.py needs the 'markdown' package. Run: uv run --with markdown python build.py")

SITE = Path(__file__).resolve().parent
SRC = SITE / "src"
DOCS = SITE.parent / "docs"
REPO = SITE.parent
PLAYGROUND = REPO / "playground"
PLAYGROUND_WASM = PLAYGROUND / "target" / "wasm32-unknown-unknown" / "release" / "gexo_playground.wasm"
REPO_URL = "https://github.com/danielaufnahme-cmd/Gexo"
SITE_URL = "https://getgexo.dev"
BLOB_URL = REPO_URL + "/blob/main/"

# (Markdown file relative to docs/, sidebar label). Order = sidebar and prev/next order.
GUIDE = [
    ("README.md", "Overview"),
    ("getting-started.md", "Getting started"),
    ("tutorial.md", "Tutorial"),
    ("compared-to-other-languages.md", "Language comparison"),
    ("cli.md", "Command line"),
    ("running-and-debugging.md", "Running and debugging"),
    ("how-it-works.md", "How it works"),
    ("roadmap-and-limits.md", "Roadmap & limits"),
]
REFERENCE = [
    ("reference/types-and-values.md", "Types and values"),
    ("reference/variables.md", "Variables"),
    ("reference/operators.md", "Operators"),
    ("reference/control-flow.md", "Control flow"),
    ("reference/functions.md", "Functions"),
    ("reference/arrays.md", "Arrays"),
    ("reference/classes.md", "Classes"),
    ("reference/globals-and-scope.md", "Globals and scope"),
    ("reference/printing.md", "Printing"),
    ("reference/modules.md", "Modules"),
    ("reference/stdlib.md", "Standard library"),
    ("reference/python-imports.md", "Python imports"),
    ("reference/c-imports.md", "C libraries"),
    ("reference/comments.md", "Comments"),
    ("reference/errors.md", "Errors"),
]
# Pages that may not exist yet; they are left out of the site (with a note) instead of failing the build.
OPTIONAL = {"running-and-debugging.md", "compared-to-other-languages.md"}
SKIPPED = [m for m in OPTIONAL if not (DOCS / m).is_file()]
GUIDE = [p for p in GUIDE if p[0] not in SKIPPED]
SECTIONS = [("Guide", GUIDE), ("Reference", REFERENCE)]
PAGES = GUIDE + REFERENCE
# Prev/next order follows the docs' own "Next:" links: guide basics, the reference, then tools and internals.
READING_ORDER = GUIDE[:3] + REFERENCE + GUIDE[3:]

CALLOUTS = {"NOTE": "Note", "TIP": "Tip", "IMPORTANT": "Important", "WARNING": "Warning", "CAUTION": "Caution"}


# ---------------------------------------------------------------- paths

def out_path(md_rel):
    """docs-relative Markdown path -> site-relative HTML file. Every page is a folder with
    an index.html, so its URL is the folder: docs/tutorial/index.html -> /docs/tutorial/."""
    if md_rel == "README.md":
        return "docs/index.html"
    return "docs/" + md_rel[:-3] + "/index.html"


def url_of(page):
    """Site-relative file -> its clean URL path (no index.html)."""
    return page[:-len("index.html")] if page.endswith("index.html") else page


def rel_link(from_page, to_page):
    """Relative clean URL from one site-relative file to another ("../tutorial/", never index.html)."""
    rel = posixpath.relpath(to_page, posixpath.dirname(from_page) or ".")
    if rel == "index.html" or rel.endswith("/index.html"):
        rel = rel[:-len("index.html")] or "./"
    return rel


def root_of(page):
    depth = page.count("/")
    return "../" * depth if depth else "./"


# ---------------------------------------------------------------- code blocks

CODE_BLOCK = re.compile(r'<pre><code(?: class="language-(\w+)")?>(.*?)</code></pre>', re.S)


GEXO_LANGS = {"java", "gnx", "gexo"}
SHELL_LANGS = {"sh", "bash", "shell", "console", "powershell", "ps1", "pwsh", "bat", "cmd"}
KEYWORDS = ("global const void string int float bool char if else true false print println "
            "while for break continue return new import class this null").split()
TOKEN = re.compile(r'(?P<c>//[^\n]*|/\*.*?\*/)|(?P<s>"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])+\')|(?P<k>\b(?:' + "|".join(KEYWORDS) + r')\b)', re.S)


def highlight(code):
    """Gexo source -> HTML with muted colours for comments, strings and keywords."""
    out, pos = [], 0
    for m in TOKEN.finditer(code):
        out.append(html.escape(code[pos:m.start()], quote=False))
        out.append(f'<span class="t{m.lastgroup}">{html.escape(m.group(0), quote=False)}</span>')
        pos = m.end()
    out.append(html.escape(code[pos:], quote=False))
    return "".join(out)


def code_block_html(lang, code, after_code):
    """Render one fenced block as preformatted text. `code` is plain text (not escaped)."""
    code = code.rstrip(chr(10))
    if lang == "text" and after_code:
        return f'<p class="out-label">Output</p><pre class="output"><code>{html.escape(code, quote=False)}</code></pre>'
    body = highlight(code) if lang in GEXO_LANGS else html.escape(code, quote=False)
    if lang in SHELL_LANGS:
        # Shell commands get a Copy button (added by app.js).
        return f'<div class="cmd"><pre><code>{body}</code></pre></div>'
    return f'<pre><code>{body}</code></pre>'


# ---------------------------------------------------------------- OS tabs (macOS | Linux | Windows)

OS_NAMES = {"macOS": "macos", "Linux": "linux", "Windows": "windows"}
OS_HEADING = re.compile(r'<h3 id="([^"]+)">(macOS|Linux|Windows)</h3>')


def os_tabs_html(panels):
    """panels: [(os_key, label, inner_html)]. Without JS all panels show, stacked, each with its label."""
    tabs = "".join(f'<button type="button" role="tab" data-os="{key}">{label}</button>' for key, label, _ in panels)
    body = "".join(f'<div class="os-panel" role="tabpanel" data-os="{key}">{inner}</div>' for key, _, inner in panels)
    return f'<div class="os-tabs"><div class="os-tablist" role="tablist" aria-label="Operating system" hidden>{tabs}</div>{body}</div>'


def render_os_tabs(body):
    """Turn consecutive '### macOS' / '### Linux' / '### Windows' sections into one tab group."""
    next_heading = re.compile(r"<h[1-6][ >]")
    spans = []  # (start, end, label) of each OS section; it ends at the next heading
    for h in OS_HEADING.finditer(body):
        nxt = next_heading.search(body, h.end())
        spans.append((h.start(), nxt.start() if nxt else len(body), h.group(2)))
    groups = []
    for span in spans:
        if groups and groups[-1][-1][1] == span[0]:
            groups[-1].append(span)
        else:
            groups.append([span])
    out, pos = [], 0
    for group in groups:
        if len(group) < 2:
            continue
        # The last section ends after its first code block: text below it (before the next
        # heading) is about all systems, so it stays outside the tabs.
        last_start, last_end, last_label = group[-1]
        block = re.compile(r'</pre>(?:</div>)?').search(body, last_start, last_end)
        if block:
            group[-1] = (last_start, block.end(), last_label)
        out.append(body[pos:group[0][0]])
        out.append(os_tabs_html([(OS_NAMES[label], label, body[a:b]) for a, b, label in group]))
        pos = group[-1][1]
    out.append(body[pos:])
    return "".join(out)


def install_commands():
    """[(os_key, label, lang, code)] from the '### macOS/Linux/Windows' parts of the Install section, or []."""
    text = (DOCS / "getting-started.md").read_text(encoding="utf-8")
    m = re.search(r"^## Install\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    found = []
    for label, key in OS_NAMES.items():
        c = re.search(r"^### " + label + r"\s*\n.*?```(\w+)\n(.*?)```", m.group(1) if m else "", re.S | re.M)
        if c:
            found.append((key, label, c.group(1), c.group(2)))
    return found if len(found) == len(OS_NAMES) else []


def render_code_blocks(body):
    parts, pos, prev_end, prev_kind = [], 0, -1, None
    for m in CODE_BLOCK.finditer(body):
        lang = m.group(1)
        between = body[max(prev_end, 0):m.start()]
        # Output = right after a code block, or introduced by a sentence like "... prints the usage text:".
        intro = re.sub(r"<[^>]+>", "", between).strip()
        after_code = (prev_kind not in (None, "text") and intro == "") or (intro.endswith(":") and "print" in intro.split("\n")[-1])
        parts.append(body[pos:m.start()])
        # "Java:" right before a java block means real Java (comparison page), not Gexo: no Gexo colours.
        shown = "java-real" if lang == "java" and intro.split("\n")[-1].strip() == "Java:" else lang
        parts.append(code_block_html(shown, html.unescape(m.group(2)), after_code))
        pos = prev_end = m.end()
        prev_kind = lang
    parts.append(body[pos:])
    return "".join(parts)


# ---------------------------------------------------------------- Markdown post-processing

def github_slug(value, separator="-"):
    value = value.strip().lower()
    value = re.sub(r"[^\w\- ]", "", value)
    return value.replace(" ", separator)


def render_callouts(body):
    def repl(m):
        inner = m.group(1)
        c = re.match(r"\s*<p>\[!(\w+)\]\s*", inner)
        if not c or c.group(1).upper() not in CALLOUTS:
            return m.group(0)
        kind = c.group(1).upper()
        rest = "<p>" + inner[c.end():]
        rest = re.sub(r"^<p>\s*</p>\s*", "", rest)
        return '<div class="callout">' + re.sub(r"^<p>", f"<p>{CALLOUTS[kind]}: ", rest.strip(), count=1) + "</div>"
    return re.sub(r"<blockquote>(.*?)</blockquote>", repl, body, flags=re.S)


def make_link_rewriter(md_rel, page, md_to_page):
    def repl(m):
        href = html.unescape(m.group(1))
        if re.match(r"^[a-z][a-z0-9+.-]*:", href, re.I) or href.startswith("#") or href.startswith("//"):
            return m.group(0)
        path, _, frag = href.partition("#")
        target = posixpath.normpath(posixpath.join(posixpath.dirname(md_rel), path))
        if target in md_to_page:
            new = rel_link(page, md_to_page[target])
        else:
            repo_path = posixpath.normpath(posixpath.join("docs", target))
            new = BLOB_URL + repo_path
        if frag:
            new += "#" + frag
        return f'href="{html.escape(new)}"'
    return repl


def wrap_tables(body):
    # GitHub turns an escaped pipe (\|) inside a table cell into |, also inside code spans.
    def repl(m):
        return '<div class="table-wrap">' + m.group(1).replace("\\|", "|") + "</div>"
    return re.sub(r"(<table>.*?</table>)", repl, body, flags=re.S)


def strip_tags(s):
    s = re.sub(r'<a class="headerlink".*?</a>', "", s)
    return html.unescape(re.sub(r"<[^>]+>", "", s))


def search_sections(body, title):
    """Split rendered page HTML at h2/h3 into (heading, anchor, text) records."""
    pieces = re.split(r'(<h[23] id="[^"]+">.*?</h[23]>)', body, flags=re.S)
    sections, heading, anchor = [], title, ""
    for piece in pieces:
        h = re.match(r'<h[23] id="([^"]+)">(.*?)</h[23]>', piece, re.S)
        if h:
            anchor, heading = h.group(1), strip_tags(h.group(2)).strip()
            continue
        text = re.sub(r'<h1[^>]*>.*?</h1>', "", piece, flags=re.S)
        text = re.sub(r'<p class="out-label">.*?</p>', "", text, flags=re.S)
        text = re.sub(r"</(p|li|td|th|pre|div|aside|h4)>", " ", text)
        text = re.sub(r"\s+", " ", strip_tags(text)).strip()
        if text or anchor:
            sections.append({"h": heading, "a": anchor, "x": text[:1200]})
    return sections


# ---------------------------------------------------------------- templates

def read_src(name):
    return (SRC / name).read_text(encoding="utf-8")


def fill(template, **values):
    for key, val in values.items():
        template = template.replace("{{" + key + "}}", val)
    leftover = re.findall(r"\{\{\w+\}\}", template)
    if leftover:
        sys.exit(f"build.py: template placeholder(s) not filled: {sorted(set(leftover))}")
    return template


def header_html(page):
    root = root_of(page)
    return fill(read_src("header.html"), root=root, repo=REPO_URL,
                docs_href=root + "docs/", play_href=root + "playground/", tut_href=root + "docs/tutorial/", ref_href=root + "docs/reference/types-and-values/")


def sidebar_html(page):
    out = []
    for name, items in SECTIONS:
        out.append(f'<p class="nav-head">{name}</p>\n<ul>')
        for md_rel, label in items:
            target = out_path(md_rel)
            current = ' aria-current="page"' if target == page else ""
            out.append(f'<li><a href="{rel_link(page, target)}"{current}>{html.escape(label)}</a></li>')
        out.append("</ul>")
    return "\n".join(out)


def pager_html(page, md_rel_current):
    index = [m for m, _ in READING_ORDER].index(md_rel_current)

    def link(i, rel, label_dir):
        md_rel, label = READING_ORDER[i]
        return (f'<a class="{rel}" href="{rel_link(page, out_path(md_rel))}" rel="{rel}">'
                f'<span class="muted">{label_dir}</span> {html.escape(label)}</a>')
    prev_ = link(index - 1, "prev", "Previous") if index > 0 else ""
    next_ = link(index + 1, "next", "Next") if index < len(READING_ORDER) - 1 else ""
    return f'<nav class="pager" aria-label="Previous and next page">{prev_}{next_}</nav>'


# ---------------------------------------------------------------- build

def build_page(md_rel, index, md_to_page):
    source = (DOCS / md_rel).read_text(encoding="utf-8")
    md = markdown.Markdown(extensions=["fenced_code", "tables", "toc", "sane_lists"], extension_configs={
        "toc": {"slugify": github_slug, "toc_depth": "1-3"}})
    body = md.convert(source)
    title_m = re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S)
    title = strip_tags(title_m.group(1)).strip() if title_m else PAGES[index][1]

    page = out_path(md_rel)
    body = re.sub(r'href="([^"]*)"', make_link_rewriter(md_rel, page, md_to_page), body)
    body = render_code_blocks(body)
    body = render_os_tabs(body)
    body = render_callouts(body)
    body = wrap_tables(body)

    section = "Reference" if md_rel.startswith("reference/") else "Guide"
    desc_m = re.search(r"</h1>\s*<p>(.*?)</p>", body, re.S)
    desc = strip_tags(desc_m.group(1)).strip() if desc_m else title
    doc = fill(read_src("page.html"), title=html.escape(title), description=html.escape(desc, quote=True),
               canonical=SITE_URL + "/" + url_of(page),
               root=root_of(page), header=header_html(page), sidebar=sidebar_html(page),
               content=body, pager=pager_html(page, md_rel), repo=REPO_URL)
    write(page, doc)
    return {"t": title, "u": url_of(page), "g": section, "s": search_sections(body, title)}


def read_version():
    """The version comes from pyproject.toml, the one place it is set.
    0.0.x is alpha, 0.x (x >= 1) is beta, 1.x and up is a release."""
    pyproject = DOCS.parent / "pyproject.toml"
    m = re.search(r'^version\s*=\s*"([^"]+)"', pyproject.read_text(encoding="utf-8"), re.M)
    if not m:
        sys.exit(f"build.py: no version found in {pyproject}")
    version = m.group(1)
    parts = version.split(".")
    if len(parts) != 3 or not all(p.isdigit() and int(p) <= 99 for p in parts):
        sys.exit(f"build.py: version {version!r} must look like X.Y.Z with each number 0-99")
    major, minor, _ = (int(p) for p in parts)
    channel = "release" if major >= 1 else "beta" if minor >= 1 else "alpha"
    return f"{version} ({channel})"


def build_landing(version):
    readme = (DOCS / "README.md").read_text(encoding="utf-8")
    intro_m = re.search(r"^Gexo is .*$", readme, re.M)
    # The landing example is the recursion example from the functions reference, with its real output.
    functions = (DOCS / "reference/functions.md").read_text(encoding="utf-8")
    m = re.search(r"^## Recursion\n.*?```java\n(.*?)```\s*```text\n(.*?)```", functions, re.S | re.M)
    if not m:
        sys.exit("build.py: docs/reference/functions.md has no '## Recursion' ```java sample followed by ```text output")
    sample = code_block_html("java", m.group(1), False) + code_block_html("text", m.group(2), True)
    commands = install_commands()
    if commands:
        install = os_tabs_html([(key, label, f'<p class="os-label">{label}</p>' + code_block_html(lang, code, False))
                                for key, label, lang, code in commands])
    else:
        print("Note: docs/getting-started.md has no '### macOS/Linux/Windows' install commands; landing shows a link only.")
        install = ""
    page = "index.html"
    doc = fill(read_src("index.html"), root="./", header=header_html(page), install=install,
               repo=REPO_URL, sample=sample, version=html.escape(version),
               intro=html.escape(intro_m.group(0)) if intro_m else "")
    write(page, doc)


# ---------------------------------------------------------------- playground

# (file in ../playground/presets/, label in the Presets menu). The first one is
# what the editor shows when the page opens.
PRESETS = [
    ("hello-world.gx", "Hello World"),
    ("variables-and-types.gx", "Variables and types"),
    ("if-else.gx", "If/else"),
    ("loops.gx", "Loops"),
    ("functions.gx", "Functions"),
    ("recursion.gx", "Recursion (fib)"),
    ("strings.gx", "Strings"),
    ("globals.gx", "Globals"),
    ("classes.gx", "Classes and objects"),
    ("zen.gx", "Zen of Gexo"),
    ("error.gx", "A compile error"),
]
PLAY_LIMIT = 1024 * 1024   # bytes of output before a program is stopped
PLAY_TIMEOUT = 10_000      # milliseconds before a program is stopped


def version_tag(data):
    """Short content hash for ?v= in URLs, so browsers fetch a file again only when it changed."""
    return hashlib.sha256(data).hexdigest()[:10]


def build_playground():
    """playground/: the page, its scripts, the compiler sources (for Pyodide)
    and the GVM as WebAssembly. The .wasm is copied from ../playground/target;
    if it was never built, the copy already in the site is kept."""
    out = SITE / "playground"
    out.mkdir(exist_ok=True)
    for name in ("playground.js", "compiler-worker.js", "run-worker.js"):
        shutil.copy2(SRC / "playground" / name, out / name)

    # The compiler: the same Python files as the repository, in one JSON file.
    names = ["gexo.py"] + sorted("compiler/" + p.name for p in (REPO / "compiler").glob("*.py"))
    # The standard library modules (`import math;`).
    names += sorted(p.relative_to(REPO).as_posix() for p in (REPO / "std").rglob("*.gx"))
    files = {n: (REPO / n).read_text(encoding="utf-8") for n in names}
    files["playground_compiler.py"] = (PLAYGROUND / "playground_compiler.py").read_text(encoding="utf-8")
    write("playground/compiler.json", json.dumps(files, ensure_ascii=False, separators=(",", ":")))

    wasm = out / "gvm.wasm"
    if PLAYGROUND_WASM.is_file():
        shutil.copy2(PLAYGROUND_WASM, wasm)
    elif wasm.is_file():
        print(f"Note: {PLAYGROUND_WASM} not found; keeping the gvm.wasm already in the site.\n"
              f"      To rebuild it: {PLAYGROUND / 'build.sh'}")
    else:
        sys.exit(f"build.py: the playground needs the GVM as WebAssembly, and {PLAYGROUND_WASM} is missing.\n"
                 f"Build it with: {PLAYGROUND / 'build.sh'}\n"
                 f"(or: cargo build --release --target wasm32-unknown-unknown --manifest-path {PLAYGROUND / 'Cargo.toml'})")

    presets = []
    for file, label in PRESETS:
        presets.append({"file": file, "label": label,
                        "code": (PLAYGROUND / "presets" / file).read_text(encoding="utf-8")})
    tag = {name: version_tag((out / name).read_bytes())
           for name in ("playground.js", "compiler-worker.js", "run-worker.js", "compiler.json", "gvm.wasm")}
    config = {
        "presets": presets,
        "wasm": "gvm.wasm?v=" + tag["gvm.wasm"],
        "bundle": "compiler.json?v=" + tag["compiler.json"],
        "compilerWorker": "compiler-worker.js?v=" + tag["compiler-worker.js"],
        "runWorker": "run-worker.js?v=" + tag["run-worker.js"],
        "limit": PLAY_LIMIT,
        "timeout": PLAY_TIMEOUT,
    }
    if presets[0]["code"] != 'println("Hello, World!");\n':
        sys.exit("build.py: the first playground preset must be the Hello World program the page opens with")
    options = "\n".join(f'        <option>{html.escape(label)}</option>' for _, label in PRESETS)
    page = "playground/index.html"
    header = header_html(page).replace(">Playground</a>", ' aria-current="page">Playground</a>')
    doc = fill(read_src("playground/index.html"), root=root_of(page), header=header, options=options,
               v_js=tag["playground.js"],
               config=json.dumps(config, ensure_ascii=False).replace("</", "<\\/"))
    write(page, doc)
    print(f"Playground: gvm.wasm {wasm.stat().st_size // 1024} KB, compiler.json {(out / 'compiler.json').stat().st_size // 1024} KB")


def write(rel, text):
    path = SITE / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def main():
    if not DOCS.is_dir():
        sys.exit(f"build.py: Markdown docs folder not found at {DOCS}\n"
                 "This site expects the gexo repository's docs/ folder at ../docs "
                 "(the website folder must sit inside the gexo checkout).")
    missing = [m for m, _ in PAGES if not (DOCS / m).is_file()]
    if missing:
        sys.exit(f"build.py: missing Markdown file(s) in {DOCS}: {', '.join(missing)}")

    version = read_version()

    # Remove previous output (only folders this script generates).
    if (SITE / "docs").exists():
        shutil.rmtree(SITE / "docs")
    if (SITE / "assets").exists():
        shutil.rmtree(SITE / "assets")
    shutil.copytree(SRC / "assets", SITE / "assets")
    if (SRC / "CNAME").exists():
        shutil.copy2(SRC / "CNAME", SITE / "CNAME")
    for name in ("style.css", "app.js"):
        shutil.copy2(SRC / name, SITE / "assets" / name)

    md_to_page = {m: out_path(m) for m, _ in PAGES}
    index = [build_page(m, i, md_to_page) for i, (m, _) in enumerate(PAGES)]
    build_landing(version)
    build_playground()

    data = json.dumps(index, ensure_ascii=False, separators=(",", ":"))
    write("search-index.json", data)
    # Same data as a script, so search also works when pages are opened from disk (file://).
    write("search-index.js", "window.GEXO_SEARCH_INDEX=" + data + ";\n")
    for m in SKIPPED:
        print(f"Note: docs/{m} not found, left out of the site.")
    print(f"Built {len(PAGES)} docs pages + index.html + playground/ (Gexo {version}) into {SITE}")


if __name__ == "__main__":
    main()
