import { chmod, cp, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { optionalToastPlugin } from './optional-toast-plugin.mjs';
import { optionalDevtoolsPlugin } from './optional-devtools-plugin.mjs';
import { packageDirectory } from './package-directory.mjs';
import { buildDefines, buildDeployment, packageVersionForDeployment } from './build-deployment.mjs';

// Only redirect Core's default SSDP worker. Other workers and explicit URLs keep Node's behavior.
async function embeddedSsdpWorker(root) {
  const core = await packageDirectory(root, '@safetech/inheriti-core-sdk');
  const source = await readFile(resolve(core, 'dist/workers/ssdp-v2.node-worker.js'));
  if (!source.length) throw new Error('Empty SSDP worker');
  return {
    name: 'embedded-ssdp-worker',
    setup(build) {
      let linked = false;
      build.onEnd(result => {
        if (!linked && !result.errors.length) throw new Error('Core did not link the embedded SSDP worker.');
      });
      build.onResolve({ filter: /^node:worker_threads$/ }, ({ importer }) => {
        if (importer !== resolve(core, 'dist/node.js')) return;
        linked = true;
        return { path: 'worker', namespace: 'embedded-ssdp' };
      });
      build.onLoad({ filter: /.*/, namespace: 'embedded-ssdp' }, () => ({
        contents: `
          import { Worker as NodeWorker } from 'node:worker_threads';
          export * from 'node:worker_threads';
          const embedded = new URL('data:text/javascript;base64,${source.toString('base64')}');
          const defaultUrl = new URL('./workers/ssdp-v2.node-worker.js', import.meta.url);
          export class Worker extends NodeWorker {
            constructor(url, options) {
              super(url instanceof URL && url.href === defaultUrl.href ? embedded : url, options);
            }
          }
        `,
      }));
    },
  };
}

export async function buildCliBundles(root, output) {
  // `src/main.ts` carries the shebang; esbuild hoists it to the top of the bundle.
  const entry = resolve(output, 'main.js');
  const bundleOptions = {
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    logLevel: 'info',
    plugins: [optionalToastPlugin, optionalDevtoolsPlugin, await embeddedSsdpWorker(root)],
    external: ['@napi-rs/keyring', '@google-cloud/secret-manager'],
    alias: { react: resolve(root, 'node_modules/react') },
    define: buildDefines(),
    // Some transitive dependencies are still CommonJS, and esbuild's ESM output has no `require` to
    // hand them — without this shim the bundle dies on its first `require('fs')`.
    banner: {
      js: "import { createRequire as __nodeCreateRequire } from 'node:module';\nconst require = __nodeCreateRequire(import.meta.url);",
    },
  };
  await build({ ...bundleOptions, entryPoints: [resolve(root, 'src/main.ts')], outfile: entry });
  const deployment = buildDeployment();
  if (deployment) {
    const runtime = resolve(output, 'compose-runtime');
    await cp(resolve(root, 'src/compose-runtime'), runtime, { recursive: true });
    const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
    const version = packageVersionForDeployment(manifest.version, deployment);
    await writeFile(resolve(runtime, 'package.json'), JSON.stringify({ type: 'module', version }));
    await build({ ...bundleOptions, entryPoints: [resolve(root, 'src/runner-runtime.ts')], outfile: resolve(runtime, 'runner.js'), minify: true });
  }
  await chmod(entry, 0o755);
}
