/*
 * Tujuan: Kunci localStorage dan skrip pra-render untuk mode (Sistem/Terang/Gelap), density, dan menu samping Fiori.
 * Caller: app/layout.tsx (skrip di <head>), components/fiori/interactive.tsx (SchemeSwitcher, NavToggle).
 * Dependensi: Tidak ada (sengaja terpisah dari Scope.tsx supaya root layout tidak ikut memuat font Fiori).
 * Main Functions: FIORI_SCHEME_KEY, FIORI_DENSITY_KEY, FIORI_NAV_KEY, applyStoredSchemeScript.
 * Side Effects: Skrip menulis html[data-scheme|data-density|data-nav] dari localStorage sebelum paint.
 */
export const FIORI_SCHEME_KEY = "fiori-scheme";
export const FIORI_DENSITY_KEY = "fiori-density";
export const FIORI_NAV_KEY = "fiori-nav";

// "Sistem" dan "Otomatis" = atribut tidak dipasang; CSS mengikuti prefers-color-scheme / pointer.
export const applyStoredSchemeScript = `(function(){try{var d=document.documentElement,s=localStorage.getItem('${FIORI_SCHEME_KEY}'),n=localStorage.getItem('${FIORI_DENSITY_KEY}'),m=localStorage.getItem('${FIORI_NAV_KEY}');if(s==='light'||s==='dark')d.setAttribute('data-scheme',s);if(n==='compact'||n==='cozy')d.setAttribute('data-density',n);if(m==='tutup')d.setAttribute('data-nav',m);}catch(e){}})();`;
