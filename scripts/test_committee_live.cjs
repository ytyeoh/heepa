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
async function start(responses, { hidden = false, mode = "full" } = {}) {
  const root = element();
  const status = element();
  root.dataset = {
    endpoint: "https://example.org/api/committee/29",
    fallback: FALLBACK,
    mode,
  };
  const doc = {
    hidden,
    getElementById: (id) => (id === "committee-live-status" ? status : root),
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
      let next = responses[Math.min(calls++, responses.length - 1)];
      if (typeof next === "function") next = await next();
      if (next instanceof Error) throw next;
      return { ok: true, json: async () => ({ members: next }) };
    },
  });
  const flush = () => new Promise((r) => setImmediate(r));
  await flush();
  return {
    root,
    status,
    doc,
    flush,
    tick: async () => {
      await tick();
      await flush();
    },
    calls: () => calls,
  };
}

// Cards live in <section><h2/><ul class="people"><li class="card person"/></ul></section>.
const sections = (root) => root.children.filter((n) => n.children.length);
const cards = (root) =>
  sections(root).flatMap((sec) =>
    sec.children
      .filter((c) => String(c.className).startsWith("people"))
      .flatMap((ul) => ul.children)
  );
const leaves = (n) =>
  n.children.length ? n.children.flatMap(leaves) : [n.textContent];
