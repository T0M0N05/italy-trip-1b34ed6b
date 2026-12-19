import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';

// ビルドのたびに、アプリ本体のファイル一覧を埋め込んだ sw.js を作る（PWA 用）
function serviceWorker() {
  return {
    name: 'italy-map-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = [
        './',
        ...Object.keys(bundle).filter((f) => f !== 'index.html'),
        'manifest.webmanifest',
        'icon-192.png',
        'icon-512.png',
        'apple-touch-icon.png',
      ];
      const template = readFileSync(new URL('./src/sw.js', import.meta.url), 'utf8');
      const version = createHash('sha256')
        .update(JSON.stringify(files) + template + (bundle['index.html']?.source ?? ''))
        .digest('hex')
        .slice(0, 8);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    // 公開先のパス。.env の BASE_PATH か環境変数で変える（例: /italy-map/）
    base: env.BASE_PATH || '/',
    plugins: [serviceWorker()],
  };
});
