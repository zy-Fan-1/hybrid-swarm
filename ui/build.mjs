import esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, 'src');
const distDir = path.join(__dirname, 'dist');
const entryJs = path.join(srcDir, 'app.js');
const cssPath = path.join(srcDir, 'styles.css');
const outHtml = path.join(distDir, 'app.html');

async function build() {
  await fs.mkdir(distDir, { recursive: true });

  const [bundleResult, rawCss] = await Promise.all([
    esbuild.build({
      entryPoints: [entryJs],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: ['es2022'],
      charset: 'utf8',
      minify: true,
      write: false,
      sourcemap: false,
      legalComments: 'none',
    }),
    fs.readFile(cssPath, 'utf8'),
  ]);

  const cssResult = await esbuild.transform(rawCss, {
    loader: 'css',
    charset: 'utf8',
    minify: true,
    legalComments: 'none',
  });
  const cssContent = cssResult.code;

  if (!bundleResult.outputFiles || bundleResult.outputFiles.length === 0) {
    throw new Error('esbuild 未生成任何输出文件');
  }

  const jsCode = bundleResult.outputFiles[0].text
    .replace(/<\/script/gi, '<\\/script');
  const safeCss = cssContent.replace(/<\/style/gi, '<\\/style');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Hybrid Swarm 控制台</title>
  <style>
${safeCss}
  </style>
</head>
<body>
  <div id="app" class="app-shell">
    <div class="boot-loading">
      <div class="spinner"></div>
      <span>正在连接 Hybrid Swarm 控制台…</span>
    </div>
  </div>
  <script type="module">
${jsCode}
  </script>
</body>
</html>
`;

  await fs.writeFile(outHtml, html, 'utf8');
  const stat = await fs.stat(outHtml);
  const kb = (stat.size / 1024).toFixed(1);
  console.log(`[build] Generated ${outHtml} (${kb} KB)`);
  if (stat.size > 500 * 1024) {
    console.warn(`[build] Warning: output exceeds 500 KB (${kb} KB)`);
  }
}

build().catch((err) => {
  console.error('[build] Failed:', err);
  process.exit(1);
});
