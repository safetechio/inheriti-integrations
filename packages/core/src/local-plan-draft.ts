import { normalizeTotpAlgorithm, normalizeTotpSecret, normalizeTotpSettings, TOTP_DEFAULTS, TOTP_MIN_PERIOD, TOTP_MAX_PERIOD } from '@safetech/inheriti-core-sdk/node';
import type { QuickPlanInput } from '@safetech/inheriti-client-sdk/node-base';
import { quickPlanAssetCatalog } from './quick-plan.js';
import { fieldMaxLength, localPlanAssetLimit } from './asset-metadata.js';
import { LocalPlanSource, LocalPlanSources } from './local-plan-source.js';
import type { LocalPlanClarification, LocalPlanDraft, LocalSource, SourceReference } from './local-plan-assistant.js';

/** A draft whose field references were checked against the original local inputs. */
export class LocalPlanDraftValue {
  private constructor(readonly draft: LocalPlanDraft, private readonly sources: readonly LocalSource[]) {}

  static from(value: unknown, sources: readonly LocalSource[]): LocalPlanDraftValue {
    return new LocalPlanDraftValue(validateLocalPlanDraft(value, sources), sources);
  }

  static response(value: unknown, sources: readonly LocalSource[]): LocalPlanDraftValue | LocalPlanClarification {
    const result = validateLocalPlanResponse(value, sources);
    return 'asset' in result ? new LocalPlanDraftValue(result, sources) : result;
  }

  confirm(): { title: string; asset: QuickPlanInput['asset']; assets: [QuickPlanInput['asset'], ...QuickPlanInput['asset'][]] } {
    return confirmedLocalPlanInput(this.draft, this.sources);
  }
}

export const localPlanQuestions = [
  'What would you like to name this plan?',
  'Which type of asset do you want to protect?',
  'What would you like to name this asset?',
  "I couldn't tell what you want to protect yet. Add the exact value, or review the asset manually.",
  "I couldn't find an exact value to protect. Add a labeled value or attach a text file.",
  'Please quote the exact value to clarify its final punctuation.',
  'Which one asset should this plan include?',
] as const;

export const localPlanFieldMaxLength = fieldMaxLength;

const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid plan suggestion');
  return value as Record<string, unknown>;
};
const keys = (value: Record<string, unknown>, allowed: readonly string[]) => {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new Error('Unknown plan suggestion field');
};
const label = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error('Invalid plan label');
  return value.trim();
};
const hasKnownSecret = (text: string, values: readonly string[]) => values.some((value) => text.includes(value));
const suggestionDetails = (input: Record<string, unknown>, sources: readonly LocalSource[], knownValues: readonly string[]): LocalPlanClarification => {
  if (!Array.isArray(input.questions) || !input.questions.every((item) => typeof item === 'string' && localPlanQuestions.includes(item as typeof localPlanQuestions[number]))
    || !Array.isArray(input.unassignedSources) || !input.unassignedSources.every((id) => typeof id === 'string' && sources.some((source) => source.id === id))) throw new Error('Invalid suggestion details');
  if (input.questions.some((question: string) => hasKnownSecret(question, knownValues))) throw new Error('Secret in suggestion text');
  return { questions: [...new Set(input.questions as string[])], unassignedSources: [...new Set(input.unassignedSources as string[])] };
};

const resolveSourceField = (raw: unknown, sources: readonly LocalSource[]): { reference: SourceReference; value: string } => {
  const ref = record(raw);
  const source = sources.find(({ id }) => id === ref.sourceId);
  if (!source) throw new Error('Unknown source');
  const sourceId = source.id;
  if (source.kind === 'fields') {
    keys(ref, ['sourceId', 'key']);
    if (typeof ref.key !== 'string' || !Object.hasOwn(source.fields, ref.key)) throw new Error('Invalid source field');
    return { reference: { sourceId, key: ref.key }, value: source.fields[ref.key]! };
  }
  keys(ref, ['sourceId', 'start', 'end']);
  const { start, end } = ref;
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
    || start < 0 || end > source.text.length || start >= end) throw new Error('Invalid source span');
  return { reference: { sourceId, start, end }, value: source.text.slice(start, end) };
};

const totpConfigSourceKeys = {
  period: new Set(['period', 'totpperiod', 'totpexpiry']),
  digits: new Set(['digits', 'totpdigits', 'totplength']),
  algorithm: new Set(['algorithm', 'totpalgorithm']),
};

