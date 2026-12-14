import { expect, it, vi } from 'vitest';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatLink } from '../src/modules/launcher/ui/components/ChatLink.jsx';

it.each([['unlinked', 'Welcome to Inheriti® Go'], ['ready', 'Welcome back']])(
  'offers optional setup on an idle Home for %s', (status, title) => {
    vi.stubGlobal('React', React);
    try {
      const home = idle => renderToStaticMarkup(createElement(ChatLink, {
        status, idle, scope: 'test', organization: 'Harbor Engineering', name: 'Avery Stone',
      }));
      expect(home(false)).not.toContain('<dialog');
      const dialog = home(true).split('<dialog')[1];
      for (const label of [title, 'your organisation', 'Harbor Engineering', 'Avery Stone', 'Inheriti® Business', 'Complete setup', 'Maybe later']) {
        expect(dialog).toContain(label);
      }
      expect(dialog).not.toMatch(/protect your chats|verify now|team/i);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
