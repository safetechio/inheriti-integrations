import { Box, Button, FormSelect, FormTextInput, Text } from '@main-components';
import { getAssetTypeDisplayName } from '@modules/_shared/domain/asset-type-display-name';
import type { SourceCoverageField } from '@modules/mapping/application/source-coverage';
import { sourceFieldDisplayName } from '../../source-field-coverage';
import type { FieldOperationGroup } from '../../field-operations';
import type { AssetReviewQueueProps, ReviewAsset, ReviewAssetField } from '../../types';
import { AssetTypeIcon } from '../AssetTypeIcon';
import { readPlainTextSources } from '../PlainTextEditor';
import { ProtectedSourceValue } from '../ProtectedSourceValue';
import { SourceFieldPicker } from '../SourceFieldPicker';
import { ProtectedTextFieldPicker } from './components/ProtectedTextFieldPicker';

export function FieldOperationGroupEditor({
  group,
  fields,
  previewAsset,
  resolveSourceValue,
  reservedSourceIds,
  onChange,
  onRemove,
  move,
  fixedType,
  assetTypes,
  schemaFields,
}: {
  group: FieldOperationGroup;
  fields: SourceCoverageField[];
  previewAsset?: ReviewAsset;
  resolveSourceValue?: AssetReviewQueueProps['resolveSourceValue'];
  reservedSourceIds: ReadonlySet<string>;
  onChange: (group: FieldOperationGroup) => void;
  onRemove?: () => void;
  move: boolean;
  fixedType: boolean;
  assetTypes: string[];
  schemaFields: ReviewAssetField[];
}) {
  const setBinding = (key: string, binding: string | string[] | undefined) => {
    const fieldBindings = { ...group.fieldBindings };
    if (!binding || (Array.isArray(binding) && !binding.length)) delete fieldBindings[key];
    else fieldBindings[key] = binding;
    onChange({ ...group, fieldBindings, rationale: undefined });
  };
  const textBinding = group.fieldBindings['secret.text'];
  const selectedTextIds = Array.isArray(textBinding)
    ? textBinding
    : textBinding
      ? [textBinding]
      : [];
  const readProtectedText = () => {
    const sourceId = previewAsset?.schemaFields?.find(({ key }) => key === 'secret.text')?.sourceFieldId;
    if (sourceId) return resolveSourceValue?.(sourceId)?.reveal();
    if (previewAsset?.plainTextSources?.length)
      return readPlainTextSources(previewAsset.plainTextSources, resolveSourceValue);

    const sources = fields
      .filter(({ id }) => selectedTextIds.includes(id))
      .map(({ id, name }) => ({ id, name: sourceFieldDisplayName(name) }));
    if (sources.length === 1) {
      const value = resolveSourceValue?.(sources[0].id)?.reveal();
      return value?.trim() ? value : readPlainTextSources(sources, resolveSourceValue);
    }
    return readPlainTextSources(sources, resolveSourceValue);
  };
  const candidates = fields.map(({ id, name }) => ({ id, name, length: 1 }));
  const availableFor = (key: string) => {
    const used = new Set(reservedSourceIds);
    for (const [target, binding] of Object.entries(group.fieldBindings)) {
      if (target === key) continue;
      for (const id of [binding].flat()) used.add(id);
    }
    const current = new Set([group.fieldBindings[key]].flat());
    return candidates.filter(({ id }) => current.has(id) || !used.has(id));
  };

  return (
    <Box
      role="group"
      aria-label={group.name || 'Asset group'}
      gap="m"
      padding="m"
      borderWidth={1}
      borderRadius="s"
      borderColor="gray10"
    >
      {group.rationale ? (
        <Text variant="bodySmall" color="gray">
          {group.rationale}
        </Text>
      ) : null}
      {move ? (
        <>
          <Box flexDirection="row" alignItems="center" gap="xs">
            <AssetTypeIcon type={group.type} />
            <Text variant="bodySmall" semibold style={{ flex: 1, minWidth: 0 }}>
              {group.name}
            </Text>
          </Box>
          <Text variant="smallUppercase" color="gray" accessibilityRole="heading">
            {getAssetTypeDisplayName(group.type)} fields
          </Text>
        </>
      ) : (
        <Box gap="m">
          {!fixedType ? (
            <FormSelect
              label="Asset type"
              value={group.type}
              options={Array.from(new Set([group.type, ...assetTypes]), (value) => ({
                value,
                label: getAssetTypeDisplayName(value),
              }))}
              onChange={(type) => onChange({ ...group, type, fieldBindings: {}, rationale: undefined })}
            />
          ) : null}
          <FormTextInput
            label="Asset name"
            required
            value={group.name}
            onChangeText={(name) => onChange({ ...group, name, automaticName: false })}
          />
        </Box>
      )}
      {group.type === 'PLAIN-TEXT' ? (
        <>
          <ProtectedTextFieldPicker
            fields={fields}
            availableFields={availableFor('secret.text').filter(
              ({ id }) => !reservedSourceIds.has(id),
            )}
            selectedIds={selectedTextIds}
            onChange={(ids) => setBinding('secret.text', ids)}
          />
          {selectedTextIds.length && resolveSourceValue ? (
            <Box gap="xs" className="asset-schema-secret-region">
              <Text variant="importerFieldLabel">Plain text secret</Text>
              <ProtectedSourceValue
                key={JSON.stringify(selectedTextIds)}
                fieldLabel="Plain text secret"
                readValue={readProtectedText}
              />
            </Box>
          ) : null}
        </>
      ) : (
        schemaFields
          .filter(({ key }) => key.startsWith('secret.'))
          .map((field) => {
            const binding = group.fieldBindings[field.key];
            const sourceFieldId = typeof binding === 'string' ? binding : undefined;
            return (
              <Box key={field.key} gap="xs" className="asset-schema-field-row">
                <Box
                  gap="xs"
                  className={sourceFieldId && resolveSourceValue ? 'asset-schema-secret-region' : undefined}
                >
                  <Text variant="importerFieldLabel">
                    {field.label}
                    {field.required ? ' *' : ''}
                  </Text>
                  {sourceFieldId && resolveSourceValue ? (
                    <ProtectedSourceValue
                      key={sourceFieldId}
                      fieldLabel={field.label}
                      sourceFieldId={sourceFieldId}
                      missing={field.candidates?.find(({ id }) => id === sourceFieldId)?.length === 0}
                      resolveSourceValue={resolveSourceValue}
                    />
                  ) : null}
                </Box>
                <SourceFieldPicker
                  field={{
                    ...field,
                    candidates: availableFor(field.key),
                    sourceFieldId,
                    sourceFieldName: fields.find(({ id }) => id === sourceFieldId)?.name,
                  }}
                  onChange={(id) => setBinding(field.key, id)}
                  compactWhenUnmapped
                />
                {field.validationError ? (
                  <Text variant="bodySmall" color="danger120">
                    {field.validationError}
                  </Text>
                ) : null}
              </Box>
            );
          })
      )}
      {onRemove ? (
        <Button title="Remove asset group" size="sm" variant="plain" onPress={onRemove} />
      ) : null}
    </Box>
  );
}
