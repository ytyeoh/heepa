// Run: node scripts/test_member_check.cjs — exercises static/js/member-check.js with a fake DOM.
// Checks that a result is only ever shown for the IC currently in the box.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(
  require("node:path").join(__dirname, "../static/js/member-check.js"),
  "utf8"
);

function element(id) {
  const classes = new Set();
  return {
    id,
    children: [],
    textContent: "",
    attributes: {},
    hidden: false,
    disabled: false,
    value: "",
    listeners: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
    },
    append(...c) {
      this.children.push(...c);
    },
    replaceChildren(...c) {
      this.children = c;
    },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
    },
    removeAttribute(k) {
      delete this.attributes[k];
    },
    addEventListener(name, fn) {
      this.listeners[name] = fn;
    },
    focus() {
      focused = this;
    },
  };
}
let focused = null;

function setup() {
  const els = {};
  for (const id of [
    "form",
    "ic",
    "ic-field",
    "ic-err",
    "check-result",
    "check-submit",
  ])
    els[id] = element(id);
  els["ic-err"].hidden = true;
  const requests = [];
  vm.runInNewContext(source, {
    document: {
      getElementById: (id) => els[id],
      createElement: () => element(),
    },
    AbortController,
    encodeURIComponent,
    Array,
    Error,
    // Each request returns a controllable promise that rejects on abort.
    fetch: (url, options) => {
      let settle;
      const promise = new Promise((resolve, reject) => {
        settle = { resolve, reject };
        options.signal.addEventListener("abort", () =>
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
        );
      });
      const req = {
        url,
        options,
        ok: (member) =>
          settle.resolve({ ok: true, json: async () => ({ member }) }),
        fail: () => settle.reject(new Error("network")),
      };
      requests.push(req);
      return promise;
    },
  });
  const flush = () => new Promise((r) => setImmediate(r));
  const type = (v) => {
    els.ic.value = v;
    els.ic.listeners.input();
  };
  const submit = async () => {
    els.form.listeners.submit({ preventDefault() {} });
    await flush();
  };
  const result = () =>
    els["check-result"].children.map((box) => ({
      kind: box.className,
      text: box.children[0].children.map((n) => n.textContent),
    }));
  return { els, requests, flush, type, submit, result };
}

(async () => {
  const MEMBER = [{ status: 1, name: "<b>测试会员</b>", id: 42 }];

  // Success: request path is stripped + encoded, credential-free; text not HTML.
  let t = setup();
  t.type(" 900101-07-5555 ");
  await t.submit();
  assert.equal(
    t.requests[0].url,
    "https://mao.heepa.org/api/check/900101075555"
  );
  assert.equal(t.requests[0].options.credentials, "omit");
  assert.equal(t.els["check-submit"].disabled, true, "busy while pending");
  t.requests[0].ok(MEMBER);
  await t.flush();
  assert.deepEqual(t.result(), [
    {
      kind: "result ok",
      text: ["有效会员", "姓名：<b>测试会员</b>", "会员编号：42"],
    },
  ]);
  assert.equal(t.els["check-submit"].disabled, false);

  // Editing the IC clears the previous result immediately.
  t.type("900101075556");
  assert.deepEqual(t.result(), []);

  // Validation failure clears an earlier result and sends nothing.
  t = setup();
  t.type("900101075555");
  await t.submit();
  t.requests[0].ok(MEMBER);
  await t.flush();
  t.els.ic.value = " - "; // set without input event, then submit
  await t.submit();
  assert.deepEqual(t.result(), []);
  assert.equal(t.requests.length, 1);
  assert.equal(t.els["ic-err"].hidden, false);
  assert.equal(t.els.ic.attributes["aria-invalid"], "true");
  assert.equal(focused, t.els.ic);
  t.type("1");
  assert.equal(
    t.els["ic-err"].hidden,
    true,
    "error clears once input is valid"
  );

  // Race: lookup A (slow) then lookup B; A is aborted and its late answer ignored.
  t = setup();
  t.type("111111111111");
  await t.submit();
  t.type("222222222222");
  await t.submit();
  assert.equal(t.requests[0].options.signal.aborted, true);
  t.requests[1].ok([{ status: 0, name: "x", id: 2 }]);
  t.requests[0].ok(MEMBER); // already aborted; must not show
  await t.flush();
  assert.deepEqual(
    t.result().map((r) => r.kind),
    ["result warn"]
  );

  // In-flight lookup then the user edits: nothing is shown for the old IC.
  t = setup();
  t.type("111111111111");
  await t.submit();
  t.type("111111111112");
  assert.equal(
    t.els["check-submit"].disabled,
    false,
    "edit cancels busy state"
  );
  t.requests[0].ok(MEMBER);
  await t.flush();
  assert.deepEqual(t.result(), []);

  // Failure replaces an earlier success instead of leaving it visible.
  t = setup();
  t.type("111111111111");
  await t.submit();
  t.requests[0].ok(MEMBER);
  await t.flush();
  await t.submit();
  assert.deepEqual(
    t.result(),
    [],
    "old result cleared as soon as a new lookup starts"
  );
  t.requests[1].fail();
  await t.flush();
  assert.deepEqual(t.result(), [
    { kind: "result bad", text: ["暂时无法查询", "请稍后再试。"] },
  ]);

  // Not found.
  t = setup();
  t.type("333333333333");
  await t.submit();
  t.requests[0].ok([]);
  await t.flush();
  assert.equal(t.result()[0].text[0], "查无记录");

  console.log(
    "Member check tests passed: encoded credential-free request, text-only result, clear on edit, clear on validation error, abort + ignore stale response, in-flight edit, failure replaces success, not found"
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
