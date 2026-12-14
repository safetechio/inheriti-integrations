export function PhoneConfirmation({ number }) {
  if (!number || !/^\d{6}$/.test(number)) return null;
  return <div className="plan-key-banner" role="status">
    <span>Enter this number in SafeKey Mobile</span>
    <strong style={{ fontSize: 24, fontVariantNumeric: 'tabular-nums', letterSpacing: 3 }}>{number.slice(0, 3)} {number.slice(3)}</strong>
  </div>;
}
