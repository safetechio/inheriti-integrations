import { Badge, Tooltip } from '@main-components';

export const unassignedFieldIssue = {
  label: 'Unassigned field',
  reason: 'This field has no destination. Map it within its asset, create an asset for it, or exclude it.',
};

export function FieldIssueBadge({ label, reason }: { label: string; reason: string }) {
  return (
    <Tooltip content={reason}>
      <Badge tone="danger" size="sm">
        {label}
      </Badge>
    </Tooltip>
  );
}
