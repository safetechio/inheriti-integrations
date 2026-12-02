import { useEffect, useState, type ReactNode } from 'react';
import { Box, IconAction, Text } from '@main-components';
import type { SensitiveValue } from '@modules/import/domain/import-model';

export function ProtectedSourceValue({
  fieldLabel,
  sourceFieldId,
  readValue,
  missing,
  resolveSourceValue,
  children,
}: {
  fieldLabel: string;
  sourceFieldId?: string;
  readValue?: () => string | undefined;
  missing?: boolean;
  children?: ReactNode;
  resolveSourceValue?: (sourceFieldId: string) => SensitiveValue | undefined;
}) {
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const clearOnHidden = () => {
      if (document.visibilityState === 'hidden') setRevealed(false);
    };
    document.addEventListener('visibilitychange', clearOnHidden);
    return () => document.removeEventListener('visibilitychange', clearOnHidden);
  }, []);

  if ((!sourceFieldId && !readValue) || missing) {
    if (children) return children;
    return (
      <Text variant="importerFieldMono" color="gray">
        —
      </Text>
    );
  }

  const displayValue = revealed
    ? ((readValue
        ? readValue()
        : sourceFieldId && resolveSourceValue?.(sourceFieldId)?.reveal()) ?? 'Value unavailable')
    : '•••••••';

  const value = (
    <Text
      variant="importerFieldMono"
      style={{ minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}
    >
      {displayValue}
    </Text>
  );
  const toggle = readValue || resolveSourceValue ? (
    <IconAction
      name={revealed ? 'eye-slash' : 'eye'}
      label={revealed ? `Hide ${fieldLabel} value` : `Reveal ${fieldLabel} value`}
      onPress={() => setRevealed((current) => !current)}
    />
  ) : null;

  if (children) {
    return (
      <Box minWidth={0} maxWidth="100%">
        <Box flexDirection="row" alignItems="center" gap="xs">
          {children}
          {toggle}
        </Box>
        {revealed ? value : null}
      </Box>
    );
  }

  return (
    <Box flexDirection="row" alignItems="center" justifyContent="space-between" gap="s">
      {value}
      {toggle}
    </Box>
  );
}
