import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { generateTotpCode, TOTP_DEFAULTS } from '@safetech/inheriti-elements-core/browser';
import { PasswordField } from '../../../../_shared/ui/components/Form/PasswordField.jsx';
import { SelectField } from '../../../../_shared/ui/components/Form/SelectField.jsx';
import { TextField } from '../../../../_shared/ui/components/Form/TextField.jsx';
import { assetFormError, totpSettings } from '../../asset-form-rules.js';

const algorithms = [
  { value: 'SHA1', label: 'SHA-1' }, { value: 'SHA256', label: 'SHA-256' },
  { value: 'SHA512', label: 'SHA-512' }, { value: 'Custom', label: 'Custom' },
];
const digits = [{ value: '6', label: '6 digits' }, { value: '8', label: '8 digits' }];

export function TotpFields({ fields, updateField, disabled }) {
  const { secret, period, digits: length, algorithm, customAlgorithm } = fields;
  const [preview, setPreview] = useState(null);
  const [copyStatus, setCopyStatus] = useState('');
  const { config, error } = useMemo(() => {
    try { return { config: totpSettings({ secret, period, digits: length, algorithm, customAlgorithm }) }; }
    catch (error) { return { error }; }
  }, [secret, period, length, algorithm, customAlgorithm]);
  const settings = disabled ? undefined : config;
  const activeSettings = useRef();
  const currentPreview = settings && preview?.settings === settings ? preview : null;
  const validationError = secret && error ? assetFormError(error, {}) : null;

  useLayoutEffect(() => {
    activeSettings.current = settings;
    return () => { activeSettings.current = undefined; };
  }, [settings]);

  useEffect(() => {
    setCopyStatus('');
    if (!settings) { setPreview(null); return; }
    let active = true;
    let timer;
    let currentStep;
    let currentCode;
    const intervalMs = settings.period * 1000;
    const refresh = async () => {
      clearTimeout(timer);
      const now = Date.now();
      timer = setTimeout(refresh, 1000 - now % 1000);
      const step = Math.floor(now / intervalMs);
      if (step !== currentStep) {
        setPreview(null);
        currentStep = step;
        currentCode = generateTotpCode(settings, now);
      }
      try {
        const code = await currentCode;
        const latest = Date.now();
        if (active && activeSettings.current === settings && currentStep === step && Math.floor(latest / intervalMs) === step) {
          setPreview({ settings, code, remaining: settings.period - Math.floor(latest / 1000) % settings.period });
        }
      } catch {
        if (active && activeSettings.current === settings && currentStep === step) setPreview(null);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [settings]);

  async function copy() {
    if (!settings) return;
    try {
      const generatedAt = Date.now();
      const code = await generateTotpCode(settings, generatedAt);
      if (activeSettings.current !== settings) return;
      const intervalMs = settings.period * 1000;
      if (Math.floor(generatedAt / intervalMs) !== Math.floor(Date.now() / intervalMs)) {
        setCopyStatus('The code has refreshed. Select Copy TOTP again.');
        return;
      }
      await navigator.clipboard.writeText(code);
      if (activeSettings.current === settings) setCopyStatus('TOTP copied.');
    } catch {
      if (activeSettings.current === settings) setCopyStatus('Could not copy TOTP.');
    }
  }

  return <>
    <PasswordField id="asset-totp-secret" label="TOTP key" value={secret} onChange={(value) => updateField('secret', value)} required disabled={disabled} />
    <details>
      <summary>Advanced settings</summary>
      <TextField id="asset-totp-period" label="TOTP expiry (seconds)" type="number" value={String(period ?? TOTP_DEFAULTS.period)}
        onChange={(value) => updateField('period', value)} disabled={disabled} />
      <SelectField id="asset-totp-digits" label="TOTP length" options={digits} value={String(length ?? TOTP_DEFAULTS.digits)}
        onChange={(value) => updateField('digits', value)} disabled={disabled} />
      <SelectField id="asset-totp-algorithm" label="Algorithm" options={algorithms} value={algorithm ?? TOTP_DEFAULTS.algorithm}
        onChange={(value) => updateField('algorithm', value)} disabled={disabled} />
      {algorithm === 'Custom' && <TextField id="asset-totp-custom" label="Custom algorithm" value={customAlgorithm ?? ''}
        onChange={(value) => updateField('customAlgorithm', value)} error={error?.message === 'totp_algorithm_invalid' ? validationError : undefined} disabled={disabled} />}
    </details>
    <section aria-label="Preview">
      <strong>Preview</strong>
      {currentPreview ? <p><code>{currentPreview.code}</code> <span role="timer">{currentPreview.remaining}s remaining</span></p>
        : <p>{validationError ?? 'Enter a valid TOTP key to preview.'}</p>}
      <button type="button" className="button-secondary" disabled={disabled || !currentPreview} onClick={copy}>Copy TOTP</button>
      {copyStatus && <p role="status">{copyStatus}</p>}
    </section>
  </>;
}
