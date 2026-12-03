// @vitest-environment happy-dom
import React, { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { generateTotpCode } from '@safetech/inheriti-elements-core/browser';
import { TotpFields } from '../src/modules/quick-plan/ui/components/asset-inputs/TotpFields.jsx';

vi.mock('@safetech/inheriti-elements-core/browser', async (importOriginal) => ({
  ...await importOriginal(),
  generateTotpCode: vi.fn(),
}));

it('aligns rollover and copies only the code valid when generation completes', async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  vi.setSystemTime(29_400);
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let finishCopy;
  generateTotpCode
    .mockResolvedValueOnce('000001')
    .mockImplementationOnce(() => new Promise(resolve => { finishCopy = resolve; }))
    .mockResolvedValue('000002');

  try {
    await act(async () => root.render(createElement(TotpFields, {
      fields: { secret: 'JBSWY3DPEHPK3PXP' }, updateField: vi.fn(), disabled: false,
    })));
    const button = [...container.querySelectorAll('button')].find(item => item.textContent === 'Copy TOTP');
    expect(container.querySelector('code')?.textContent).toBe('000001');
    expect(container.querySelector('[role="timer"]')?.textContent).toBe('1s remaining');
    await act(async () => { button.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(container.querySelector('code')?.textContent).toBe('000002');
    expect(container.querySelector('[role="timer"]')?.textContent).toBe('30s remaining');
    await act(async () => { finishCopy('000001'); });
    expect(copy).not.toHaveBeenCalled();
    await act(async () => { button.click(); });
    expect(copy).toHaveBeenCalledExactlyOnceWith('000002');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
