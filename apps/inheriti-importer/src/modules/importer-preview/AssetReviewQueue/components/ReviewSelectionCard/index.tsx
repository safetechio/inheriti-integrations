import { Box, Button, Card, Text, Tooltip } from '@main-components';
import type { ReviewBatchAction, ReviewBatchResult } from '../../types';

export type ReviewResult = ReviewBatchResult & { label: string };

export function ReviewSelectionCard({
  count,
  reviewActions,
  result,
  onReview,
  onClear,
  onUndo,
  removal,
}: {
  count: number;
  reviewActions: Record<ReviewBatchAction, boolean>;
  removal?: { canRemove: boolean; onRemove: () => void };
  result?: ReviewResult;
  onReview: (action: ReviewBatchAction) => void;
  onClear: () => void;
  onUndo?: () => void;
}) {
  if (!count && !result && !onUndo) return null;
  return (
    <Card className="asset-review-selection">
      {count ? (
        <Box
          className="asset-review-selection-actions"
          flexDirection="row"
          alignItems="center"
          gap="s"
          flexWrap="wrap"
        >
          <Text variant="bodySmall" semibold>
            {count} selected
          </Text>
          {reviewActions.accept ? (
            <Tooltip content="Accept eligible selected assets for import. Invalid assets are skipped.">
              <Button title="Accept selected" size="sm" onPress={() => onReview('accept')} />
            </Tooltip>
          ) : null}
          {reviewActions.exclude ? (
            <Tooltip content="Selected assets will not be imported. You can recover them from Excluded.">
              <Button
                title="Exclude selected"
                size="sm"
                color="danger"
                variant="outlined"
                onPress={() => onReview('exclude')}
              />
            </Tooltip>
          ) : null}
          {reviewActions.restore ? (
            <Tooltip content="Return selected excluded assets to To review with their field choices.">
              <Button title="Restore selected" size="sm" onPress={() => onReview('restore')} />
            </Tooltip>
          ) : null}
          {removal?.canRemove ? (
            <Tooltip content="Remove these drafts. Any fields that lose their destination must be resolved before you can continue. You can undo this.">
              <Button
                title={count === 1 ? 'Remove draft asset' : 'Remove draft assets'}
                size="sm"
                color="danger"
                variant="plain"
                onPress={removal.onRemove}
              />
            </Tooltip>
          ) : null}
          <Tooltip content="Deselect all assets. Review decisions are kept.">
            <Button title="Clear" size="sm" variant="plain" onPress={onClear} />
          </Tooltip>
        </Box>
      ) : null}
      {result || onUndo ? (
        <Box flexDirection="row" alignItems="center" gap="s" flexWrap="wrap" role="status">
          {result ? (
            <Text variant="bodySmall">
              {result.changedIds.length} {result.label} · {result.skippedIds.length} skipped
            </Text>
          ) : null}
          {onUndo ? (
            <Tooltip content="Undo the last batch action while keeping later edits.">
              <Button
                title={result ? 'Undo' : 'Undo last batch'}
                size="sm"
                variant="outlined"
                onPress={onUndo}
              />
            </Tooltip>
          ) : null}
        </Box>
      ) : null}
    </Card>
  );
}
