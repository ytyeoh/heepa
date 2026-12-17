/* Membership status check (/check/). Same endpoint and status rules as before.
 * Privacy / correctness:
 * - The IC input has no `name`, so a no-JS submit sends nothing; the IC is only
 *   sent by this script, in the request path, as before.
 * - A result is only ever shown for the IC currently in the box: any edit, a
 *   validation error or a new lookup clears the previous result, aborts the
 *   in-flight request, and stale responses (older sequence) are ignored.
 * - Results are rendered with textContent (never HTML).
 */
(() => {
  const API = "https://mao.heepa.org/api/check/";
  const form = document.getElementById("form");
  if (!form) return;
  const input = document.getElementById("ic");
  const field = document.getElementById("ic-field");
  const err = document.getElementById("ic-err");
  const out = document.getElementById("check-result");
  const button = document.getElementById("check-submit");
  let seq = 0;
  let controller = null;

  const normalise = (value) => value.replace(/[\s-]/g, "");

  function idle() {
    button.disabled = false;
    button.textContent = "查询";
    form.setAttribute("aria-busy", "false");
  }

  // Invalidate whatever is showing or pending.
  function reset() {
    seq += 1;
    if (controller) controller.abort();
    controller = null;
    out.replaceChildren();
    idle();
  }

  function invalid(on) {
    field.classList.toggle("error", on);
    err.hidden = !on;
    if (on) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", "ic-hint ic-err");
    } else {
      input.removeAttribute("aria-invalid");
      input.setAttribute("aria-describedby", "ic-hint");
    }
  }

  function show(kind, heading, lines) {
    const box = document.createElement("div");
    box.className = "result " + kind;
    const body = document.createElement("div");
    const h = document.createElement("h3");
    h.textContent = heading;
    body.append(h);
    for (const line of lines) {
      const p = document.createElement("p");
      p.textContent = line;
      body.append(p);
    }
    box.append(body);
    out.replaceChildren(box);
  }

  input.addEventListener("input", () => {
    reset();
    if (!field.classList.contains("error")) return;
    if (normalise(input.value)) invalid(false);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    reset();
    const ic = normalise(input.value);
    if (!ic) {
      invalid(true);
      input.focus();
      return;
    }
    invalid(false);
    const mine = seq;
    controller = new AbortController();
    const { signal } = controller;
    button.disabled = true;
    button.textContent = "查询中…";
    form.setAttribute("aria-busy", "true");
    // Only apply if this is still the latest lookup for the IC in the box.
    const current = () =>
      mine === seq && !signal.aborted && normalise(input.value) === ic;
    try {
      const response = await fetch(API + encodeURIComponent(ic), {
        signal,
        credentials: "omit",
        cache: "no-store",
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      if (!current()) return;
      const member = data && Array.isArray(data.member) && data.member[0];
      if (!member) {
        show("bad", "查无记录", [
          "请检查身份证号码，再重新输入；如仍有疑问，请联络本会。",
        ]);
      } else if (member.status == 1) {
        show("ok", "有效会员", [
          "姓名：" + member.name,
          "会员编号：" + member.id,
        ]);
      } else {
        show("warn", "审核中", [
          "部分资料可能不完整，请联络理事会确认会员状态。",
        ]);
      }
    } catch (_) {
      if (!current()) return;
      show("bad", "暂时无法查询", ["请稍后再试。"]);
    } finally {
      if (mine === seq) {
        controller = null;
        idle();
      }
    }
  });
})();
