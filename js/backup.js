import { toLocalInput } from './logic.js';

const FORMAT = 'tiny-tally-backup';

export function toBackup(events, now = Date.now()) {
  return JSON.stringify(
    { format: FORMAT, version: 1, exportedAt: new Date(now).toISOString(), events }, null, 1);
}

/** Returns the raw entries; mergeImport() checks each one. */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not a Tiny Tally backup.'); }
  if (data?.format !== FORMAT || !Array.isArray(data.events)) {
    throw new Error('This file is not a Tiny Tally backup.');
  }
  if (data.version !== 1) throw new Error('This backup was made by a newer version of Tiny Tally.');
  return data.events;
}

/** Opens the share sheet on phones, otherwise downloads. Returns false if cancelled. */
export async function exportBackup(events) {
  const text = toBackup(events);
  const stamp = toLocalInput(Date.now()).replace('T', '-').replace(':', '');
  const name = `tiny-tally-${stamp}`;
  const touch = matchMedia('(pointer: coarse)').matches;
  // Android's share sheet accepts .txt but not .json, so try both.
  const files = [
    new File([text], `${name}.json`, { type: 'application/json' }),
    new File([text], `${name}.txt`, { type: 'text/plain' }),
  ];
  const file = touch && navigator.canShare && files.find((f) => navigator.canShare({ files: [f] }));
  if (file) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err.name === 'AbortError') return false;
      // Anything else: fall through to a download.
    }
  }
  const url = URL.createObjectURL(files[0]);
  const a = document.createElement('a');
  a.href = url;
  a.download = files[0].name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
