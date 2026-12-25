import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Writes sw.js for the finished site: web/sw.js with the names of all files and their version. */
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    writeBundle({ dir }) {
      const site = dir!;
      const files = readdirSync(site, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(site.length + 1).replaceAll(sep, '/'))
        .filter((file) => file !== 'sw.js')
        .sort();
      const source = readFileSync(new URL('sw.js', import.meta.url), 'utf8');
      const hash = createHash('sha256').update(source);
      for (const file of files) hash.update(file).update(readFileSync(join(site, file)));
      // The page is stored under the address it is opened with.
      const list = files.map((file) => (file === 'index.html' ? './' : file));
      writeFileSync(
        join(site, 'sw.js'),
        source.replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12))).replace("['__FILES__']", JSON.stringify(list)),
      );
    },
  };
}

export default defineConfig({
  // Relative asset URLs, so the built site works from any folder or sub-path.
  base: './',
  plugins: [serviceWorker()],
  build: {
    // pdfkit and pdf.js are both needed for the first preview, so splitting them off gains nothing.
    chunkSizeWarningLimit: 1500,
  },
});
