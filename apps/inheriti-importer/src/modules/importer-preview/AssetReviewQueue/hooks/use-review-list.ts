import { useEffect, useMemo, useState } from 'react';
import {
  hasIncludedSchemaField,
  type ReviewAsset,
  type AssetReviewQueueProps,
  type ImportCoverage,
} from '../types';
import { sourceKey, sourceName } from '../review-tree';
import { indexAssetReviewIssues } from '../asset-review-issues';
import { isUndecided } from '../review-blockers';

export const statusFilters = [
  ['all', 'All', 'Assets of every review status.'],
  ['review', 'To review', 'Assets you still need to accept or exclude.'],
  ['accepted', 'Accepted', 'Assets you have accepted for this import.'],
  ['excluded', 'Excluded', 'Assets that will be left out of this import.'],
] as const;

export const exceptionFilters = [
  ['issues', 'With issues'],
  ['invalid', 'Invalid assets'],
] as const;

export const isPending = isUndecided;

export function useReviewList(
  assets: ReviewAsset[],
  sourceFiles: AssetReviewQueueProps['sourceFiles'],
  coverage?: ImportCoverage,
) {
  const [filter, setFilter] = useState<(typeof statusFilters)[number][0]>(() =>
    assets.some(isPending) ? 'review' : 'all',
  );
  const [exception, setException] = useState<(typeof exceptionFilters)[number][0] | undefined>();
  const [source, setSource] = useState('all');
  const [search, setSearch] = useState('');
  const sources = useMemo(() => {
    const result = new Map((sourceFiles ?? []).map((file) => [file.id ?? file.name, file.name]));
    for (const asset of assets) {
      const id = sourceKey(asset);
      if (!result.has(id)) result.set(id, sourceName(asset));
    }
    return result;
  }, [assets, sourceFiles]);
  const counts = useMemo(() => {
    const counts = { all: assets.length, review: 0, accepted: 0, excluded: 0 };
    for (const asset of assets) {
      if (isPending(asset)) counts.review++;
      else if (asset.status === 'accepted') counts.accepted++;
      else counts.excluded++;
    }
    return counts;
  }, [assets]);
  const entries = useMemo(() => {
    const getIssues = indexAssetReviewIssues(assets, coverage);
    return assets.map((asset) => {
      const assetIssues = asset.status === 'excluded' ? undefined : getIssues(asset);
      return {
        asset,
        source: sourceKey(asset),
        searchName: asset.name.toLocaleLowerCase(),
        searchFolder: (asset.folderPath ?? []).join('/').toLocaleLowerCase(),
        status: isPending(asset) ? 'review' : asset.status,
        exceptions: {
          issues: Boolean(assetIssues?.issueCount),
          invalid: !hasIncludedSchemaField(asset),
        },
      };
    });
  }, [assets, coverage]);
  const issueAssetIds = useMemo(
    () =>
      new Set(entries.filter(({ exceptions }) => exceptions.issues).map(({ asset }) => asset.id)),
    [entries],
  );
  useEffect(() => {
    if (exception === 'issues' && issueAssetIds.size === 0) setException(undefined);
  }, [exception, issueAssetIds.size]);
  const result = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const exceptionCounts = { issues: 0, invalid: 0 };
    const visible: ReviewAsset[] = [];
    for (const entry of entries) {
      if (
        (source !== 'all' && entry.source !== source) ||
        (!entry.searchName.includes(query) && !entry.searchFolder.includes(query)) ||
        (filter !== 'all' && filter !== entry.status)
      )
        continue;
      for (const [key] of exceptionFilters) {
        if (entry.exceptions[key]) exceptionCounts[key]++;
      }
      if (exception && !entry.exceptions[exception]) continue;
      visible.push(entry.asset);
    }
    return { visible, exceptionCounts };
  }, [entries, exception, filter, search, source]);
  const canShowTree = useMemo(
    () =>
      source === 'all'
        ? sources.size > 1 || assets.some((asset) => asset.folderPath?.length)
        : assets.some((asset) => sourceKey(asset) === source && asset.folderPath?.length),
    [assets, source, sources],
  );
  return {
    source,
    setSource,
    search,
    setSearch,
    filter,
    setFilter,
    exception,
    setException,
    sources,
    counts,
    canShowTree,
    issueAssetIds,
    ...result,
  };
}
