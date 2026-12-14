import { availabilityMessage, trayMessages as messages } from '../../../../messages.js';
import { useEffect, useRef, useState } from 'react';
import { ORGANISATION_KEY_UNAVAILABLE, isOrganisationKeyUnavailable } from '../utils/inboxDisplay.js';
import { INBOX_MESSAGE_EXPIRY_DAYS } from '../inboxSettings.js';
import { useInboxReadActions } from './useInboxReadActions.js';
import { useInboxUnitReveals } from './useInboxUnitReveals.js';
import { draftSegments, markDraft, unmarkDraft, updateMarkedDraft } from './inboxDraft.js';
export { finishAcknowledgement } from './useInboxReadActions.js';

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const DEVICE_CHANGED = 'A device changed. We couldn’t confirm it yet. Your message wasn’t sent. Try again later.';

export function fileSendErrorMessage(failure) {
  if (String(failure).includes('inbox_device_changed')) return DEVICE_CHANGED;
  if (isOrganisationKeyUnavailable(failure)) return ORGANISATION_KEY_UNAVAILABLE;
  const availability = availabilityMessage(failure);
  if (availability) return availability;
  if (String(failure).includes('INBOX_UNAVAILABLE'))
    return 'Secure Chat storage is unavailable. Ask an owner or manager to check InheritiChain, Inheriti® Vault, and Inheriti® HSM.';
  if (String(failure).includes('inbox_file_too_large')) return 'Could not send the file. The 10 MB limit was exceeded.';
  if (String(failure).includes('inbox_share_upload_failed')) return 'File not sent. Secure storage could not save it. Try a smaller file or retry later.';
  return 'Could not send the file. Try again.';
}

export function clearPendingSend(pending) {
  pending.parentId = '';
  pending.expiresAt = '';
}

export function protectedSegmentsForSend(segments, pending) {
  if (!pending.expiresAt) pending.expiresAt = new Date(Date.now() + INBOX_MESSAGE_EXPIRY_DAYS * MILLISECONDS_PER_DAY).toISOString();
  return segments.map(segment => 'protectedText' in segment
    ? { protectedText: segment.protectedText, expiresAt: pending.expiresAt } : { text: segment.text });
}

async function settled(operation) {
  try { return { status: 'fulfilled', value: await operation() }; }
  catch (error) {
    // Hiding an earlier reveal can abort a queued metadata read; retry after cancellation settles.
    if (/AbortError|inbox_identity_not_ready/.test(String(error))) {
      try { return { status: 'fulfilled', value: await operation() }; }
      catch (failure) { return { status: 'rejected', error: failure }; }
    }
    return { status: 'rejected', error };
  }
}

async function loadMessagePages(id) {
  return Promise.all([
    settled(() => window.inheritiTray.inboxMessages(id)),
    settled(() => window.inheritiTray.inboxNormalMessages(id)),
    settled(() => window.inheritiTray.inboxParents(id)),
  ]);
}

