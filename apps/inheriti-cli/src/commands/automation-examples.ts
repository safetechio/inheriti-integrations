import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { renderJson, type Terminal } from '../output.js';
import { CLI_COMMAND } from '../install-identity.js';

const repository = 'safetechio/inheriti-integrations';
const catalog = 'integrations/examples/';
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const sha = /^[a-f0-9]{40}$/u;
const versionPattern = /^\d+\.\d+\.\d+$/u;
const maxFiles = 128;
const maxBytes = 8 * 1024 * 1024;

type Entry = { path: string; mode: string; type: string; size?: number };
type Manifest = {
  id: string; title: string; description: string; execution: string; custody: string;
  fields: string[]; targets: Record<string, { description: string }>; minimumCliVersion?: string;
};

const usage = `Usage: ${CLI_COMMAND} automations examples list [--json] | show EXAMPLE [--json] | init EXAMPLE --target TARGET [--ref COMMIT] DIRECTORY [--json]`;

export async function automationExamples(argv: readonly string[], terminal: Terminal, cliVersion: string, request = fetch): Promise<number> {
  try {
    const { action, id, target, destination, ref, json } = parseArguments(argv);
    const signal = AbortSignal.timeout(45_000);
    const get = async (url: string, limit: number): Promise<Buffer> => {
      const response = await request(url, { signal, redirect: 'error' });
      if (!response.ok) {
        throw new Error(response.status === 403 || response.status === 429
          ? 'GitHub refused the catalog request or temporarily rate-limited it.'
          : `GitHub returned HTTP ${response.status} while reading the catalog.`);
      }
      if (!response.body) throw new Error('GitHub returned an empty catalog response.');
      const reader = response.body.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return Buffer.concat(parts, size);
          size += value.byteLength;
          if (size > limit) {
            await reader.cancel();
            throw new Error('A catalog response exceeds the supported size.');
          }
          parts.push(value);
        }
      } finally {
        reader.releaseLock();
      }
    };
    const api = `https://api.github.com/repos/${repository}`;
    let revision = ref;
    if (revision === undefined) {
      const head: unknown = JSON.parse((await get(`${api}/git/ref/heads/main`, 32 * 1024)).toString('utf8'));
      if (!record(head) || !record(head.object) || head.object.type !== 'commit' ||
          typeof head.object.sha !== 'string' || !sha.test(head.object.sha)) throw new Error('GitHub returned an invalid main revision.');
      revision = head.object.sha;
    }
    const commit: unknown = JSON.parse((await get(`${api}/git/commits/${revision}`, 512 * 1024)).toString('utf8'));
    if (!record(commit) || commit.sha !== revision || !record(commit.tree) ||
        typeof commit.tree.sha !== 'string' || !sha.test(commit.tree.sha)) {
      throw new Error('GitHub returned an invalid catalog revision.');
    }
    const tree: unknown = JSON.parse((await get(`${api}/git/trees/${commit.tree.sha}?recursive=1`, maxBytes)).toString('utf8'));
    if (!record(tree) || tree.truncated !== false || !Array.isArray(tree.tree)) throw new Error('GitHub returned an incomplete catalog tree.');
    const entries = tree.tree.filter((entry): entry is Entry =>
      record(entry) && typeof entry.path === 'string' && entry.path.startsWith(catalog) &&
      typeof entry.mode === 'string' && typeof entry.type === 'string');
    const raw = (path: string, limit: number) =>
      get(`https://raw.githubusercontent.com/${repository}/${revision}/${path.split('/').map(encodeURIComponent).join('/')}`, limit);
    const manifests = entries.filter(({ path }) => /^[-a-z0-9]+\/manifest\.json$/u.test(path.slice(catalog.length)));
    if (manifests.length > maxFiles) throw new Error('The catalog has too many examples.');
    const manifestFor = async (entry: Entry) => {
      const id = entry.path.split('/').at(-2)!;
      if (!slug.test(id) || entry.type !== 'blob' || entry.mode !== '100644') return 'Invalid example manifest path or file type.';
      const body = await raw(entry.path, 32 * 1024);
      try { return parseManifest(JSON.parse(body.toString('utf8')), id); }
      catch { return `Invalid manifest for "${id}".`; }
    };

    if (action === 'list') {
      const examples: Manifest[] = [];
      const unavailable: { id: string; reason: string }[] = [];
      for (const entry of manifests) {
        const manifest = await manifestFor(entry);
        if (typeof manifest === 'string') unavailable.push({ id: entry.path.split('/').at(-2)!, reason: manifest });
        else examples.push(manifest);
      }
      if (json) renderJson(terminal, { revision, examples, unavailable });
      else {
        terminal.write(`Catalog revision ${revision}`);
        for (const example of examples) terminal.write(`${example.id}  ${example.description}${compatibility(example, cliVersion) ?? ''}`);
        for (const example of unavailable) terminal.write(`${example.id}  ${example.reason}`);
        if (!examples.length && !unavailable.length) terminal.write('No automation examples have been published yet.');
      }
      return 0;
    }

    const root = `${catalog}${id}/`;
    const entry = manifests.find(({ path }) => path === `${root}manifest.json`);
    if (!entry) throw new Error(`Example "${id}" was not found in this revision.`);
    const example = await manifestFor(entry);
    if (typeof example === 'string') throw new Error(example);
    const upgrade = compatibility(example, cliVersion);
    const files = entries.filter(({ path }) => path.startsWith(root) && path !== root);
    const docs = ['README.md', 'AGENTS.md'].map(name => {
      const doc = files.find(({ path }) => path === root + name);
      if (!doc) throw new Error(`The example is missing ${name}.`);
      checkFile(doc);
      return { entry: doc, relative: name };
    });
    if (action === 'show') {
      const instructions = (await raw(docs[0]!.entry.path, 128 * 1024)).toString('utf8');
      const agentInstructions = (await raw(docs[1]!.entry.path, 128 * 1024)).toString('utf8');
      if (json) renderJson(terminal, { revision, example, compatible: !upgrade, instructions, agentInstructions });
      else terminal.write(`Catalog revision ${revision}${upgrade ?? ''}\nTargets: ${Object.keys(example.targets).join(', ')}\n` +
        `Execution: ${example.execution}\nCustody: ${example.custody}\nFields: ${example.fields.join(', ')}\n\n${instructions}\n` +
        'Use --json to read AGENTS.md along with the setup guide.');
      return 0;
    }
    if (upgrade) throw new Error(upgrade.trim());
    if (!Object.hasOwn(example.targets, target!)) throw new Error(`Unsupported target "${target}". Choose ${Object.keys(example.targets).join(', ')}.`);
    const selected = [...docs];
    for (const prefix of [`${root}app/`, `${root}targets/${target}/`]) {
      const previous = selected.length;
      for (const file of files) {
        if (!file.path.startsWith(prefix) || file.type === 'tree') continue;
        checkFile(file);
        selected.push({ entry: file, relative: file.path.slice(prefix.length) });
      }
      if (selected.length === previous) throw new Error('The example is missing application or target files.');
    }
    if (selected.length > maxFiles) throw new Error('The starter contains too many files.');
    const occupied = new Set<string>();
    for (const file of selected) {
      const key = file.relative.toLowerCase();
      if (!file.relative.split('/').every(safeSegment) || occupied.has(key) ||
          [...occupied].some(path => path.startsWith(key + '/') || key.startsWith(path + '/'))) {
        throw new Error('The starter contains an unsafe or conflicting file path.');
      }
      occupied.add(key);
    }
    const contents: Buffer[] = [];
    let bytes = 0;
    for (const { entry } of selected) {
      if (entry.size !== undefined && entry.size > maxBytes - bytes) throw new Error('The starter exceeds the supported size.');
      const data = await raw(entry.path, maxBytes - bytes);
      bytes += data.length;
      contents.push(data);
    }
    const output = resolve(destination!);
    await mkdir(output);
    try {
      for (const [index, file] of selected.entries()) {
        const path = resolve(output, file.relative);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, contents[index]!, { flag: 'wx', mode: file.entry.mode === '100755' ? 0o755 : 0o644 });
      }
    } catch (error) {
      await rm(output, { recursive: true, force: true });
      throw error;
    }
    if (json) renderJson(terminal, { id, target, revision, destination: output });
    else terminal.write(`Created ${id} (${target}) at ${output}\nRevision ${revision}\nReview README.md and AGENTS.md before running setup.`);
    return 0;
  } catch (error) {
    const code = record(error) ? error.code : undefined;
    const message = code === 'EEXIST' ? 'The destination already exists. Choose a new directory.'
      : error instanceof SyntaxError ? 'GitHub returned invalid catalog JSON.'
      : error instanceof Error && error.name === 'TimeoutError' ? 'The catalog request timed out.'
      : error instanceof TypeError ? 'Could not reach the GitHub catalog.'
      : error instanceof Error ? error.message : 'The catalog request failed.';
    terminal.writeError(message);
    return 1;
  }
}

