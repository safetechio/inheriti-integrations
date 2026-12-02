import { useEffect, useRef, useState } from 'react';
import { Box, Button, FormTextarea, Text } from '@main-components';
import type { AssetReviewQueueProps, ReviewAsset, ReviewAssetSourceCandidate } from '../types';

export function readPlainTextSources(
  sources: readonly ReviewAssetSourceCandidate[] | undefined,
  resolveSourceValue: AssetReviewQueueProps['resolveSourceValue'],
): string | undefined {
  return sources
    ?.flatMap(({ id, name }) => {
      const source = resolveSourceValue?.(id);
      return source && !source.isEmpty ? [`${name}: ${source.reveal()}`] : [];
    })
    .join('\n');
}

export function PlainTextEditor({
  asset,
  onEdit,
  onMapField,
  resolveSourceValue,
}: {
  asset: ReviewAsset;
  onEdit?: (asset: ReviewAsset, value: string) => void;
  onMapField?: AssetReviewQueueProps['onMapField'];
  resolveSourceValue?: AssetReviewQueueProps['resolveSourceValue'];
}) {
  const [revealed, setRevealed] = useState(false);
  const [value, setValue] = useState('');
  const textField = asset.schemaFields?.find((field) => field.key === 'secret.text');
  const sourceBinding = JSON.stringify([
    textField?.sourceFieldId,
    asset.plainTextSources?.map((source) => source.id),
  ]);
  const previousBinding = useRef({ assetId: asset.id, sourceBinding });
  const selectedSource = textField?.candidates?.find(
    (candidate) => candidate.id === textField.sourceFieldId,
  );
  const hasEditedValue = Boolean(asset.plainTextValue);
  const hasValue = Boolean(
    asset.plainTextValue?.length ||
    (textField?.sourceFieldId && selectedSource?.length !== 0) ||
    asset.plainTextSources?.length,
  );
  const editable = Boolean(onEdit) && asset.plainTextEditable !== false && (revealed || !hasValue);

  useEffect(() => {
    if (
      previousBinding.current.assetId === asset.id &&
      previousBinding.current.sourceBinding === sourceBinding
    )
      return;
    previousBinding.current = { assetId: asset.id, sourceBinding };
    setRevealed(false);
    setValue('');
  }, [asset.id, sourceBinding]);

  useEffect(() => {
    const clearOnHidden = () => {
      if (document.visibilityState !== 'hidden') return;
      setRevealed(false);
      setValue('');
    };
    document.addEventListener('visibilitychange', clearOnHidden);
    return () => document.removeEventListener('visibilitychange', clearOnHidden);
  }, []);

  const toggle = () => {
    if (revealed) {
      setRevealed(false);
      setValue('');
      return;
    }
    setValue(
      asset.plainTextValue?.reveal() ??
        (textField?.sourceFieldId
          ? resolveSourceValue?.(textField.sourceFieldId)?.reveal()
          : readPlainTextSources(asset.plainTextSources, resolveSourceValue)) ??
        '',
    );
    setRevealed(true);
  };

  return (
    <Box gap="s" dataSet={{ reviewField: 'secret.text' }} tabIndex={-1}>
      <FormTextarea
        label="Plain text secret"
        accessibilityLabel="Plain text value"
        value={revealed ? value : hasValue ? '•••••••' : ''}
        editable={editable}
        error={asset.schemaFields?.find((field) => field.key === 'secret.text')?.validationError}
        onChangeText={(next) => {
          if (!editable) return;
          previousBinding.current = {
            assetId: asset.id,
            sourceBinding: JSON.stringify([undefined, undefined]),
          };
          setRevealed(true);
          setValue(next);
          onEdit?.(asset, next);
        }}
      />
      {hasValue || revealed ? (
        <Button
          title={revealed ? 'Hide plain text' : 'Reveal plain text'}
          variant="outlined"
          size="sm"
          onPress={toggle}
        />
      ) : null}
      {asset.plainTextEditable === false ? (
        <Text variant="bodySmall" color="gray">
          This text is built from preserved source fields. Use Issues to move or split those fields.
        </Text>
      ) : null}
      {textField?.candidates && (textField.candidates.length > 1 || hasEditedValue) ? (
        <Box gap="xs" className="asset-source-picker">
          <Text variant="smallUppercase" color="gray">
            Value source
          </Text>
          <Text variant="bodySmall" semibold>
            {selectedSource?.name ??
              (hasEditedValue ? 'Modified imported fields' : 'All imported fields')}
          </Text>
          <Text variant="bodySmall" color="gray">
            {selectedSource
              ? 'Only this imported value will be stored.'
              : hasEditedValue
                ? 'Your edited value will be stored.'
                : 'Field names and values are combined into the Plain Text secret.'}
          </Text>
          {onMapField && asset.plainTextEditable !== false && (selectedSource || hasEditedValue) ? (
            <Button
              title="Reset to all imported fields"
              variant="outlined"
              size="sm"
              onPress={() => {
                setRevealed(false);
                setValue('');
                onMapField?.(asset, 'secret.text', undefined);
              }}
            />
          ) : null}
        </Box>
      ) : null}
    </Box>
  );
}
