import type { GroupingAsset, SourceStructureRoot } from '../../types';

export function sourceStructureRoot(key: string): SourceStructureRoot {
  const [sourceId, ...path] = JSON.parse(key) as [string, ...string[]];
  return { sourceId, path };
}

export function sourceRootContainsAsset(root: SourceStructureRoot, asset: GroupingAsset): boolean {
  return root.sourceId === (asset.sourceId ?? asset.source ?? 'Unknown source') &&
    root.path.every((segment, index) => asset.folderPath?.[index] === segment);
}

export interface SourceTreeNode {
  key: string;
  name: string;
  source: boolean;
  children: SourceTreeNode[];
  assets: GroupingAsset[];
  descendants: GroupingAsset[];
}

export function buildSourceTree(assets: GroupingAsset[]) {
  const roots: SourceTreeNode[] = [];
  const nodes = new Map<string, SourceTreeNode>();
  for (const asset of assets) {
    const sourceId = asset.sourceId ?? asset.source ?? 'Unknown source';
    const path = [sourceId, ...(asset.folderPath ?? [])];
    let siblings = roots;
    let node: SourceTreeNode | undefined;
    for (let depth = 0; depth < path.length; depth++) {
      const key = JSON.stringify(path.slice(0, depth + 1));
      node = nodes.get(key);
      if (!node) {
        node = {
          key,
          name: depth ? path[depth]! : (asset.source ?? 'Unknown source'),
          source: depth === 0,
          children: [],
          assets: [],
          descendants: [],
        };
        nodes.set(key, node);
        siblings.push(node);
      }
      node.descendants.push(asset);
      siblings = node.children;
    }
    node!.assets.push(asset);
  }
  return { roots, nodes };
}
