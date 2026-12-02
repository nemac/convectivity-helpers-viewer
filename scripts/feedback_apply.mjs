// Puts a tester's accepted word change into the viewer's code, or takes it
// back out. Run by the local feedback server (feedback_api/local_server.py)
// when Accept, or Undo after an Accept, is pressed in the dev inbox; never
// by the site.
//
//   echo '{"original": "...", "suggested": "...", "file": "src/x.tsx"?}' \
//     | node scripts/feedback_apply.mjs [root]
//
// Prints {"ok": true, "file": "src/config.ts", "line": 120} or
// {"ok": false, "reason": "..."}. Undo is the same call with the two texts
// swapped and `file` set to the file the change went into.
//
// How the words are found: only the part that changed, with a few words of
// the text around it, searched for in src/ (.ts and .tsx), and only where
// it is text the page shows: a string in quotes, a template string or the
// words between JSX tags. Code comments and names are never changed. The
// most words around it that are found anywhere are used, and the change is
// made only when that is found in exactly one place; otherwise nothing is
// changed and the reason is printed.
//
// The new words are typed by testers, so they go into the code only as
// plain text: anything that could end a string or start code (quotes,
// backticks, braces, angle brackets, backslashes, dollar signs) is refused
// and left for a hand edit, an apostrophe in a single-quoted string is
// escaped, and the file must parse as well after the change as before.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(process.argv[2] || path.join(path.dirname(new URL(import.meta.url).pathname), ".."));
// the viewer's own TypeScript, whatever root is searched (test.py uses a
// throwaway one)
const ts = createRequire(import.meta.url)("typescript");

const MAX_CONTEXT = 8;
const UNSAFE = /["`{}<>\\$]/;

const out = (o) => { process.stdout.write(JSON.stringify(o)); process.exit(0); };
const fail = (reason) => out({ ok: false, reason });

let input;
try { input = JSON.parse(fs.readFileSync(0, "utf8")); } catch { fail("The request could not be read."); }
const words = (s) => String(s ?? "").trim().split(/\s+/).filter(Boolean);
const A = words(input.original), B = words(input.suggested);
if (!A.length || !B.length) fail("There are no words to change.");

// the changed part: everything between the words the two texts share at
// the start and at the end
let p = 0;
while (p < A.length && p < B.length && A[p] === B[p]) p++;
let s = 0;
while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
const oldMid = A.slice(p, A.length - s), newMid = B.slice(p, B.length - s);
if (!oldMid.length && !newMid.length) fail("The suggested words are the same as the old ones.");
const newText = newMid.join(" ");
if (UNSAFE.test(newText)) {
  fail("The new words have a character that could change the code (such as a quote mark or a brace), so they need a hand edit.");
}

// the files to look in
function files() {
  if (input.file) {
    const f = path.resolve(ROOT, input.file);
    if (!f.startsWith(path.join(ROOT, "src") + path.sep) || !/\.tsx?$/.test(f) || !fs.existsSync(f)) return [];
    return [f];
  }
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name)) found.push(f);
    }
  };
  walk(path.join(ROOT, "src"));
  return found;
}

const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const TEXT_KINDS = new Set([
  ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail, ts.SyntaxKind.JsxText,
]);

// The text node holding [start, end), or null when that stretch is not all
// inside one piece of shown text.
function textNode(sf, start, end) {
  let hit = null;
  const visit = (n) => {
    if (n.getStart(sf) <= start && end <= n.getEnd()) {
      if (TEXT_KINDS.has(n.kind)) hit = n;
      else ts.forEachChild(n, visit);
    }
  };
  visit(sf);
  if (!hit) return null;
  // inside the quotes or backticks, not on them
  const t = hit.getStart(sf), e = hit.getEnd();
  const open = hit.kind === ts.SyntaxKind.JsxText ? 0 : 1;
  const close = hit.kind === ts.SyntaxKind.JsxText ? 0
    : (hit.kind === ts.SyntaxKind.TemplateHead || hit.kind === ts.SyntaxKind.TemplateMiddle) ? 2 : 1;
  return start >= t + open && end <= e - close ? hit : null;
}