const totpConfigReferences = (assets: unknown[], sources: readonly LocalSource[]) => {
  const references = new Set<string>();
  for (const proposal of assets) {
    const asset = record(proposal);
    if (asset.type !== 'TOTP') continue;
    for (const [field, raw] of Object.entries(record(asset.fields))) {
      if (field !== 'period' && field !== 'digits' && field !== 'algorithm') continue;
      const { reference, value } = resolveSourceField(raw, sources);
      if ('key' in reference && !totpConfigSourceKeys[field].has(reference.key.toLowerCase().replace(/[^a-z]/g, ''))) continue;
      const numeric = wholeDecimalInput(value, NaN);
      if (field === 'period' ? numeric >= TOTP_MIN_PERIOD && numeric <= TOTP_MAX_PERIOD
        : field === 'digits' ? numeric === 6 || numeric === 8 : normalizeTotpAlgorithm(value) !== undefined)
        references.add(JSON.stringify(reference));
    }
  }
  return references;
};

/** Validate untrusted model output without copying source values into the draft. */
function validateLocalPlanDraft(value: unknown, sources: readonly LocalSource[], excluded?: ReadonlySet<string>): LocalPlanDraft {
  const input = record(value);
  if (Object.hasOwn(input, 'assets')) {
    keys(input, ['title', 'asset', 'assets', 'questions', 'unassignedSources']);
    if (!Array.isArray(input.assets) || input.assets.length < 2 || input.assets.length > localPlanAssetLimit) throw new Error('Invalid asset count');
    const excludedReferences = totpConfigReferences(input.assets, sources);
    const drafts = input.assets.map((asset) => validateLocalPlanDraft({ title: input.title, asset, questions: input.questions, unassignedSources: [] }, sources, excludedReferences));
    for (const { asset } of drafts) {
      if (asset.type !== 'TOTP' || !asset.fields.secret) continue;
      const seed = normalizeTotpSecret(resolveSourceField(asset.fields.secret, sources).value);
      if (seed && drafts.some(({ asset: sibling }) => sibling.name.toUpperCase().includes(seed))) throw new Error('Secret in plan metadata');
    }
    const unique = drafts.filter((draft, index) => drafts.findIndex((other) => other.asset.type === draft.asset.type
      && Object.keys(other.asset.fields).length === Object.keys(draft.asset.fields).length
      && Object.entries(other.asset.fields).every(([field, ref]) => JSON.stringify(ref) === JSON.stringify(draft.asset.fields[field]))) === index);
    if (unique.length === 1) return validateLocalPlanDraft({ title: input.title, asset: unique[0]!.asset, questions: input.questions, unassignedSources: input.unassignedSources }, sources);
    const used: SourceReference[] = [];
    for (const draft of unique) for (const ref of Object.values(draft.asset.fields)) {
      if (used.some((prior) => prior.sourceId === ref.sourceId && ('key' in prior && 'key' in ref ? prior.key === ref.key
        : 'start' in prior && 'start' in ref && prior.start < ref.end && ref.start < prior.end))) throw new Error('Duplicate source reference');
      used.push(ref);
    }
    const details = suggestionDetails(input, sources, new LocalPlanSources(sources).secretValues(excludedReferences));
    const unassignedSources = sources.filter((source) => source.kind === 'fields'
      ? Object.keys(source.fields).some((key) => !used.some((ref) => ref.sourceId === source.id && 'key' in ref && ref.key === key))
      : new LocalPlanSource(source).quotedSpans().some((span) => !used.some((ref) => ref.sourceId === source.id && 'start' in ref && ref.start <= span.start && ref.end >= span.end))).map(({ id }) => id);
    return { title: unique[0]!.title, asset: unique[0]!.asset, assets: unique.map(({ asset }) => asset),
      questions: details.questions.filter((question) => question !== localPlanQuestions[0] && question !== localPlanQuestions[1]
        && question !== localPlanQuestions[2] && question !== localPlanQuestions[6]
        && (question !== localPlanQuestions[3] || unassignedSources.length > 0)),
      unassignedSources: [...new Set([...details.unassignedSources, ...unassignedSources])] };
  }
  keys(input, ['title', 'asset', 'questions', 'unassignedSources']);
  const inputSources = new LocalPlanSources(sources);
  const asset = record(input.asset);
  const excludedReferences = excluded ?? totpConfigReferences([asset], sources);
  keys(asset, ['type', 'name', 'fields']);
  const definition = quickPlanAssetCatalog.find(({ id }) => id === asset.type);
  if (!definition) throw new Error('Unknown asset type');
  const fields = record(asset.fields);
  if (!Object.keys(fields).length || Object.keys(fields).some((field) => !definition.fields.includes(field))) throw new Error('Unknown or empty asset fields');
  const resolved: string[] = [];
  let normalizedSeed: string | undefined;
  const assignedSourceIds = new Set<string>();
  const assignedReferences = new Set<string>();
  const safeFields: Record<string, SourceReference> = {};
  for (const [field, raw] of Object.entries(fields)) {
    const { reference, value: secret } = resolveSourceField(raw, sources);
    assignedSourceIds.add(reference.sourceId);
    safeFields[field] = reference;
    if (!secret || secret.length > 1_000_000 || (localPlanFieldMaxLength(field, definition.id) ?? Infinity) < secret.length) throw new Error('Invalid source value');
    const referenceKey = JSON.stringify(safeFields[field]);
    if (assignedReferences.has(referenceKey)) throw new Error('Duplicate source reference');
    assignedReferences.add(referenceKey);
    if (!excludedReferences.has(referenceKey) || definition.id !== 'TOTP') resolved.push(secret);
    if (definition.id === 'TOTP' && field === 'secret') normalizedSeed = normalizeTotpSecret(secret);
  }
  const title = label(input.title);
  const name = label(asset.name);
  const knownValues = [...inputSources.secretValues(excludedReferences), ...resolved];
  if (hasKnownSecret(title, knownValues) || hasKnownSecret(name, knownValues)
    || (normalizedSeed && [title, name].some(label => label.toUpperCase().includes(normalizedSeed)))) throw new Error('Secret in plan metadata');
  const details = suggestionDetails(input, sources, knownValues);
  const answered = new Set<string>([localPlanQuestions[0], localPlanQuestions[1], localPlanQuestions[2]]);
  const partlyUnused = sources.filter((source) => source.kind === 'fields'
    ? Object.keys(source.fields).some((key) => !Object.values(safeFields).some((ref) => ref.sourceId === source.id && 'key' in ref && ref.key === key))
    : new LocalPlanSource(source).quotedSpans().some((span) => !Object.entries(safeFields).some(([field, ref]) => 'start' in ref && ref.sourceId === source.id && (
      ref.start === span.start && ref.end === span.end
      || (definition.id === 'PLAIN-TEXT' && field === 'text' && ref.start <= span.start && ref.end >= span.end)
    )))).map((source) => source.id);
  const unassignedSources = [...new Set([...details.unassignedSources.filter((id) => !assignedSourceIds.has(id)), ...partlyUnused])];
  return { title, asset: { type: definition.id, name, fields: safeFields }, ...details,
    questions: details.questions.filter((question) => !answered.has(question) && (question !== localPlanQuestions[3] || unassignedSources.length > 0)),
    unassignedSources };
}

