import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const songsDir = path.join(rootDir, 'public', 'songs');
const outPath = path.join(rootDir, 'public', 'songs.json');

fs.mkdirSync(songsDir, { recursive: true });

function filenameToTitle(filename) {
  const base = filename
    .replace(/\.(mid|midi)$/i, '')
    .replace(/^\d+[-_\s]*/, '')
    .replace(/[-_]+/g, ' ')
    .trim();

  if (!base) return filename;
  return base
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const files = fs
  .readdirSync(songsDir, { withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.(mid|midi)$/i.test(entry.name))
  .map((entry) => entry.name)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

const songs = files
  .map((filename) => ({
    id: `builtin:${filename}`,
    title: filenameToTitle(filename),
    file: `./songs/${encodeURIComponent(filename)}`,
  }))
  .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));

fs.writeFileSync(outPath, `${JSON.stringify(songs, null, 2)}\n`, 'utf8');
console.log(`Indexed ${songs.length} MIDI file(s) -> public/songs.json`);
