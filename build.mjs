import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const root = path.resolve('.');
const pluginDir = path.join(root, 'plugin');
const docsDir = path.join(root, 'docs');

fs.mkdirSync(path.join(pluginDir, 'scripts'), { recursive: true });
fs.mkdirSync(path.join(pluginDir, 'ui'), { recursive: true });
fs.mkdirSync(docsDir, { recursive: true });

async function buildNodeTarget(entry, outfile) {
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    minify: false,
    sourcemap: false,
    logLevel: 'info',
  });
}

async function buildSingleFileHtml(entry, outfile, title) {
  const res = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    outdir: 'tmp-out',
    platform: 'browser',
    format: 'iife',
    target: ['chrome114', 'edge114', 'safari16'],
    minify: true,
    legalComments: 'none',
  });

  let js = '';
  let css = '';
  for (const file of res.outputFiles) {
    if (file.path.endsWith('.js')) js += file.text;
    if (file.path.endsWith('.css')) css += file.text;
  }

  // Prevent accidental HTML parser closing tag inside inline script/style
  const safeJs = js.replace(/<\/script/gi, '<\\/script');
  const safeCss = css.replace(/<\/style/gi, '<\\/style');

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>${safeCss}</style>
</head>
<body>
  <div id="app"></div>
  <script>${safeJs}</script>
</body>
</html>
`;

  fs.writeFileSync(outfile, html, 'utf8');
  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`Built ${path.relative(root, outfile)} (${sizeKb} KiB)`);
}

await buildNodeTarget('src/server.mjs', path.join(pluginDir, 'scripts', 'server.cjs'));
await buildNodeTarget('src/collector.mjs', path.join(pluginDir, 'scripts', 'collector.cjs'));
await buildNodeTarget('src/auto-sync-hook.mjs', path.join(pluginDir, 'scripts', 'auto-sync-hook.cjs'));
await buildSingleFileHtml('src/ui/mcp-entry.js', path.join(pluginDir, 'ui', 'app.html'), 'Quota Dashboard');
await buildSingleFileHtml('src/ui/web-entry.js', path.join(docsDir, 'index.html'), 'AGY Quota Dashboard');
