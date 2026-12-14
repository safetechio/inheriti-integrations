import { ORGANISATION_KEY_UNAVAILABLE, isOrganisationKeyUnavailable } from './utils/inboxDisplay.js';
import { useCallback, useEffect, useRef, useState } from 'react';

let nextRequestId = 0;

export function useInboxAccess(organizationId) {
  const [result, setResult] = useState({ status: 'checking', error: '' });
  const generation = useRef(0);
  const requestId = useRef(null);
  const check = useCallback(async () => {
    const current = ++generation.current;
    const id = ++nextRequestId;
    requestId.current = id;
    setResult({ status: 'checking', error: '' });
    try {
      await window.inheritiTray.inboxAccess(id);
      if (current === generation.current) setResult({ organizationId, status: 'ready', error: '' });
    } catch (failure) {
      if (current === generation.current) setResult({
        organizationId, status: 'error', error: isOrganisationKeyUnavailable(failure)
          ? ORGANISATION_KEY_UNAVAILABLE : 'Couldn’t open Secure Chat. Please try again.',
      });
    }
  }, [organizationId]);

  useEffect(() => {
    if (organizationId) void check();
    return () => {
      generation.current++;
      if (requestId.current !== null) void window.inheritiTray.inboxCancelAccess(requestId.current);
    };
  }, [organizationId, check]);

  if (result.organizationId !== organizationId) return { status: 'checking', error: '', retry: check };
  return { status: result.status, error: result.error, retry: check };
}
