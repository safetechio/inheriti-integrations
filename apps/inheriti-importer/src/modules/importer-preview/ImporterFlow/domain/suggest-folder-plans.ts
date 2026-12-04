import { MAX_ASSETS_PER_DRAFT_PLAN } from '@modules/plans/domain/workspace-bulk-commands';

type FolderSuggestionAsset = { id: string; name: string };
type FolderPlanSuggestion = { name: string; assetIds: string[] };

// Keep qualifiers on the service unless they are part of a known credential role.
const credentialRoleSuffix =
  /^(.+?)[\s_-]+(?:(?:db|database)[\s_-]+password|(?:api|access|private)[\s_-]+key|(?:access|refresh)[\s_-]+token|password|token|username|admin)$/i;

const genericServiceWords = new Set([
  'access', 'account', 'admin', 'api', 'credential', 'credentials', 'database', 'db',
  'default', 'key', 'login', 'password', 'primary', 'private', 'public', 'refresh',
  'root', 'secret', 'service', 'token', 'user', 'username',
  'dev', 'development', 'local', 'prod', 'production', 'qa', 'stage', 'staging',
  'stg', 'test', 'testing', 'uat',
]);

export function fitSuggestedPlanName(name: string, reservedLength = 0): string {
  return name.trim().slice(0, 160 - reservedLength).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function suggestNewPlanName(assets: readonly FolderSuggestionAsset[]): string | undefined {
  if (assets.length < 2) return undefined;
  const [suggestion, other] = suggestFolderPlans(assets);
  if (!suggestion || other || suggestion.assetIds.length !== assets.length) return undefined;

  const planCount = Math.ceil(assets.length / MAX_ASSETS_PER_DRAFT_PLAN);
  const reservedLength = planCount > 1 ? ` ${planCount}`.length : 0;
  return fitSuggestedPlanName(suggestion.name, reservedLength);
}

/** Suggest plans for one source folder using only asset IDs and display names. */
export function suggestFolderPlans(
  assets: readonly FolderSuggestionAsset[],
): FolderPlanSuggestion[] {
  const suggestions: FolderPlanSuggestion[] = [];
  const groups = new Map<string, { name: string; suggestion: FolderPlanSuggestion }>();

  for (const asset of assets) {
    const assetName = asset.name.trim() || 'Imported asset';
    const serviceName = credentialRoleSuffix.exec(assetName)?.[1];
    const serviceKey = serviceName?.toLowerCase().replace(/[\s_-]+/g, '-');
    if (!serviceName || !serviceKey?.split('-').some(
      (word) => /\p{L}/u.test(word) && !genericServiceWords.has(word),
    )) {
      suggestions.push({ name: assetName, assetIds: [asset.id] });
      continue;
    }
    const existing = groups.get(serviceKey);
    if (existing) {
      existing.suggestion.name = existing.name;
      existing.suggestion.assetIds.push(asset.id);
      continue;
    }

    const suggestion = { name: assetName, assetIds: [asset.id] };
    suggestions.push(suggestion);
    groups.set(serviceKey, { name: serviceName, suggestion });
  }

  return suggestions;
}
