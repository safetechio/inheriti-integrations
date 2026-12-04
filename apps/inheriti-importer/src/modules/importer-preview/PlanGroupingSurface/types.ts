export interface GroupingAsset {
  iconName?: string;
  id: string;
  name: string;
  type: string;
  source?: string;
  sourceId?: string;
  folderPath?: string[];
  valid?: boolean;
}
export interface PlanDraft {
  id: string;
  name: string;
  description?: string;
  assets: number;
  capacity: string;
  valid: boolean;
  capacityWarning?: boolean;
  governanceHint?: string;
  assignedAssets?: GroupingAsset[];
  sourceGroup?: { sourceId: string; path: string[] };
  sourceName?: string;
  folderId?: string | null;
  sharingModel?: 'SHARED' | 'PRIVATE';
}
export interface PlanMetadataValues {
  name: string;
  description: string;
  folderId?: string | null;
  scope?: 'SHARED' | 'PERSONAL';
}
import type {
  FolderChangePreview,
  FolderTeamsPolicy,
  ImportFolderDraft,
  PlanFolder,
  PlanFolderScope,
} from '@modules/organization/domain/plan-folder';

export const sourceStructureDragType = 'application/x-inheriti-source-structure';

export function isFolderCatalogReady(workspace: FolderWorkspaceProps): boolean {
  return workspace.hasLoaded !== false && !workspace.loading && !workspace.error;
}

export type SourceStructureRoot = { sourceId: string; path: readonly string[] };

export interface CopySourceStructureOptions {
  folderId: string | null;
  scope: PlanFolderScope;
  sourceRoots?: readonly SourceStructureRoot[];
  standaloneAssetIds?: readonly string[];
  collisions?: Readonly<Record<string, 'reuse' | 'rename'>>;
}

export type CopySourceStructureResult =
  | { status: 'copied'; planIds: string[] }
  | { status: 'conflict'; conflictKey: string; paths: string[]; canCreate: boolean }
  | { status: 'invalid'; message: string };

export type Folder = PlanFolder;
export interface FolderWorkspaceProps {
  folders: Folder[];
  importFolderDrafts?: readonly ImportFolderDraft[];
  assignments?: ReadonlyArray<{ folderId: string }>;
  teams?: Array<{ id: string; name: string }>;
  teamsLoading?: boolean;
  teamsError?: string;
  onRetryTeams?: () => void;
  loading?: boolean;
  hasLoaded?: boolean;
  refreshing?: boolean;
  error?: string;
  scope: 'SHARED' | 'PERSONAL';
  onRetry?: () => void;
  onCreateFolder?: (input: {
    name: string;
    parentId: string | null;
    scope: 'SHARED' | 'PERSONAL';
    policy?: FolderTeamsPolicy | null;
  }) => Promise<void>;
  onRenameFolder?: (folder: Folder, name: string) => Promise<void>;
  onCreateImportSubfolder?: NonNullable<FolderWorkspaceProps['onCreateFolder']>;
  onChangeImportFolderPolicy?: NonNullable<FolderWorkspaceProps['onChangeFolderPolicy']>;
  onDeleteImportFolders?: NonNullable<FolderWorkspaceProps['onDeleteFolders']>;
  onRenameImportFolder?: FolderWorkspaceProps['onRenameFolder'];
  onPreviewFolderChange?: (folder: Folder, changes: { policy?: FolderTeamsPolicy | null; usePlanPermissions?: boolean; parentId?: string | null }) => Promise<FolderChangePreview>;
  onChangeFolderPolicy?: (folder: Folder, policy: FolderTeamsPolicy | null, usePlanPermissions?: boolean) => Promise<void>;
  onMoveFolder?: (folder: Folder, parentId: string | null) => Promise<void>;
  onMoveImportFolders?: (folders: Folder[], parentId: string | null) => Promise<void>;
  onDeleteFolder?: (folder: Folder) => Promise<void>;
  onDeleteFolders?: (folders: Folder[]) => Promise<void>;
}
export interface PlanGroupingSurfaceProps {
  unassigned: GroupingAsset[];
  plans: PlanDraft[];
  description?: string;
  selectedPlanId?: string;
  onAssign?: (asset: GroupingAsset, plan: PlanDraft) => void;
  onAssignMany?: (assets: GroupingAsset[], plan: PlanDraft) => void;
  onUnassignMany?: (assets: GroupingAsset[]) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onSelectPlan?: (plan: PlanDraft) => void;
  folders?: FolderWorkspaceProps;
  onCreatePlan?: (options?: {
    name?: string;
    folderId?: string | null;
    scope?: 'SHARED' | 'PERSONAL';
  }) => string | void;
  onCreatePlansFromAssets?: (
    assets: GroupingAsset[],
    options: { name: string; folderId: string | null; scope: 'SHARED' | 'PERSONAL' },
  ) => string[] | void;
  onCopySourceStructure?: (
    assets: GroupingAsset[],
    options: CopySourceStructureOptions,
  ) => CopySourceStructureResult;
  onDeletePlan?: (plan: PlanDraft) => void;
  onDeletePlans?: (plans: PlanDraft[]) => void;
  onUpdatePlan?: (plan: PlanDraft, values: PlanMetadataValues) => void;
  onMovePlans?: (plans: PlanDraft[], folderId: string | null, scope: 'SHARED' | 'PERSONAL') => void;
  onUnassign?: (asset: GroupingAsset, plan: PlanDraft) => void;
  onAutoGroup?: (preserveStructure: boolean) => string | void;
}
export type PlanRevealRequest = { id: string; rename: boolean; sequence: number };
export type DropState = 'idle' | 'over-valid' | 'over-invalid';
