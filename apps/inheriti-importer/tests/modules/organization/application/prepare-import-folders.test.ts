import { describe, expect, it, vi } from 'vitest';
import { prepareImportFolders } from '@modules/organization/application/prepare-import-folders';
import type { ImportFolderDraft, PlanFolder } from '@modules/organization/domain/plan-folder';

const policy = { teams: { allow: ['team-a', 'team-b'], deny: [] } };
const base: PlanFolder = {
  id: 'business',
  name: 'Business',
  parentId: null,
  scope: 'SHARED',
  revision: 2,
  policy,
};
const parent: ImportFolderDraft = {
  id: 'parent',
  name: 'Source',
  parentId: base.id,
  scope: 'SHARED',
  revision: 0,
  sourceId: 'source',
  sourcePath: [],
  policy: null,
  effectivePolicy: policy,
};
const child: ImportFolderDraft = {
  ...parent,
  id: 'child',
  name: 'Team',
  parentId: parent.id,
  sourcePath: ['Team'],
};

describe('prepareImportFolders', () => {
  it('creates a parent before its children and retries only unconfirmed folders by stable ID', async () => {
    const catalog = [base];
    const create = vi.fn(async (folder: ImportFolderDraft) => {
      if (folder.id === child.id) throw new Error('subscription_capacity_exceeded');
      catalog.push({ ...folder, revision: 1 });
    });

    await expect(prepareImportFolders([child, parent], catalog, create)).rejects.toThrow(
      'subscription_capacity_exceeded',
    );
    expect(create.mock.calls.map(([folder]) => folder.id)).toEqual([parent.id, child.id]);
    expect(catalog.map(({ id }) => id)).toEqual([base.id, parent.id]);

    create.mockClear();
    create.mockImplementation(async (folder) => {
      catalog.push({ ...folder, revision: 1 });
    });
    await expect(prepareImportFolders([child, parent], catalog, create)).resolves.toBe(1);
    expect(create.mock.calls.map(([folder]) => folder.id)).toEqual([child.id]);
    await expect(prepareImportFolders([child, parent], catalog, create)).resolves.toBe(0);
    expect(create).toHaveBeenCalledOnce();
  });

  it('rejects a concurrent same-name folder before writing any of the prepared structure', async () => {
    const create = vi.fn(async () => {});
    const conflict = { ...parent, id: 'another-folder', name: 'SOURCE' };
    const other = { ...parent, id: 'other', name: 'Other' };
    await expect(prepareImportFolders([other, parent], [base, conflict], create)).rejects.toThrow(
      'already exists at the destination',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects parent scope and access changes before writing', async () => {
    const create = vi.fn(async () => {});
    await expect(prepareImportFolders([parent], [{ ...base, scope: 'PERSONAL' }], create)).rejects.toThrow(
      'no longer available',
    );
    await expect(prepareImportFolders([parent], [{ ...base, policy: null }], create)).rejects.toThrow(
      'Set access',
    );
    await expect(prepareImportFolders([parent], [{
      ...base,
      policy: { teams: { allow: ['other-team'], deny: [] } },
    }], create)).rejects.toThrow('Access to “Source” changed');
    expect(create).not.toHaveBeenCalled();
  });

  it('checks that a confirmed ID has the same destination and access policy', async () => {
    const create = vi.fn(async () => {});
    await expect(prepareImportFolders([parent], [base, { ...parent, parentId: null }], create)).rejects.toThrow(
      'changed in Business',
    );
    await expect(prepareImportFolders([parent], [base, { ...parent, usePlanPermissions: true }], create)).rejects.toThrow(
      'changed in Business',
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('blocks changes to the expected paths and effective access before creating folders', async () => {
    const create = vi.fn(async () => {});
    const expectations = [base];
    for (const current of [
      [],
      [{ ...base, name: 'Renamed' }],
      [{ ...base, parentId: 'new-parent' }],
      [{ ...base, scope: 'PERSONAL' as const }],
      [{ ...base, effectivePolicy: { teams: { allow: ['just-one-team'], deny: [] } } }],
      [{ ...base, effectiveUsePlanPermissions: true }],
    ]) {
      await expect(prepareImportFolders([parent], current, create, [], undefined, expectations))
        .rejects.toThrow('The destination “Business” changed');
    }
    expect(create).not.toHaveBeenCalled();

    await expect(prepareImportFolders([], [{
      ...base,
      revision: 3,
      effectivePolicy: { teams: { allow: [...policy.teams.allow].reverse(), deny: [] } },
    }], create, [base.id], undefined, expectations)).resolves.toBe(0);
  });

  it('rejects new ambiguity around a confirmed draft but keeps explicitly chosen real IDs', async () => {
    const create = vi.fn(async () => {});
    const saved = { ...parent, revision: 1 };
    const concurrent = { ...saved, id: 'another-folder', name: 'SOURCE' };
    const existing = [base, saved, concurrent];
    await expect(prepareImportFolders([parent], existing, create)).rejects.toThrow(
      'More than one folder named “Source”',
    );
    await expect(prepareImportFolders([], existing, create, [saved.id], undefined, [saved]))
      .resolves.toBe(0);
    expect(create).not.toHaveBeenCalled();
  });

  it('validates explicitly reused destinations even when no folder needs creating', async () => {
    const create = vi.fn(async () => {});
    await expect(prepareImportFolders([], [base], create, [base.id])).resolves.toBe(0);
    await expect(prepareImportFolders([], [], create, [base.id])).rejects.toThrow('no longer available');
    expect(create).not.toHaveBeenCalled();
  });

  it('stops before the next write when staging is cancelled', async () => {
    const abort = new AbortController();
    const create = vi.fn(async () => { abort.abort(); });
    await expect(prepareImportFolders([child, parent], [base], create, [], abort.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(parent);
  });
});
