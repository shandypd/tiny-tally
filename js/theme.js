// Light or dark. Follows the phone until one is picked, and remembers the pick on this device.
// A plain script loaded in <head>, so that the page never flashes in the wrong colours.
(() => {
  const BARS = { light: '#f4f3f8', dark: '#111218' }; // the browser's own bar: --bg in styles.css
  const phone = matchMedia('(prefers-color-scheme: dark)');
  const get = () => {
    const saved = localStorage.getItem('theme');
    return saved === 'light' || saved === 'dark' ? saved : 'auto';
  };
  function apply() {
    const choice = get();
    if (choice === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
    for (const meta of document.querySelectorAll('meta[name=theme-color]')) {
      meta.content = BARS[choice === 'auto' ? (meta.media.includes('dark') ? 'dark' : 'light') : choice];
    }
  }
  apply();
  window.theme = {
    get,
    isDark: () => (get() === 'auto' ? phone.matches : get() === 'dark'),
    set(choice) {
      if (choice === 'auto') localStorage.removeItem('theme');
      else localStorage.setItem('theme', choice);
      apply();
    },
  };
  phone.addEventListener('change', () => dispatchEvent(new Event('themechange')));
})();
