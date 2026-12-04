import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, Icon } from '@main-components';
import './styles.css';

export function BranchActionsMenu({
  label,
  expanded,
  onToggle,
}: {
  label: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const actionLabel = expanded ? 'Collapse branch' : 'Expand branch';
  const [position, setPosition] = useState<{ top: number; left: number }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const action = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!position) return;
    action.current?.focus();
    const dismiss = (event: MouseEvent) => {
      if (event.target instanceof Node &&
        !trigger.current?.contains(event.target) && !action.current?.contains(event.target)) {
        setPosition(undefined);
      }
    };
    const dismissOnLayoutChange = () => setPosition(undefined);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && (event.key !== 'Tab' || event.target !== action.current)) return;
      event.preventDefault();
      event.stopPropagation();
      setPosition(undefined);
      trigger.current?.focus();
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', dismissOnLayoutChange, true);
    window.addEventListener('resize', dismissOnLayoutChange);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', dismissOnLayoutChange, true);
      window.removeEventListener('resize', dismissOnLayoutChange);
    };
  }, [position]);

  const toggleMenu = () => {
    if (position) {
      setPosition(undefined);
      return;
    }
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      top: rect.bottom + 62 <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - 56),
      left: Math.max(8, Math.min(rect.right, window.innerWidth - 8) - 190),
    });
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="branch-menu-trigger"
        aria-label={`Branch actions for ${label}`}
        aria-expanded={Boolean(position)}
        onClick={toggleMenu}
        onContextMenu={(event) => {
          event.preventDefault();
          toggleMenu();
        }}
      >
        <Icon name="ellipsis-vertical" type="font-awesome-6" size={14} color="gray" label="" />
      </button>
      {position ? createPortal(
        <Box className="folder-menu-popover" style={position}>
          <button
            ref={action}
            type="button"
            className="folder-menu-item"
            aria-label={actionLabel}
            onClick={() => {
              setPosition(undefined);
              onToggle();
              trigger.current?.focus();
            }}
          >
            <Icon name={expanded ? 'folder-closed' : 'folder-open'} size={14} color="currentColor" label="" />
            {actionLabel}
          </button>
        </Box>,
        document.body,
      ) : null}
    </>
  );
}
