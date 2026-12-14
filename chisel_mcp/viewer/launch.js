// SPDX-License-Identifier: AGPL-3.0-or-later
// Redeem the short-lived Viewer launch code before loading the studio or its dependencies.
const launch = new URLSearchParams(location.hash.slice(1)).get('launch');
const url = new URL(location.href);
if (launch || url.searchParams.has('token')) {
  url.hash = '';
  url.searchParams.delete('token');
  history.replaceState(null, '', url);
}
let ready = false;
try {
  if (launch) {
    await fetch('/api/viewer/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ launch }),
    });
  }
  ready = (await fetch('/api/viewer/session')).ok;
} catch { /* The studio stays locked until a local Viewer session can be started. */ }

if (ready) {
  await import('./app.js');
} else {
  const banner = document.getElementById('bannerErr');
  banner.textContent = window.chiselLang === 'en'
    ? 'Open the Viewer from the Chisel panel in Blender to start a private session.'
    : 'Öffne den Viewer im Chisel-Panel in Blender, um eine private Sitzung zu starten.';
  banner.hidden = false;
}
