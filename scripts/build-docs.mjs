import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const root = process.cwd();
const docsDir = path.join(root, 'docs');
const modelsSrc = path.join(root, 'src', 'renderer', 'assets', 'models');
const modelsDest = path.join(docsDir, 'models');

fs.mkdirSync(modelsDest, { recursive: true });

for (const file of fs.readdirSync(modelsSrc)) {
  if (file.endsWith('.glb')) {
    fs.copyFileSync(path.join(modelsSrc, file), path.join(modelsDest, file));
  }
}

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'web', 'docsOfficeEntry.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(docsDir, 'app.js')
});

console.log('[build-docs] Bundled real Three.js 3D Office -> docs/app.js + docs/models/*.glb');