const cache = new Map();
function load(f) {
  if (!cache.has(f)) {
    const text = fs.readFileSync(f, "utf8");
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true,
      f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    cache.set(f, { text, sf });
  }
  return cache.get(f);
}

// Every place the words are found as shown text, with k words around the
// change. Each place is where the edit goes: [from, to) is replaced.
function places(k) {
  const pre = A.slice(Math.max(0, p - k), p), post = A.slice(A.length - s, Math.min(A.length, A.length - s + k));
  const seq = [...pre, ...oldMid, ...post];
  // at least three words (or all there are), so one short word is never
  // changed just because it happens to be somewhere once
  if (seq.length < Math.min(3, A.length)) return null;
  // a word starting or ending in a letter or digit is not part of a longer one
  const before = /^[\p{L}\p{N}]/u.test(seq[0]) ? "(?<![\\p{L}\\p{N}])" : "";
  const after = /[\p{L}\p{N}]$/u.test(seq[seq.length - 1]) ? "(?![\\p{L}\\p{N}])" : "";
  const re = new RegExp(before + seq.map((w) => `(${esc(w)})`).join("(\\s+)") + after, "gu");
  const found = [];
  for (const f of files()) {
    const { text, sf } = load(f);
    for (const m of text.matchAll(re)) {
      // where each word of the match starts
      const at = [];
      let pos = m.index;
      for (let g = 1; g < m.length; g++) {
        if (g % 2 === 1) at.push(pos);
        pos += m[g].length;
      }
      const wordEnd = (i) => at[i] + seq[i].length;
      let from, to, insert;
      if (oldMid.length) {
        from = at[pre.length];
        to = wordEnd(pre.length + oldMid.length - 1);
        insert = newText;
        if (!newMid.length) {
          // words taken out: the space before them goes too
          from = pre.length ? wordEnd(pre.length - 1) : from;
          if (!pre.length) to = post.length ? at[pre.length + oldMid.length] : to;
        }
      } else if (pre.length) {
        from = to = wordEnd(pre.length - 1);
        insert = " " + newText;
      } else {
        from = to = at[0];
        insert = newText + " ";
      }
      const node = textNode(sf, Math.min(from, at[0]), Math.max(to, wordEnd(seq.length - 1)));
      if (node) found.push({ f, from, to, insert, node, text, sf });
    }
  }
  return found;
}

let chosen = null;
const tried = new Set();
for (let k = MAX_CONTEXT; k >= 0; k--) {
  const key = `${Math.min(k, p)}:${Math.min(k, s)}`;
  if (tried.has(key)) continue;
  tried.add(key);
  const list = places(k);
  if (!list || !list.length) continue;
  if (list.length > 1) {
    const where = Array.from(new Set(list.map((x) => path.relative(ROOT, x.f)))).join(", ");
    fail(`These words are in ${list.length} places in the code (${where}), so it is not clear which to change.`);
  }
  chosen = list[0];
  break;
}
if (!chosen) {
  fail(input.file
    ? `The words are no longer in ${input.file} as they were.`
    : "These words were not found as they read on the page. They may be built from more than one piece of the code.");
}

const { f, from, to, node, text, sf } = chosen;
let insert = chosen.insert;
if (node.kind === ts.SyntaxKind.StringLiteral && text[node.getStart(sf)] === "'") insert = insert.replace(/'/g, "\\'");
const next = text.slice(0, from) + insert + text.slice(to);
const check = ts.createSourceFile(f, next, ts.ScriptTarget.Latest, false,
  f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
if (check.parseDiagnostics.length > sf.parseDiagnostics.length) {
  fail("The change would break the code there, so it needs a hand edit.");
}
fs.writeFileSync(f, next);
out({ ok: true, file: path.relative(ROOT, f), line: sf.getLineAndCharacterOfPosition(from).line + 1 });
