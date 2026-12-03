import { describe, expect, it } from 'vitest';
import { parseQuickPlanInput } from '../src/modules/quick-plan/main/quick-plan-input.js';

describe('quick plan IPC input', () => {
  it('normalizes a TOTP asset from the protected renderer and rejects malformed settings', async () => {
    const { buildAsset } = await import('../src/modules/quick-plan/ui/asset-input.js');
    const { formFromAsset } = await import('../src/modules/quick-plan/ui/hooks/usePlanEditForm.js');
    const definition = { id: 'TOTP', category: 'ONLINE-ACCOUNT', fields: ['secret', 'period', 'digits', 'algorithm'] };
    const fields = { secret: 'jbswy3dpehpk3pxp', period: '45', digits: '8', algorithm: 'Custom', customAlgorithm: 'HMAC-SHA256' };
    const asset = await buildAsset({ assetName: 'Authenticator', fields }, definition);
    for (const period of ['0x1e', '3e1']) {
      await expect(buildAsset({ assetName: 'Authenticator', fields: { ...fields, period } }, definition)).rejects.toThrow('totp_period_invalid');
    }
    expect(parseQuickPlanInput({ title: 'Backup', asset }).asset.secret)
      .toEqual({ secret: 'JBSWY3DPEHPK3PXP', period: 45, digits: 8, algorithm: 'SHA256' });
    const reloaded = parseQuickPlanInput({ title: 'Backup', asset }).asset;
    expect(await buildAsset(formFromAsset(reloaded), definition)).toEqual(asset);
    for (const invalid of [{ period: '45' }, { period: 301 }, { digits: 7 }, { algorithm: 'MD5' }, { magic: true }]) {
      expect(() => parseQuickPlanInput({ title: 'Backup', asset: { ...asset, secret: { ...asset.secret, ...invalid } } })).toThrow();
    }
  });

  it('keeps media metadata and rejects unknown secret fields', () => {
    const input = parseQuickPlanInput({
      title: 'My file',
      asset: {
        type: 'DOCUMENT',
        meta: { name: 'Document', notes: 'Keep', code: 'stable-code', matchOrigins: ['https://example.com'], isMedia: true, mimeType: 'application/pdf', fileName: 'sample.pdf' },
        secret: { data: 'YWJj', mimeType: 'application/pdf', fileName: 'sample.pdf', fileSize: 3 },
      },
    });
    expect(input.asset.secret).toEqual({ data: 'YWJj', mimeType: 'application/pdf', fileName: 'sample.pdf', fileSize: 3 });
    expect(input.asset.meta).toEqual({ name: 'Document', notes: 'Keep', code: 'stable-code', matchOrigins: ['https://example.com'], isMedia: true, mimeType: 'application/pdf', fileName: 'sample.pdf' });
    expect(parseQuickPlanInput({ title: 'Note', asset: { type: 'PLAIN-TEXT', meta: { name: 'Note', notes: 'Hidden notes', code: 'note-code', matchOrigins: [] }, secret: { text: 'secret' } } }).asset.meta)
      .toEqual({ name: 'Note', notes: 'Hidden notes', code: 'note-code', matchOrigins: [] });
    expect(() => parseQuickPlanInput({ title: 'Invalid', asset: { type: 'PLAIN-TEXT', meta: { name: 'Note', matchOrigins: [42] }, secret: { text: 'secret' } } })).toThrow();
    expect(() => parseQuickPlanInput({ title: 'Invalid', asset: { type: 'DOCUMENT', meta: { name: 'Document' }, secret: { data: new Blob(['abc']) } } })).toThrow();
    expect(() => parseQuickPlanInput({ title: 'Invalid', asset: { type: 'PLAIN-TEXT', meta: { name: 'Note' }, secret: { text: 'x', bearerToken: 'x' } } })).toThrow();
    for (const fileSize of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, '3']) {
      expect(() => parseQuickPlanInput({ title: 'Invalid', asset: { type: 'DOCUMENT', meta: { name: 'Document' }, secret: { data: 'YWJj', fileSize } } })).toThrow();
    }
    expect(() => parseQuickPlanInput({ title: 'Invalid', asset: { type: 'PLAIN-TEXT', meta: { name: 'Note' }, secret: { text: 'secret', fileSize: 3 } } })).toThrow();
  });

  it('roundtrips revealed media and plain-text metadata through the edit form and parser', async () => {
    const editFormPath = '../src/modules/quick-plan/ui/hooks/usePlanEditForm.js';
    const assetInputPath = '../src/modules/quick-plan/ui/asset-input.js';
    const { formFromAsset } = await import(editFormPath);
    const { buildAsset } = await import(assetInputPath);
    const data = Buffer.from('existing bytes').toString('base64');
    const media = { type: 'DOCUMENT', meta: { name: 'Document', notes: 'Keep', code: 'stable-code', matchOrigins: ['https://example.com'], isMedia: true, mimeType: 'application/pdf', fileName: 'paper.pdf' }, secret: { data, mimeType: 'application/pdf', fileName: 'paper.pdf' } };
    const mediaForm = formFromAsset(media);
    mediaForm.assetName = 'Renamed';
    const mediaInput = await buildAsset(mediaForm, { id: 'DOCUMENT', category: 'MEDIA-FILES', fields: ['data', 'mimeType'] });
    expect(parseQuickPlanInput({ title: 'Edit', asset: mediaInput }).asset).toEqual({
      type: 'DOCUMENT', meta: { name: 'Renamed', notes: 'Keep', code: 'stable-code', matchOrigins: ['https://example.com'], isMedia: true, mimeType: 'application/pdf', fileName: 'paper.pdf' },
      secret: { data, mimeType: 'application/pdf', fileName: 'paper.pdf' },
    });

    const note = { type: 'PLAIN-TEXT', meta: { name: 'Note', notes: 'Keep', code: 'note-code', matchOrigins: [] }, secret: { text: 'secret' } };
    const noteInput = await buildAsset(formFromAsset(note), { id: 'PLAIN-TEXT', category: 'GENERAL-DATA', fields: ['text'] });
    expect(parseQuickPlanInput({ title: 'Edit', asset: noteInput }).asset).toEqual(note);
  });
});
