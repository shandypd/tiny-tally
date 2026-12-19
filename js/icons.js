// Line icons drawn for Tiny Tally, on a 24x24 grid.

const PATHS = {
  bottle: '<path d="M10 3h4v3h-4zM9 6h6l1 3v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V9zM8 12h4M8 16h4"/>',
  pump: '<path d="M5 4h9l-3 6H8zM9.5 10v3M7 13h5l1 2v5a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-5zM14 6h3a3 3 0 0 1 3 3v3"/>',
  nursing: '<path d="M12 20s-7-4.500-7-10a4 4 0 0 1 7-2.500 4 4 0 0 1 7 2.500c0 5.500-7 10-7 10z"/>',
  wet: '<path d="M12 3s6 6.500 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z"/>',
  dirty: '<path d="M5 19c-2 0-2-4 1-4-1-3 2-4 3-4-1-3 3-3 3-6 3 1 4 4 3 6 2 0 3 2 2 4 3 0 3 4 0 4z"/>',
  both: '<path d="M9 4s5 5.500 5 9a5 5 0 0 1-10 0c0-3.500 5-9 5-9zM17 11s3 3.300 3 5.500a3 3 0 0 1-4 2.800"/>',
  weight: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 10a5 5 0 0 1 8 0M12 11l2-2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  feeds: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>',
};

export const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;
