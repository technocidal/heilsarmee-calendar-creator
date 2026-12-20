// Corps dropdown — standalone classic script (no module imports) so it runs
// even when the CDN-backed module graph (app.js → pdf-render.mjs → jsdelivr)
// fails to load on a flaky mobile connection.
(function () {
  const $ = (id) => document.getElementById(id);

  // localStorage wrapper that never throws (private mode, quota, …)
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  const corpsSelect = $("corps_select");
  const LOADING_TEXT = "Lade Liste…";

  function showError() {
    corpsSelect.innerHTML = "";
    const o = document.createElement("option");
    o.value = "__retry__";
    o.textContent = "Liste konnte nicht geladen werden — tippen zum Erneut versuchen";
    corpsSelect.appendChild(o);
    corpsSelect.value = "__retry__";
  }

  function load() {
    // watchdog: if the fetch neither resolves nor rejects (hung connection),
    // offer a manual retry instead of staying on "Lade Liste…" forever
    const watchdog = setTimeout(() => {
      if (corpsSelect.options.length <= 1 && corpsSelect.options[0]?.textContent === LOADING_TEXT) showError();
    }, 10000);

    fetch("/api/corps")
      .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(corps => {
        clearTimeout(watchdog);
        if (!Array.isArray(corps)) throw new Error("Unerwartete Antwort");
        corpsSelect.innerHTML = "";
        const custom = document.createElement("option");
        custom.value = "__custom__";
        custom.textContent = "— Eigene URL eingeben —";
        corpsSelect.appendChild(custom);
        for (const c of corps) {
          const o = document.createElement("option");
          o.value = c.url;
          const cleaned = c.name.replace(/^(Gemeinde|Die Heilsarmee in)\s*/i, "").trim();
          // avoid "Dresden — Dresden": if the name is just the city, show the city once
          o.textContent = cleaned.toLowerCase() === c.city.toLowerCase()
            ? c.city
            : `${c.city} — ${cleaned}`;
          corpsSelect.appendChild(o);
        }
        // preselect: ?corps=<slug> > last used (localStorage) > Leipzig.
        // localStorage survives the page reloads mobile browsers do on app switch.
        const wantedSlug = new URLSearchParams(location.search).get("corps");
        const saved = store.get("corps_url");
        let match = wantedSlug ? corps.find(c => c.slug === wantedSlug) : null;
        if (!match && saved && saved !== "__custom__") match = corps.find(c => c.url === saved);
        if (!match && saved !== "__custom__") match = corps.find(c => c.slug === "leipzig");
        corpsSelect.value = match ? match.url : "__custom__";
        if (!match) {
          const savedUrl = store.get("site_url");
          if (savedUrl) $("site_url").value = savedUrl;
        }
        $("custom_url_field").classList.toggle("hidden", corpsSelect.value !== "__custom__");
      })
      .catch(() => { clearTimeout(watchdog); showError(); });
  }

  corpsSelect.addEventListener("change", () => {
    if (corpsSelect.value === "__retry__") { load(); return; }
    const isCustom = corpsSelect.value === "__custom__" || !corpsSelect.value;
    $("custom_url_field").classList.toggle("hidden", !isCustom);
    if (!isCustom) {
      $("site_url").value = corpsSelect.value;
      store.set("corps_url", corpsSelect.value);
    } else {
      store.set("corps_url", "__custom__");
    }
  });

  $("site_url").addEventListener("input", () => store.set("site_url", $("site_url").value));

  load();
})();