/** A model may ask for missing information without proposing a creatable asset. */
function validateLocalPlanResponse(value: unknown, sources: readonly LocalSource[]): LocalPlanDraft | LocalPlanClarification {
  const inputSources = new LocalPlanSources(sources);
  const input = record(value);
  if (Object.hasOwn(input, 'asset') || Object.hasOwn(input, 'assets')) return validateLocalPlanDraft(input, sources);
  keys(input, ['questions', 'unassignedSources']);
  const details = suggestionDetails(input, sources, inputSources.secretValues());
  if (!details.questions.length) throw new Error('Clarification requires a question');
  return details;
}

/** Call only after explicit user confirmation; revalidates refs against the original session sources. */
function confirmedLocalPlanInput(draft: LocalPlanDraft, sources: readonly LocalSource[]): { title: string; asset: QuickPlanInput['asset']; assets: [QuickPlanInput['asset'], ...QuickPlanInput['asset'][]] } {
  const valid = validateLocalPlanDraft(draft, sources);
  const assets = (valid.assets ?? [valid.asset]).map((item) => {
    const secret = Object.fromEntries(Object.entries(item.fields).map(([field, ref]) =>
      [field, resolveSourceField(ref, sources).value]));
    if (item.type === 'TOTP') {
      const settings = normalizeTotpSettings({
        secret: secret.secret,
        period: wholeDecimalInput(secret.period, TOTP_DEFAULTS.period),
        digits: wholeDecimalInput(secret.digits, TOTP_DEFAULTS.digits),
        algorithm: secret.algorithm ?? TOTP_DEFAULTS.algorithm,
      });
      if (!settings) throw new Error('Enter a valid Base32 TOTP key and supported expiry, length and algorithm.');
      return { type: 'TOTP' as const, meta: { name: item.name }, secret: settings };
    }
    return {
      type: item.type as QuickPlanInput['asset']['type'],
      meta: { name: item.name },
      secret: secret as QuickPlanInput['asset']['secret'],
    };
  }) as [QuickPlanInput['asset'], ...QuickPlanInput['asset'][]];
  return { title: valid.title, asset: assets[0], assets };
}

function wholeDecimalInput(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  return /^[0-9]+$/.test(value.trim()) ? Number(value) : NaN;
}