export function useInboxMessages(onClose) {
  const generation = useRef(0);
  const session = useRef(0);
  const activeConversation = useRef('');
  const request = useRef(0);
  const recentMessages = useRef(new Map());
  const pendingSends = useRef(new Map());
  const planFile = useRef(null);
  const [conversationId, setConversationId] = useState('');
  const [items, setItems] = useState([]);
  const [normalItems, setNormalItems] = useState([]);
  const [normalUnreadCount, setNormalUnreadCount] = useState(0);
  const [parentItems, setParentItems] = useState([]);
  const [parentUnreadCount, setParentUnreadCount] = useState(0);
  const [mode, setMode] = useState('NORMAL');
  const [draft, setDraft] = useState('');
  const [marks, setMarks] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [sendError, setSendError] = useState('');
  const [transfer, setTransfer] = useState(null);
  const [pendingMessages, setPendingMessages] = useState([]);
  const [acceptedMessages, setAcceptedMessages] = useState([]);

  function remember(id, protectedPage, normalPage, parentPage) {
    if (protectedPage.status !== 'fulfilled' || normalPage.status !== 'fulfilled' || parentPage.status !== 'fulfilled') return;
    recentMessages.current.delete(id);
    recentMessages.current.set(id, { items: protectedPage.value.items, normalItems: normalPage.value.items,
      parentItems: parentPage.value.items, normalUnreadCount: 0, parentUnreadCount: parentPage.value.unreadCount });
    if (recentMessages.current.size > 5) recentMessages.current.delete(recentMessages.current.keys().next().value);
  }

  useEffect(() => {
    const stop = window.inheritiTray.onHidden(() => {
      generation.current++;
      session.current++;
      activeConversation.current = '';
      recentMessages.current.clear();
      planFile.current = null;
      setRevealed(null);
      setItems([]);
      setNormalItems([]);
      setParentItems([]);
      setNormalUnreadCount(0);
      setParentUnreadCount(0);
      unitReveals.clear();
      setDraft('');
      setMarks([]);
      setSendError('');
      pendingSends.current.clear();
      setRevealSeconds(0);
      setTransfer(null);
      setPendingMessages([]);
      setAcceptedMessages([]);
      onClose();
    });
    return () => { generation.current++; session.current++; recentMessages.current.clear(); planFile.current = null; pendingSends.current.clear(); stop(); void window.inheritiTray.inboxHideText(); };
  }, [onClose]);

  useEffect(() => window.inheritiTray.onInboxTransferProgress(setTransfer), []);
  useEffect(() => window.inheritiTray.onInboxParentSendProgress(progress => {
    setPendingMessages(messages => messages.map(message => message.parentId === progress.parentId
      ? { ...message, completed: progress.completed, total: progress.total } : message));
  }), []);
  useEffect(() => window.inheritiTray.onInboxFileForPlan(async (opened) => {
    const expected = planFile.current;
    const bytes = opened.bytes instanceof Uint8Array ? opened.bytes : new Uint8Array(opened.bytes);
    try {
      if (!expected || expected.conversationId !== opened.conversationId || expected.messageId !== opened.messageId ||
        expected.generation !== generation.current || !opened.name || bytes.length > 10_000_000) {
        void window.inheritiTray.inboxCancelTransfer();
        return;
      }
      expected.file = new File([bytes], opened.name, { type: opened.mimeType || 'application/octet-stream' });
      await window.inheritiTray.inboxAcceptFileForPlan(opened.conversationId, opened.messageId);
    } catch { planFile.current = null; void window.inheritiTray.inboxCancelTransfer(); }
    finally { bytes.fill(0); }
  }), []);

  const { revealed, setRevealed, revealSeconds, setRevealSeconds, openingMessageId, setOpeningMessageId,
    view, retryAck, hide } = useInboxReadActions(conversationId, generation, busy, setBusy, setError, refresh);
  const unitReveals = useInboxUnitReveals(conversationId, generation, setBusy, setError, refresh);

  async function select(id) {
    const current = ++generation.current;
    planFile.current = null;
    const latest = ++request.current;
    void window.inheritiTray.inboxHideText();
    activeConversation.current = id;
    const cached = recentMessages.current.get(id);
    setConversationId(id);
    setRevealed(null);
    setNormalItems(cached?.normalItems ?? []);
    setParentItems(cached?.parentItems ?? []);
    unitReveals.clear();
    setNormalUnreadCount(cached?.normalUnreadCount ?? 0);
    setParentUnreadCount(cached?.parentUnreadCount ?? 0);
    setRevealSeconds(0);
    setItems(cached?.items ?? []);
    setError('');
    setSendError('');
    setBusy(cached ? '' : 'loading');
    try {
      const [protectedPage, normalPage, parentPage] = await loadMessagePages(id);
      if (generation.current === current && request.current === latest) {
        if (protectedPage.status === 'fulfilled') setItems(protectedPage.value.items);
        if (normalPage.status === 'fulfilled') {
          setNormalItems(normalPage.value.items);
          setNormalUnreadCount(normalPage.value.unreadCount);
        }
        if (parentPage.status === 'fulfilled') {
          setParentItems(parentPage.value.items);
          setParentUnreadCount(parentPage.value.unreadCount);
          setNormalUnreadCount(0);
        }
        remember(id, protectedPage, normalPage, parentPage);
        setAcceptedMessages(messages => messages.filter(message =>
          !((normalPage.status === 'fulfilled' && normalPage.value.items.some(item => item.parentId === message.parentId)) ||
            (parentPage.status === 'fulfilled' && parentPage.value.items.some(item => item.parentId === message.parentId)))));
        if (protectedPage.status === 'rejected' || (normalPage.status === 'rejected' && parentPage.status === 'rejected'))
          setError([protectedPage, normalPage, parentPage].map(page => availabilityMessage(page.error)).find(Boolean) ?? 'Could not load all messages. Try again.');
      }
    } catch {
      if (generation.current === current && request.current === latest) setError('Could not load messages. Try again.');
    } finally {
      if (generation.current === current) setBusy(previous => previous === 'loading' ? '' : previous);
    }
  }

  async function refresh() {
    const id = conversationId;
    const current = generation.current;
    const latest = ++request.current;
    if (!id) return;
    try {
      const [protectedPage, normalPage, parentPage] = await loadMessagePages(id);
      if (generation.current === current && request.current === latest) {
        if (protectedPage.status === 'fulfilled') setItems(protectedPage.value.items);
        if (normalPage.status === 'fulfilled') {
          setNormalItems(normalPage.value.items);
          setNormalUnreadCount(normalPage.value.unreadCount);
        }
        if (parentPage.status === 'fulfilled') {
          setParentItems(parentPage.value.items);
          setParentUnreadCount(parentPage.value.unreadCount);
          setNormalUnreadCount(0);
        }
        remember(id, protectedPage, normalPage, parentPage);
        setAcceptedMessages(messages => messages.filter(message =>
          !((normalPage.status === 'fulfilled' && normalPage.value.items.some(item => item.parentId === message.parentId)) ||
            (parentPage.status === 'fulfilled' && parentPage.value.items.some(item => item.parentId === message.parentId)))));
        if (protectedPage.status === 'rejected' || (normalPage.status === 'rejected' && parentPage.status === 'rejected'))
          setError([protectedPage, normalPage, parentPage].map(page => availabilityMessage(page.error)).find(Boolean) ?? 'Could not refresh all messages. Try again.');
        else setError(previous => previous.startsWith('Could not refresh') || previous === messages.serviceMaintenance || previous === messages.serviceUnavailable ? '' : previous);
      }
    } catch {
      if (generation.current === current && request.current === latest) setError('Could not refresh messages. Try again.');
    }
  }

  async function clearHistory() {
    if (!conversationId || busy || [...pendingSends.current.values()].some(pending => pending.conversationId === conversationId && pending.inFlight) ||
      !window.confirm('Clear your history in this conversation? You will lose access to its current messages and files. Other members keep theirs, and new messages will still arrive.')) return;
    const id = conversationId;
    const current = ++generation.current;
    recentMessages.current.delete(id);
    planFile.current = null;
    setBusy('clearing-history');
    setError('');
    void window.inheritiTray.inboxHideText();
    setRevealed(null);
    unitReveals.clear();
    try {
      await window.inheritiTray.inboxClearHistory(id);
      if (generation.current !== current) return;
      setItems([]);
      setNormalItems([]);
      setParentItems([]);
      setNormalUnreadCount(0);
      setParentUnreadCount(0);
      for (const [clientId, pending] of pendingSends.current) if (pending.conversationId === id) pendingSends.current.delete(clientId);
      setPendingMessages(messages => messages.filter(message => message.conversationId !== id));
      setAcceptedMessages(messages => messages.filter(message => message.conversationId !== id));
      await refresh();
    } catch (failure) {
      if (generation.current === current) setError(availabilityMessage(failure) ?? 'Could not clear your history. Try again.');
    } finally {
      if (generation.current === current) setBusy('');
    }
  }

  async function deliver(clientId) {
    const pending = pendingSends.current.get(clientId);
    if (!pending || pending.inFlight) return;
    pending.inFlight = true;
    const { conversationId: id, session: sendSession, segments, protectedSend, protectedCount, text } = pending;
    setPendingMessages(messages => messages.map(message => message.clientId === clientId
      ? { ...message, status: 'sending', completed: 0 } : message));
    try {
      if (!pending.parentId) {
        const preparation = await window.inheritiTray.inboxNormalPreparation(id);
        if (session.current !== sendSession || pendingSends.current.get(clientId) !== pending) return;
        pending.parentId = preparation.parentId;
        setPendingMessages(messages => messages.map(message => message.clientId === clientId
          ? { ...message, parentId: preparation.parentId } : message));
      }
      if (session.current !== sendSession || pendingSends.current.get(clientId) !== pending) return;
      if (!protectedSend) await window.inheritiTray.inboxSendNormal(id, pending.parentId, text);
      else await window.inheritiTray.inboxSendParent(id, pending.parentId, protectedSegmentsForSend(segments, pending));
      if (session.current !== sendSession || pendingSends.current.get(clientId) !== pending) return;
      pendingSends.current.delete(clientId);
      setPendingMessages(messages => messages.filter(message => message.clientId !== clientId));
      setAcceptedMessages(messages => [...messages, { conversationId: id, parentId: pending.parentId,
        protectedSend, text: protectedSend ? '' : text, status: 'sent' }]);
      if (activeConversation.current === id) await refresh();
    } catch (failure) {
      if (String(failure).toLowerCase().includes('inbox_parent_failed')) clearPendingSend(pending);
      if (session.current === sendSession && pendingSends.current.get(clientId) === pending) setPendingMessages(messages => messages.map(message => message.clientId === clientId
        ? { ...message, status: 'failed', error: String(failure).includes('inbox_device_changed') ? DEVICE_CHANGED : isOrganisationKeyUnavailable(failure) ? ORGANISATION_KEY_UNAVAILABLE
          : availabilityMessage(failure) ?? (String(failure).includes('INBOX_UNAVAILABLE') ? 'Secure Chat storage is unavailable. Try again later.'
            : 'Could not send. Try again.') } : message));
    } finally { pending.inFlight = false; }
  }

  function send(event) {
    event.preventDefault();
    if (!draft.trim() || busy || !conversationId) return;
    const id = conversationId;
    const segments = draftSegments(draft, marks, mode);
    const protectedSend = segments.some(segment => 'protectedText' in segment);
    const protectedCount = segments.filter(segment => 'protectedText' in segment).length;
    const clientId = crypto.randomUUID();
    pendingSends.current.set(clientId, { conversationId: id, session: session.current, segments,
      protectedSend, protectedCount, text: protectedSend ? '' : draft, parentId: '', expiresAt: '', inFlight: false });
    setError('');
    setSendError('');
    setPendingMessages(messages => [...messages, { clientId, conversationId: id, parentId: '', protectedSend,
      text: protectedSend ? '' : draft, completed: 0, total: protectedCount, status: 'sending' }]);
    setDraft('');
    setMarks([]);
    void deliver(clientId);
  }

  function updateDraft(value) {
    setSendError('');
    setMarks(current => updateMarkedDraft(draft, current, value));
    setDraft(value);
  }
  function updateMode(value) { setSendError(''); setMode(value); }
  function markSelection(start, end) {
    setSendError('');
    setMarks(current => draft.slice(start, end).trim() ? markDraft(current, start, end) : current);
  }
  function unmarkSelection(start, end) { setSendError(''); setMarks(current => unmarkDraft(current, start, end)); }

  async function sendFile() {
    if (!conversationId || busy) return;
    const id = conversationId;
    const current = generation.current;
    setBusy('sending-file');
    setTransfer(null);
    setError('');
    setSendError('');
    try {
      const result = await window.inheritiTray.inboxSendFile(id, new Date(Date.now() + INBOX_MESSAGE_EXPIRY_DAYS * MILLISECONDS_PER_DAY).toISOString());
      if (generation.current !== current || result?.cancelled) return;
      await refresh();
    } catch (failure) {
      if (generation.current === current && !String(failure).includes('AbortError')) setSendError(fileSendErrorMessage(failure));
    } finally {
      if (generation.current === current) { setBusy(''); setTransfer(null); }
    }
  }

  async function saveFile(messageId) {
    if (busy) return;
    const current = generation.current;
    setBusy('opening-file');
    setOpeningMessageId(messageId);
    setTransfer(null);
    setError('');
    try {
      const result = await window.inheritiTray.inboxOpenFile(conversationId, messageId);
      if (generation.current === current) {
        setRevealed({ messageId, fileName: result.name, acknowledgement: result.acknowledgement });
        await refresh();
      }
    } catch (failure) {
      if (generation.current === current && !String(failure).includes('inbox_file_save_cancelled') && !String(failure).includes('AbortError'))
        setError(availabilityMessage(failure) ?? (isOrganisationKeyUnavailable(failure) ? ORGANISATION_KEY_UNAVAILABLE : 'Could not save this protected file. Try again while it is available.'));
    } finally {
      if (generation.current === current) { setBusy(''); setTransfer(null); setOpeningMessageId(''); }
    }
  }

  async function saveProtectedFile(messageId, planId, openLimit) {
    if (busy || !conversationId) return;
    const current = generation.current;
    setBusy('opening-file');
    setOpeningMessageId(messageId);
    setTransfer(null);
    setError('');
    try {
      const result = await window.inheritiTray.inboxOpenProtectedFile({ conversationId, messageId, planId,
        copyId: crypto.randomUUID(), envelopeId: crypto.randomUUID(), openLimit });
      if (generation.current === current) {
        setRevealed({ messageId, fileName: `${result.name}.inheriti`, acknowledgement: result.acknowledgement });
        await refresh();
      }
    } catch (failure) {
      if (generation.current === current && !String(failure).includes('inbox_file_save_cancelled') && !String(failure).includes('AbortError'))
        setError(availabilityMessage(failure) ?? (isOrganisationKeyUnavailable(failure) ? ORGANISATION_KEY_UNAVAILABLE
          : 'Could not save the protected .inheriti file. Try again while the message is available.'));
    } finally {
      if (generation.current === current) { setBusy(''); setTransfer(null); setOpeningMessageId(''); }
    }
  }

  async function saveFileAsPlan(messageId, onCreatePlanFromFile) {
    if (busy || !conversationId) return;
    const current = generation.current;
    setBusy('opening-file');
    setOpeningMessageId(messageId);
    setTransfer(null);
    setError('');
    planFile.current = { conversationId, messageId, generation: current, onCreatePlanFromFile, file: null };
    let pendingAck = false;
    try {
      const opened = await window.inheritiTray.inboxOpenFileForPlan(conversationId, messageId);
      if (generation.current !== current) return;
      if (!planFile.current?.file) throw new Error('File was not accepted');
      if (opened.acknowledgement === 'PENDING') {
        pendingAck = true;
        setRevealed({ messageId, acknowledgement: 'PENDING', planPending: true });
        return;
      }
      if (!onCreatePlanFromFile(planFile.current.file)) throw new Error('Could not create a file plan');
      planFile.current = null;
    } catch (failure) {
      if (generation.current === current && !String(failure).includes('AbortError'))
        setError(planFile.current?.file ? 'This file was opened, but the plan could not be started.'
          : availabilityMessage(failure) ?? (isOrganisationKeyUnavailable(failure)
            ? ORGANISATION_KEY_UNAVAILABLE : 'Could not open this protected file as a plan. Try again while it is available.'));
      planFile.current = null;
    } finally {
      if (generation.current === current) { setBusy(pendingAck ? 'plan-pending' : ''); setTransfer(null); setOpeningMessageId(''); }
    }
  }

  async function retryPlanAck() {
    const pending = planFile.current;
    if (!pending?.file) return retryAck();
    if (busy !== 'plan-pending' || revealed?.messageId !== pending.messageId || !revealed.planPending) return;
    setBusy('acknowledging');
    setError('');
    try {
      const result = pending.acknowledged ? { acknowledgement: 'ACKNOWLEDGED' }
        : await window.inheritiTray.inboxRetryAck(pending.conversationId, pending.messageId);
      if (planFile.current !== pending || generation.current !== pending.generation) return;
      if (result.acknowledgement !== 'ACKNOWLEDGED') return;
      pending.acknowledged = true;
      setRevealed({ messageId: pending.messageId, acknowledgement: 'PENDING', planPending: true, planAcknowledged: true });
      if (!pending.onCreatePlanFromFile(pending.file)) throw new Error('Could not create a file plan');
      planFile.current = null;
      setRevealed(null);
    } catch (failure) {
      if (planFile.current === pending) setError(availabilityMessage(failure) ?? 'Could not confirm this read. Retry while this window remains open.');
    } finally { if (planFile.current === pending) setBusy('plan-pending'); else setBusy(''); }
  }

  function hideWithPlanWarning() {
    if (planFile.current && !window.confirm('Leave this conversation? The opened file will be lost before it is saved as a plan.')) return false;
    planFile.current = null;
    setBusy('');
    hide();
    return true;
  }

  function leave() {
    if (!hideWithPlanWarning()) return false;
    generation.current++;
    request.current++;
    activeConversation.current = '';
    setConversationId('');
    setItems([]);
    setNormalItems([]);
    setParentItems([]);
    unitReveals.clear();
    setError('');
    return true;
  }

  function cancelTransfer() { void window.inheritiTray.inboxCancelTransfer(); }

  return { conversationId, items, normalItems, normalUnreadCount, parentItems, parentUnreadCount, mode, setMode: updateMode,
    draft, setDraft: updateDraft, marks, markSelection, unmarkSelection, unitReveals,
    segments: draftSegments(draft, marks, mode), revealed, revealSeconds, openingMessageId, busy, error, sendError, transfer, pendingMessages, acceptedMessages,
    select, refresh, clearHistory, send, retrySend: deliver, sendFile, saveFile, saveProtectedFile, saveFileAsPlan, cancelTransfer, view, retryAck: retryPlanAck, hide: hideWithPlanWarning, leave };
}