function parseArguments(argv: readonly string[]) {
  const [action, ...args] = argv;
  if (action !== 'list' && action !== 'show' && action !== 'init') throw new Error(usage);
  let json = false;
  let target: string | undefined;
  let ref: string | undefined;
  const positionals: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!;
    if (argument === '--json' && !json) json = true;
    else if (action === 'init' && argument === '--target' && target === undefined && slug.test(args[index + 1] ?? '')) target = args[++index];
    else if (action === 'init' && argument === '--ref' && ref === undefined && sha.test(args[index + 1] ?? '')) ref = args[++index];
    else if (argument.startsWith('-')) throw new Error(usage);
    else positionals.push(argument);
  }
  const [id, destination] = positionals;
  if ((action === 'list' && positionals.length !== 0) ||
      (action === 'show' && positionals.length !== 1) ||
      (action === 'init' && (positionals.length !== 2 || !destination || !target)) ||
      (action !== 'list' && !slug.test(id ?? ''))) throw new Error(usage);
  return { action, id, target, destination, ref, json };
}

function parseManifest(value: unknown, id: string): Manifest | string {
  if (record(value) && Number.isInteger(value.schemaVersion) && value.schemaVersion !== 1) {
    return 'Unsupported manifest version. Update the Inheriti CLI to use this example.';
  }
  if (!record(value) || value.schemaVersion !== 1 || value.id !== id ||
      !string(value.title) || !string(value.description) || !string(value.execution) || !string(value.custody) ||
      !Array.isArray(value.fields) || !value.fields.every(string) || !record(value.targets) ||
      (value.minimumCliVersion !== undefined && (typeof value.minimumCliVersion !== 'string' || !versionPattern.test(value.minimumCliVersion)))) {
    throw new Error(`Invalid manifest for "${id}".`);
  }
  const targets = Object.entries(value.targets).map(([key, target]) => {
    if (!slug.test(key) || !record(target) || !string(target.description)) throw new Error(`Invalid target for "${id}".`);
    return [key, { description: target.description }] as const;
  });
  if (!targets.length) throw new Error(`"${id}" has no targets.`);
  return {
    id, title: value.title, description: value.description, execution: value.execution, custody: value.custody,
    fields: value.fields, targets: Object.fromEntries(targets),
    ...(value.minimumCliVersion === undefined ? {} : { minimumCliVersion: value.minimumCliVersion }),
  };
}

function compatibility(example: Manifest, current: string): string | undefined {
  const required = example.minimumCliVersion;
  if (!required) return undefined;
  const [major = 0, minor = 0, patch = 0] = current.split('-')[0]!.split('.').map(Number);
  const [requiredMajor = 0, requiredMinor = 0, requiredPatch = 0] = required.split('-')[0]!.split('.').map(Number);
  const order = major - requiredMajor || minor - requiredMinor || patch - requiredPatch;
  if (order < 0 || (order === 0 && current.includes('-') && current !== required)) return ` Requires Inheriti CLI ${required} or later.`;
  return undefined;
}

function safeSegment(segment: string): boolean {
  return /^[\w.-]+$/u.test(segment) && !segment.endsWith('.') && segment.toLowerCase() !== '.git' &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment);
}
function checkFile(entry: Entry): void {
  if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) throw new Error('The starter contains an unsupported file type.');
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function string(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !/[\u0000-\u001f\u007f]/u.test(value);
}
