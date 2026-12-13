// Run: node scripts/test_committee_live.cjs — exercises static/js/committee-live.js with a fake DOM.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(
  require("node:path").join(__dirname, "../static/js/committee-live.js"),
  "utf8"
);
const FALLBACK = "/images/Heepa-Logo.png";

function element() {
  return {
    children: [],
    textContent: "",
    attributes: {},
    append(...c) {
      this.children.push(...c);
    },
    replaceChildren(...c) {
      this.children = c;
    },
    setAttribute(k, v) {
      this.attributes[k] = v;
    },
  };
}

// responses: array of feeds (array of members) or Error, consumed one per refresh.
async function start(responses, { hidden = false } = {}) {
  const root = element();
  root.dataset = {
    endpoint: "https://example.org/api/committee/29",
    fallback: FALLBACK,
  };
  const doc = {
    hidden,
    getElementById: () => root,
    createElement: element,
    listeners: {},
    addEventListener(name, fn) {
      this.listeners[name] = fn;
    },
  };
  let tick = null;
  let calls = 0;
  vm.runInNewContext(source, {
    document: doc,
    URL,
    AbortSignal,
    JSON,
    setInterval(fn) {
      tick = fn;
    },
    fetch: async (url, options) => {
      assert.equal(options.credentials, "omit");
      const next = responses[Math.min(calls++, responses.length - 1)];
      if (next instanceof Error) throw next;
      return { ok: true, json: async () => ({ members: next }) };
    },
  });
  const flush = () => new Promise((r) => setImmediate(r));
  await flush();
  return {
    root,
    doc,
    flush,
    tick: async () => {
      await tick();
      await flush();
    },
    calls: () => calls,
  };
}

const text = (node) => node.children[1].children.map((p) => p.textContent);

(async () => {
  // Escaping + photo passthrough + card structure.
  let t = await start([
    [
      {
        name: "<script>x</script>",
        title: "President",
        photo_url: "https://example.org/p?v=1",
      },
    ],
  ]);
  assert.deepEqual(text(t.root.children[0]), [
    "<script>x</script>",
    "President",
  ]);
  assert.equal(t.root.children[0].children[0].src, "https://example.org/p?v=1");
  assert.equal(t.root.attributes["aria-busy"], "false");

  // Missing / unsafe photos fall back to logo instead of failing the whole list.
  t = await start([
    [
      { name: "a", title: "t", photo_url: null },
      { name: "b", title: "t", photo_url: "javascript:alert(1)" },
      { name: "c", title: "t", photo_url: "http://example.org/x" },
    ],
  ]);
  assert.deepEqual(
    t.root.children.map((c) => c.children[0].src),
    [FALLBACK, FALLBACK, FALLBACK]
  );

  // Empty feed shows a notice.
  t = await start([[]]);
  assert.match(t.root.children[0].textContent, /暂无/);

  // Initial failure shows an error; invalid member shape is an error.
  t = await start([new Error("net")]);
  assert.match(t.root.children[0].textContent, /无法加载/);
  t = await start([[{ name: 1, title: "t" }]]);
  assert.match(t.root.children[0].textContent, /无法加载/);

  // Admin change propagates on next poll; unchanged feed does not re-render; transient failure keeps last list.
  t = await start([
    [{ name: "Old", title: "P", photo_url: null }],
    [{ name: "Old", title: "P", photo_url: null }],
    [{ name: "New", title: "P", photo_url: "https://e.org/n?v=2" }],
    new Error("blip"),
  ]);
  const first = t.root.children[0];
  await t.tick();
  assert.equal(t.root.children[0], first, "unchanged feed must not re-render");
  await t.tick();
  assert.deepEqual(text(t.root.children[0]), ["New", "P"]);
  await t.tick();
  assert.deepEqual(text(t.root.children[0]), ["New", "P"]);

  // Withdrawal (member removed / unapproved) disappears on next poll.
  t = await start([[{ name: "Gone", title: "P" }], []]);
  await t.tick();
  assert.match(t.root.children[0].textContent, /暂无/);

  // Hidden tab skips polling after first load.
  t = await start([[{ name: "A", title: "P" }]], { hidden: true });
  await t.tick();
  assert.equal(t.calls(), 1);

  console.log(
    "Live feed tests passed: escaping, photo fallback, empty, failure, propagation, no-op refresh, transient error, withdrawal, hidden tab"
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
