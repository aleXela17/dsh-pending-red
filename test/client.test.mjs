// Smoke-test the browser half without a browser: stub the module loader, the
// sidebar rows and the uiSession store, then check that a waiting session row
// gets the mark, that the CSS lands in <head>, and that both are undone when
// the session stops waiting or the plugin is disposed.
//
//   node test/client.test.mjs [path/to/client.js]
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const file = process.argv[2] || fileURLToPath(new URL("../lib/client.js", import.meta.url));
const code = fs.readFileSync(file, "utf8");

function el(attrs = {}) {
  const a = new Map(Object.entries(attrs));
  return {
    id: "",
    textContent: "",
    children: [],
    getAttribute: (n) => (a.has(n) ? a.get(n) : null),
    setAttribute: (n, v) => a.set(n, v),
    removeAttribute: (n) => a.delete(n),
    hasAttribute: (n) => a.has(n),
    appendChild(c) {
      this.children.push(c);
      c.parent = this;
      return c;
    },
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this);
    },
    attrs: a,
  };
}

// A sidebar with one waiting session (s1), one running (s2) and one finished
// but unread (s3): only the waiting row may be marked.
const rows = [
  el({ "data-row-key": "session:s1" }),
  el({ "data-row-key": "session:s2" }),
  el({ "data-row-key": "session:s3" }),
];
const head = el();

const document = {
  head,
  documentElement: el(),
  body: el(),
  createElement: () => el(),
  getElementById: (id) => head.children.find((c) => c.id === id) || null,
  querySelectorAll(sel) {
    if (sel.startsWith('[data-row-key^="session:"')) return rows;
    if (sel === "[data-dsh-pending]") return rows.filter((r) => r.hasAttribute("data-dsh-pending"));
    return [];
  },
};

const store = {
  getSnapshot: () =>
    new Map([
      ["s1", { running: false, pendingInteraction: { kind: "approval" }, completionUnread: false }],
      ["s2", { running: true, pendingInteraction: null, completionUnread: false }],
      ["s3", { running: false, pendingInteraction: null, completionUnread: true }],
    ]),
  subscribe: () => () => {},
};

let disposer = null;
const ctx = {
  get: (name) => (name === "uiSession" ? { sessionStatus: store } : null),
  effect: (fn) => {
    disposer = fn();
  },
};

// The plugin re-reads the store on a timer; collect those callbacks so the test
// drives them instead of waiting.
const timers = [];
const sandbox = {
  window: {
    __ModuleLoader__: {
      load: (m) => {
        bundle = m;
      },
    },
  },
  document,
  Map,
  Set,
  Symbol,
  Object,
  setTimeout: (fn) => {
    timers.push(fn);
    return 1;
  },
  setInterval: (fn) => {
    timers.push(fn);
    return 2;
  },
  clearInterval: () => {},
  requestAnimationFrame: (fn) => {
    fn();
    return 3;
  },
  console,
};
sandbox.globalThis = sandbox;

let bundle = null;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);

const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });

check("loader picked up the module", bundle && bundle.id === "dsh-pending-red", bundle && bundle.id);
const mod = bundle.factory(() => {
  throw new Error("the plugin must not require anything");
});
check("exports.apply is a function", typeof mod.apply === "function", typeof mod.apply);

mod.apply(ctx);

const styleNode = head.children.find((c) => c.id === "dsh-pending-red-style");
check("stylesheet injected", !!styleNode, styleNode ? "one <style>" : "no <style>");
check("stylesheet targets the row title", /\[class\$="_title"\]\{color:#ff5f56/.test(styleNode?.textContent || ""), "");

for (const fn of timers) fn();

check("waiting row is marked", rows[0].getAttribute("data-dsh-pending") === "1", "");
check("running row is untouched", !rows[1].hasAttribute("data-dsh-pending"), "");
check("unread row is untouched", !rows[2].hasAttribute("data-dsh-pending"), "");

// The user answered: the same row must lose the mark on the next paint.
store.getSnapshot = () =>
  new Map([
    ["s1", { running: false, pendingInteraction: null, completionUnread: true }],
    ["s2", { running: true, pendingInteraction: null, completionUnread: false }],
  ]);
for (const fn of timers) fn();
check("mark cleared once the session is answered", !rows[0].hasAttribute("data-dsh-pending"), "");

check("disposer is a function", typeof disposer === "function", typeof disposer);
if (typeof disposer === "function") disposer();
check("stylesheet removed on dispose", !head.children.some((c) => c.id === "dsh-pending-red-style"), "");
check("marks removed on dispose", !rows.some((r) => r.hasAttribute("data-dsh-pending")), "");

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.detail ? " — " + r.detail : ""}`);
console.log(failed.length === 0 ? "RESULT: all checks passed" : `RESULT: ${failed.length} failed`);
process.exit(failed.length === 0 ? 0 : 1);
