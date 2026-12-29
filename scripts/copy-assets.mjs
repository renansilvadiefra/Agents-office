import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const root = process.cwd();
const srcRenderer = path.join(root, 'src', 'renderer');
const distRenderer = path.join(root, 'dist', 'renderer');
const srcFreefall = path.join(root, 'src', 'core', 'freefall');
const distFreefall = path.join(root, 'dist', 'core', 'freefall');

fs.mkdirSync(distRenderer, { recursive: true });
fs.mkdirSync(distFreefall, { recursive: true });

for (const file of fs.readdirSync(srcRenderer)) {
  if (file.endsWith('.html') || file.endsWith('.css')) {
    fs.copyFileSync(path.join(srcRenderer, file), path.join(distRenderer, file));
  }
}

const srcAssets = path.join(srcRenderer, 'assets');
const distAssets = path.join(distRenderer, 'assets');
if (fs.existsSync(srcAssets)) {
  fs.cpSync(srcAssets, distAssets, { recursive: true });
}

const csBridgeFile = path.join(srcFreefall, 'FreefallNativeBridge.cs');
if (fs.existsSync(csBridgeFile)) {
  fs.copyFileSync(csBridgeFile, path.join(distFreefall, 'FreefallNativeBridge.cs'));
}

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(srcRenderer, 'renderer.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    outfile: path.join(distRenderer, 'renderer.js')
  }),
  esbuild.build({
    entryPoints: [path.join(srcRenderer, 'overlay.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    outfile: path.join(distRenderer, 'overlay.js')
  })
]);
