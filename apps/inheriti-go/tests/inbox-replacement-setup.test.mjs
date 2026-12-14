import { expect, it } from 'vitest';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InboxSetup } from '../src/modules/inbox/ui/components/InboxSetup.jsx';

it('routes replacement to Home and Business without offering a local reset', () => {
  globalThis.React = React;
  const markup = renderToStaticMarkup(createElement(InboxSetup, {
    onClose() {}, onRetry() {}, organizationSelected: true, error: 'Previous attempt failed',
    state: { status: 'replacement_required', message: 'Replace this device.' },
  }));
  expect(markup).toContain('Change computers');
  expect(markup).toContain('Return to Home to verify this computer in Inheriti® Business.');
  expect(markup).toContain('Back to home');
  expect(markup).not.toContain('Reset on this computer');
  expect(markup).not.toContain('Try setup again');
});
