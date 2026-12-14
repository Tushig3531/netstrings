// Plain script (no imports), so it runs even if the 3D view fails to load.
// If nothing has started after 20 seconds, say so instead of waiting forever.
setTimeout(() => {
  const veil = document.getElementById('veil');
  if (veil && !veil.classList.contains('gone')) {
    veil.querySelector('p').textContent = 'NetStrings could not start. Quit it and open it again. If this keeps happening, download the latest version.';
    veil.querySelector('p').style.animation = 'none';
  }
}, 20000);
