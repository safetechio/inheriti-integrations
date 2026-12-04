import { BaseModal, Box, Button, Icon, Text } from '@main-components';
import type { CopySourceStructureResult } from '../../types';

export function CopySourceStructureModal({
  result,
  onDismiss,
  onChoose,
}: {
  result: Exclude<CopySourceStructureResult, { status: 'copied' }>;
  onDismiss: () => void;
  onChoose: (choice: 'reuse' | 'rename') => void;
}) {
  const conflict = result.status === 'conflict';
  return (
    <BaseModal
      visible
      title={conflict ? 'Folder name already exists' : 'Could not copy folders'}
      titleIcon={<Icon name="folder-open" size={20} color="primary" />}
      onDismiss={onDismiss}
      footer={
        <Box width="100%" flexDirection="row" flexWrap="wrap" justifyContent="flex-end" gap="s">
          <Button
            title={result.status === 'invalid' ? 'Close' : 'Cancel'}
            variant="plain"
            color="gray"
            onPress={onDismiss}
          />
          {conflict ? (
            <Button
              title="Reuse existing folder"
              variant="outlined"
              onPress={() => onChoose('reuse')}
            />
          ) : null}
          {conflict && result.canCreate ? (
            <Button
              title="Create with a new name"
              onPress={() => onChoose('rename')}
            />
          ) : null}
        </Box>
      }
    >
      {conflict ? (
        <Box gap="s">
          <Text variant="bodySmall" color="gray">
            {result.canCreate
              ? 'Reusing the folder keeps its access policy. You can also create a separate folder.'
              : 'Reusing the folder keeps its access policy. You do not have permission to create a separate folder.'}
          </Text>
          {result.paths.map((path) => (
            <Text key={path} variant="bodySmall" color="gray" style={{ overflowWrap: 'anywhere' }}>
              {path}
            </Text>
          ))}
        </Box>
      ) : (
        <Text variant="bodySmall" color="gray">{result.message}</Text>
      )}
    </BaseModal>
  );
}
