/**
 * Downloads the street lab's source textures and night sky from Poly Haven (all CC0,
 * free to use and redistribute). Run once with `npm run lab:fetch`.
 *
 * The raw files go to assets-src/ (not committed: they're big and can always be
 * fetched again). `npm run lab:build` then turns them into the small, compressed
 * files the browser actually downloads, in public/lab/street/.
 */
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const OUT = 'assets-src/lab-street';
const BASE = 'https://dl.polyhaven.org/file/ph-assets';

/** The 1k (1024 px) versions: plenty for a street seen from a moving car. */
const FILES = [
  'HDRIs/hdr/1k/modern_buildings_night_1k.hdr',
  ...['asphalt_02', 'concrete_pavement', 'concrete_panels'].flatMap((name) =>
    ['diff', 'nor_gl', 'rough'].map((map) => `Textures/jpg/1k/${name}/${name}_${map}_1k.jpg`),
  ),
];

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });
  for (const file of FILES) {
    const target = join(OUT, file.split('/').at(-1) ?? file);
    if (await exists(target)) continue;
    const response = await fetch(`${BASE}/${file}`);
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await writeFile(target, bytes);
    console.log(`${target}  ${(bytes.length / 1e6).toFixed(2)} MB`);
  }
}

await main();
