/* Live committee list from the public backend feed (display fields only).
 * - Credential-free HTTPS fetch; text is rendered with textContent (no HTML injection).
 * - Missing or non-HTTPS photos fall back to the association logo.
 * - Re-renders only when the feed changes; skips polling while the tab is hidden.
 * - A failed refresh keeps the last valid list; if nothing loaded yet, an error notice is shown.
 * - Overlapping refreshes are ordered: each request gets a sequence number and a response is
 *   applied only if no newer request has already been applied, so a slow older response can
 *   never overwrite newer (e.g. withdrawn) data.
 */
(() => {
  const root = document.getElementById("committee-live");
  if (!root) return;
  const fallback = root.dataset.fallback || "";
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

  function card(member) {
    const box = document.createElement("div");
    box.className =
      "w-72 bg-white shadow-md rounded-xl duration-500 hover:scale-105 hover:shadow-xl";
    const image = document.createElement("img");
    image.src = member.photo_url;
    image.alt = member.name;
    image.loading = "lazy";
    image.className = "h-80 w-72 object-cover rounded-t-xl";
    if (fallback)
      image.onerror = () => {
        image.onerror = null;
        image.src = fallback;
      };
    const body = document.createElement("div");
    body.className = "px-4 py-3 w-72";
    const name = document.createElement("p");
    name.className = "text-lg font-bold text-black truncate block capitalize";
    name.textContent = member.name;
    const title = document.createElement("p");
    title.className = "text-lg font-semibold text-black cursor-auto my-3";
    title.textContent = member.title;
    body.append(name, title);
    box.append(image, body);
    return box;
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
        return {
          name: member.name,
          title: member.title,
          photo_url: safePhoto(member.photo_url),
        };
      });
      if (seq < applied) return; // a newer response was already applied
      applied = seq;
      const key = JSON.stringify(members);
      if (key === last) return;
      last = key;
      root.replaceChildren(
        ...(members.length
          ? members.map(card)
          : [notice("暂无已发布的理事名单。")])
      );
      root.setAttribute("aria-busy", "false");
    } catch (_) {
      if (last === null) {
        root.replaceChildren(notice("名单暂时无法加载，请稍后重试。"));
        root.setAttribute("aria-busy", "false");
      }
    }
  }

  refresh();
  setInterval(refresh, 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
})();
