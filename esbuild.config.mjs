import esbuild from 'esbuild';

const watch = process.argv.includes('--watch');

const ctx = await esbuild.context({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: true,
  minify: false,
  logLevel: 'info'
});

const libCtx = await esbuild.context({
  entryPoints: [
    'src/api/errorCatalog.ts',
    'src/api/sseParser.ts',
    'src/api/urlUtils.ts',
    'src/api/openAIProvider.ts',
    'src/api/anthropicProvider.ts',
    'src/api/providerFactory.ts',
    'src/services/shellExecutor.ts',
    'src/services/chatController.ts'
  ],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outdir: 'out-test',
  sourcemap: false,
  minify: false,
  logLevel: 'warning'
});

if (watch) {
  await ctx.watch();
  console.log('Watching extension bundle...');
} else {
  await ctx.rebuild();
  await libCtx.rebuild();
  await ctx.dispose();
  await libCtx.dispose();
}
