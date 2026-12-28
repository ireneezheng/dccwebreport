/* DCC Supabase SDK loader: UMD from two trusted CDNs, then ESM fallback.
   This script never handles or stores passwords, tokens or secret keys. */
(function () {
  "use strict";
  const sources = [
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.1/dist/umd/supabase.js",
    "https://unpkg.com/@supabase/supabase-js@2.117.1/dist/umd/supabase.js"
  ];
  function isLoaded() {
    return Boolean(window.supabase && typeof window.supabase.createClient === "function");
  }
  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      let settled = false;
      const script = document.createElement("script");
      const timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        script.remove();
        reject(new Error("Supabase CDN timed out"));
      }, 9000);
      function finish(ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ok && isLoaded()) resolve();
        else reject(new Error("Supabase SDK failed to initialize"));
      }
      script.src = url;
      script.async = true;
      script.onload = function () { finish(true); };
      script.onerror = function () { finish(false); };
      document.head.appendChild(script);
    });
  }
  window.DCC_SUPABASE_READY = (async function () {
    if (isLoaded()) return;
    for (const source of sources) {
      try {
        await loadScript(source);
        if (isLoaded()) return;
      } catch (error) {
        // Try the next official package CDN.
      }
    }
    try {
      const sdk = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.1/+esm");
      if (sdk && typeof sdk.createClient === "function") {
        window.supabase = sdk;
        return;
      }
    } catch (error) {
      // Show an actionable error below rather than a blank screen.
    }
    throw new Error(
      "Supabase library could not load from multiple CDNs. " +
      "Open this website in Chrome/Edge outside embedded previews, " +
      "check ad blockers or network restrictions, then reload."
    );
  })();
})();