// Visible card text in order: role (zh, en), name (cn, en).
const text = (card) => leaves(card.children[1]).filter(Boolean);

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
  assert.deepEqual(text(cards(t.root)[0]), ["President", "<script>x</script>"]);
  assert.equal(cards(t.root)[0].children[0].src, "https://example.org/p?v=1");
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
    cards(t.root).map((c) => c.children[0].src),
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
  assert.deepEqual(text(cards(t.root)[0]), ["P", "New"]);
  await t.tick();
  assert.deepEqual(text(cards(t.root)[0]), ["P", "New"]);

  // Withdrawal (member removed / unapproved) disappears on next poll.
  t = await start([[{ name: "Gone", title: "P" }], []]);
  await t.tick();
  assert.match(t.root.children[0].textContent, /暂无/);

  // Hidden tab skips polling after first load.
  t = await start([[{ name: "A", title: "P" }]], { hidden: true });
  await t.tick();
  assert.equal(t.calls(), 1);

  // Overlapping refreshes: a slow older response must not overwrite a newer one.
  const deferred = () => {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    return { promise, resolve };
  };
  // Older request (member listed) resolves AFTER the newer one (member withdrawn).
  let slow = deferred();
  t = await start([
    [{ name: "Keep", title: "P" }],
    () => slow.promise, // request 2: slow, stale data
    [], // request 3: fast, member withdrawn
  ]);
  const staleTick = t.tick(); // starts request 2 and waits for it
  await t.flush();
  await t.tick(); // request 3 completes first
  assert.match(t.root.children[0].textContent, /暂无/);
  slow.resolve([{ name: "Keep", title: "P" }]);
  await staleTick;
  await t.flush();
  assert.match(
    t.root.children[0].textContent,
    /暂无/,
    "stale response must not overwrite newer withdrawn data"
  );

  // Older response arriving first is still applied, then superseded by the newer one.
  slow = deferred();
  const fast = deferred();
  t = await start([
    [{ name: "Old", title: "P" }],
    () => slow.promise,
    () => fast.promise,
  ]);
  const p2 = t.tick();
  await t.flush();
  const p3 = t.tick();
  await t.flush();
  slow.resolve([{ name: "Mid", title: "P" }]);
  await p2;
  fast.resolve([{ name: "New", title: "P" }]);
  await p3;
  await t.flush();
  assert.deepEqual(text(cards(t.root)[0]), ["P", "New"]);

  // A stale failure after a newer success keeps the newer list.
  slow = deferred();
  t = await start([
    [{ name: "A", title: "P" }],
    () => slow.promise,
    [{ name: "B", title: "P" }],
  ]);
  const p4 = t.tick();
  await t.flush();
  await t.tick();
  slow.resolve(new Error("late failure"));
  await p4;
  await t.flush();
  assert.deepEqual(text(cards(t.root)[0]), ["P", "B"]);

  // Accessibility: photos keep the member name as alt; logo fallbacks are decorative;
  // a runtime image error also clears alt. The roster is summarised in the status line.
  t = await start([
    [
      {
        name: "测试甲 TEST A",
        title: "理事",
        photo_url: "https://e.org/a.jpg",
      },
      { name: "测试乙 TEST B", title: "理事", photo_url: null },
    ],
    [{ name: "测试甲 TEST A", title: "理事", photo_url: null }],
  ]);
  let [withPhoto, withLogo] = cards(t.root).map((c) => c.children[0]);
  assert.equal(withPhoto.alt, "测试甲 TEST A");
  assert.equal(withLogo.alt, "");
  withPhoto.onerror();
  assert.equal(withPhoto.alt, "");
  assert.equal(withPhoto.src, FALLBACK);
  assert.equal(t.status.textContent, "已载入理事名单，共 2 位。");
  await t.tick();
  assert.equal(t.status.textContent, "已更新理事名单，共 1 位。");
  t = await start([new Error("net")]);
  assert.match(t.status.textContent, /无法加载/);

  // Home preview mode: text only (no <img>, photo URLs ignored), officers in
  // group order, other groups counted.
  t = await start(
    [
      [
        {
          name: "测试甲 TEST A",
          title: "理事 COMMITTEE",
          photo_url: "https://e.org/a.jpg",
        },
        {
          name: "测试乙 TEST B",
          title: "财政 TREASURER",
          photo_url: "https://e.org/b.jpg",
        },
        { name: "测试丙 TEST C", title: "总务 SECRETARY" },
        { name: "测试丁 TEST D", title: "副财政 DEPUTY TREASURER" },
        { name: "测试戊 TEST E", title: "副总务 DEPUTY SECRETARY" },
        { name: "测试己 TEST F", title: "会长 PRESIDENT" },
        { name: "TEST H", title: "AUDITOR" },
        { name: "测试庚 TEST G", title: "顾问 ADVISOR" },
      ],
      // Only a photo changed: preview must not re-render.
      [
        {
          name: "测试甲 TEST A",
          title: "理事 COMMITTEE",
          photo_url: "https://e.org/a2.jpg",
        },
        {
          name: "测试乙 TEST B",
          title: "财政 TREASURER",
          photo_url: "https://e.org/b.jpg",
        },
        { name: "测试丙 TEST C", title: "总务 SECRETARY" },
        { name: "测试丁 TEST D", title: "副财政 DEPUTY TREASURER" },
        { name: "测试戊 TEST E", title: "副总务 DEPUTY SECRETARY" },
        { name: "测试己 TEST F", title: "会长 PRESIDENT" },
        { name: "TEST H", title: "AUDITOR" },
        { name: "测试庚 TEST G", title: "顾问 ADVISOR" },
      ],
    ],
    { mode: "preview" }
  );
  const all = (n) => [n, ...n.children.flatMap(all)];
  assert.equal(
    all(t.root).filter((n) => "src" in n).length,
    0,
    "no images in preview"
  );
  assert.ok(
    !JSON.stringify(all(t.root).map((n) => n.textContent)).includes("https://")
  );
  const [dl, count] = t.root.children;
  assert.equal(dl.className, "roster");
  assert.deepEqual(
    dl.children.map((row) => [
      row.children[0].textContent,
      row.children[1].textContent,
    ]),
    [
      ["会长", "测试己"],
      ["总务", "测试丙"],
      ["副总务", "测试戊"],
      ["财政", "测试乙"],
      ["副财政", "测试丁"],
    ]
  );
  assert.equal(
    count.textContent,
    "另有理事 1 位、查账 1 位、其他职位 1 位，共 8 位。"
  );
  const firstDl = t.root.children[0];
  await t.tick();
  assert.equal(
    t.root.children[0],
    firstDl,
    "photo-only change must not re-render preview"
  );

  // Grouping: fixed position order, secretary pair and treasurer pair in separate
  // sections, feed order kept inside a group, unknown titles kept under "other".
  t = await start([
    [
      { name: "测试甲 TEST A", title: "理事 COMMITTEE" },
      { name: "测试乙 TEST B", title: "财政 TREASURER" },
      { name: "测试丙 TEST C", title: "总务 SECRETARY" },
      { name: "测试丁 TEST D", title: "副财政 DEPUTY TREASURER" },
      { name: "测试戊 TEST E", title: "副总务 DEPUTY SECRETARY" },
      { name: "测试己 TEST F", title: "会长 PRESIDENT" },
      { name: "测试庚 TEST G", title: "顾问 ADVISOR" },
      { name: "TEST H", title: "AUDITOR" },
      { name: "测试辛", title: "副会长" },
    ],
  ]);
  const secs = sections(t.root);
  assert.deepEqual(
    secs.map((sec) => sec.children[0].textContent),
    [
      "会长",
      "署理会长 · 副会长",
      "总务 · 副总务",
      "财政 · 副财政",
      "理事",
      "查账",
      "其他职位",
    ]
  );
  const names = (sec) =>
    sec.children[1].children.map((c) =>
      text(c).filter((x) => x.startsWith("测试") || x.startsWith("TEST H"))
    );
  assert.deepEqual(names(secs[2]), [["测试丙"], ["测试戊"]]);
  assert.deepEqual(names(secs[3]), [["测试乙"], ["测试丁"]]);
  assert.deepEqual(names(secs[6]), [["测试庚"]]);
  assert.equal(secs[0].children[1].className, "people lead");
  assert.equal(cards(t.root).length, 9, "every member rendered exactly once");
  assert.deepEqual(text(cards(t.root)[0]), [
    "会长",
    "PRESIDENT",
    "测试己",
    "TEST F",
  ]);
  assert.match(
    cards(t.root)[0].children[0].className,
    /ph-logo/,
    "missing photo uses logo style"
  );

  console.log(
    "Live feed tests passed: preview text-only, status line, decorative fallback alt, grouping, escaping, photo fallback, empty, failure, propagation, no-op refresh, transient error, withdrawal, hidden tab, out-of-order responses"
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
