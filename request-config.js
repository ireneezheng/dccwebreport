// Production release hold. Enable only after the production migration,
// verified member/admin setup, approved official series, and Turnstile setup.
// The original workspace connection in config.js is unchanged.
window.DCC_REQUESTS_CONFIG = {
  mode: "disabled",
  zoomMode: "disabled",
  releasePending: true,
  approvedProjectUrl: "https://bajtxoaapbaqydpjrbcb.supabase.co",
  turnstileSiteKey: ""
};
