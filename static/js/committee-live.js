/* Live committee list from the public backend feed (display fields only).
 * - Credential-free HTTPS fetch; text is rendered with textContent (no HTML injection).
 * - Missing or non-HTTPS photos fall back to the association logo.
 * - Re-renders only when the feed changes; skips polling while the tab is hidden.
 * - A failed refresh keeps the last valid list; if nothing loaded yet, an error notice is shown.
 * - Members are grouped by position (GROUPS below), keeping feed order within a group.
 * - data-mode="preview" (home page) renders a TEXT-ONLY officer list (position + name) and
 *   counts; photo URLs are never used. data-mode="full" (committee page) renders portraits.
 * - The roster is not a live region; a one-line summary is announced through the separate
 *   #committee-live-status element so a change does not re-read every member.
 * - Logo fallbacks are decorative (alt=""), since the name is in the adjacent text.
 * - Overlapping refreshes are ordered: each request gets a sequence number and a response is
 *   applied only if no newer request has already been applied, so a slow older response can
 *   never overwrite newer (e.g. withdrawn) data.
 */
(() => {
  const root = document.getElementById("committee-live");
  if (!root) return;
  const fallback = root.dataset.fallback || "";
  const preview = root.dataset.mode === "preview";
  const status = document.getElementById("committee-live-status");
  let last = null;
  let issued = 0;
  let applied = 0;

  function safePhoto(value) {
    if (typeof value !== "string" || !value) return fallback;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password
        ? url.href
        : fallback;
    } catch (_) {
      return fallback;
    }
  }

  // Position groups, in page order. Keep in sync with
  // layouts/partials/committee/groups.html. Secretary/deputy and
  // treasurer/deputy are deliberately separate; unknown titles go to "other".
  const GROUPS = [
    {
      key: "president",
      label: "会长",
      en: "PRESIDENT",
      lead: true,
      zh: ["会长"],
      titles: ["PRESIDENT"],
    },
    {
      key: "vice",
      label: "署理会长 · 副会长",
      en: "DEPUTY & VICE-PRESIDENTS",
      zh: ["署理会长", "副会长"],
      titles: ["DEPUTY PRESIDENT", "VICE-PRESIDENT", "VICE PRESIDENT"],
    },
    {
      key: "secretary",
      label: "总务 · 副总务",
      en: "SECRETARY & DEPUTY SECRETARY",
      zh: ["总务", "副总务"],
      titles: ["SECRETARY", "DEPUTY SECRETARY"],
    },
    {
      key: "treasurer",
      label: "财政 · 副财政",
      en: "TREASURER & DEPUTY TREASURER",
      zh: ["财政", "副财政"],
      titles: ["TREASURER", "DEPUTY TREASURER"],
    },
    {
      key: "member",
      label: "理事",
      en: "COMMITTEE MEMBERS",
      zh: ["理事"],
      titles: ["COMMITTEE", "COMMITTEE MEMBER"],
    },
    {
      key: "auditor",
      label: "查账",
      en: "AUDITOR",
      zh: ["查账"],
      titles: ["AUDITOR"],
    },
    {
      key: "other",
      label: "其他职位",
      en: "OTHER POSITIONS",
      zh: [],
      titles: [],
    },
  ];
  const HAN = /\p{Script=Han}/u;

  // "罗家濠 LUM CHIA HOW" -> ["罗家濠", "LUM CHIA HOW"]; non-Chinese text stays whole.
  function split(text) {
    const parts = text.trim().split(/\s+/);
    return parts.length > 1 && HAN.test(parts[0])
      ? [parts[0], parts.slice(1).join(" ")]
      : [text.trim(), ""];
  }

  function groupOf(title) {
    const [main, sub] = split(title);
    const zh = HAN.test(main) ? main : "";
    const en = (zh ? sub : main).toUpperCase();
    const hit = GROUPS.find((g) => g.zh.includes(zh) || g.titles.includes(en));
    return hit ? hit.key : "other";
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function card(member) {
    const box = el("li", "card person");
    const image = el(
      "img",
      "ph" + (member.photo_url === fallback ? " ph-logo" : "")
    );
    image.src = member.photo_url;
    image.alt = member.photo_url === fallback ? "" : member.name;
    image.loading = "lazy";
    image.width = 400;
    image.height = 500;
    if (fallback)
      image.onerror = () => {
        image.onerror = null;
        image.alt = "";
        image.className = "ph ph-logo";
        image.src = fallback;
      };
    const [titleMain, titleSub] = split(member.title);
    const [nameMain, nameSub] = split(member.name);
    const role = el("p", "role");
    role.append(el("span", "pill", titleMain));
    if (titleSub) role.append(el("span", "role-en", titleSub));
    const info = el("div", "info");
    info.append(role, el("span", "cn", nameMain));
    if (nameSub) info.append(el("span", "en", nameSub));
    box.append(image, info);
    return box;
  }

  function groups(members) {
    return GROUPS.map((g) => {
      const list = members.filter((m) => groupOf(m.title) === g.key);
      if (!list.length) return null;
      const section = el("section");
      const heading = el("h2", "group-title", g.label);
      heading.append(el("small", "", g.en));
      const ul = el("ul", "people" + (g.lead ? " lead" : ""));
      ul.append(...list.map(card));
      section.append(heading, ul);
      return section;
    }).filter(Boolean);
  }

  // Home page: officers as text only, other groups counted.
  const OFFICERS = ["president", "vice", "secretary", "treasurer"];
  function officers(members) {
    const list = el("dl", "roster");
    for (const g of GROUPS) {
      if (!OFFICERS.includes(g.key)) continue;
      for (const m of members) {
        if (groupOf(m.title) !== g.key) continue;
        const [nameMain, nameSub] = split(m.name);
        const row = el("div");
        const dd = el("dd", "", nameMain);
        if (nameSub) dd.append(el("span", "", nameSub));
        row.append(el("dt", "", split(m.title)[0]), dd);
        list.append(row);
      }
    }
    const count = (key) =>
      members.filter((m) => groupOf(m.title) === key).length;
    const parts = [
      ["理事", count("member")],
      ["查账", count("auditor")],
      ["其他职位", count("other")],
    ]
      .filter(([, n]) => n)
      .map(([label, n]) => `${label} ${n} 位`);
    const total = el(
      "p",
      "roster-count",
      (parts.length ? `另有${parts.join("、")}，` : "") +
        `共 ${members.length} 位。`
    );
    return [list, total];
  }

  function announce(text) {
    if (status) status.textContent = text;
  }

  function notice(text) {
    const p = document.createElement("p");
    p.textContent = text;
    return p;
  }

  async function refresh() {
    if (document.hidden && last !== null) return;
    const seq = ++issued;
    try {
      const endpoint = new URL(root.dataset.endpoint);
      if (endpoint.protocol !== "https:") throw new Error("HTTPS required");
      const response = await fetch(endpoint, {
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error("Feed unavailable");
      const data = await response.json();
      if (!data || !Array.isArray(data.members) || data.members.length > 200)
        throw new Error("Invalid feed");
      const members = data.members.map((member) => {
        if (
          !member ||
          typeof member.name !== "string" ||
          typeof member.title !== "string"
        )
          throw new Error("Invalid member");
        return preview
          ? { name: member.name, title: member.title }
          : {
              name: member.name,
              title: member.title,
              photo_url: safePhoto(member.photo_url),
            };
      });
      if (seq < applied) return; // a newer response was already applied
      applied = seq;
      const key = JSON.stringify(members);
      if (key === last) return;
      const first = last === null;
      last = key;
      root.replaceChildren(
        ...(members.length
          ? preview
            ? officers(members)
            : groups(members)
          : [notice("暂无已发布的理事名单。")])
      );
      root.setAttribute("aria-busy", "false");
      announce(
        members.length
          ? `${first ? "已载入" : "已更新"}理事名单，共 ${members.length} 位。`
          : "暂无已发布的理事名单。"
      );
    } catch (_) {
      if (last === null) {
        root.replaceChildren(notice("名单暂时无法加载，请稍后重试。"));
        root.setAttribute("aria-busy", "false");
        announce("名单暂时无法加载，请稍后重试。");
      }
    }
  }

  refresh();
  setInterval(refresh, 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
})();
