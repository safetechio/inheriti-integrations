import { availabilityMessage } from '../../../messages.js';
import cardValidator from 'card-validator';
import { fieldMaxLength, fieldMaxLengths, TOTP_DEFAULTS, TOTP_MIN_PERIOD, TOTP_MAX_PERIOD, normalizeTotpAlgorithm, normalizeTotpSecret, normalizeTotpSettings } from '@safetech/inheriti-elements-core/browser';

export const blockchains = ['Bitcoin', 'Vechain', 'Ethereum', 'Optimism', 'BNB Chain', 'Polygon', 'Base', 'Solana', 'Tron', 'SUI', 'Arbitrum', 'Cardano', 'Injective', 'Avalanche', 'Axelar', 'Other'];
export const wallets = ['Comet Wallet', 'Venly', 'MetaMask', 'Keplr', 'Phantom Wallet', 'Coinbase Wallet', 'Binance Wallet', 'Trust Wallet', 'Atomic Wallet', 'Ledger', 'Trezor', 'Exodus', 'Enjin Wallet', 'BlockFi Wallet', 'VeWorld Wallet', 'BitPay Wallet', 'Solflare Wallet', 'Other'];

const emailPattern = /^(([^<>()\[\]\\.,;:\s@"]+(\.[^<>()\[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;

export { fieldMaxLength };
export const maxLengths = fieldMaxLengths;

export function fieldRequired(field) {
  return field === 'text' || field === 'words' || field === 'blockchain' || field === 'wallet';
}

export function validCard(value) {
  return cardValidator.number(value, { maxLength: 34 }).isValid;
}

export function totpSettings(fields) {
  const secret = normalizeTotpSecret(fields.secret || '');
  const period = wholeDecimalInput(fields.period ?? TOTP_DEFAULTS.period);
  const digits = wholeDecimalInput(fields.digits ?? TOTP_DEFAULTS.digits);
  const algorithm = normalizeTotpAlgorithm(fields.algorithm === 'Custom'
    ? fields.customAlgorithm || '' : fields.algorithm ?? TOTP_DEFAULTS.algorithm);
  const normalized = normalizeTotpSettings({ secret, period, digits, algorithm });
  if (normalized) return normalized;
  if (!secret) throw new Error('totp_secret_invalid');
  if (!Number.isInteger(period) || period < TOTP_MIN_PERIOD || period > TOTP_MAX_PERIOD) throw new Error('totp_period_invalid');
  if (digits !== 6 && digits !== 8) throw new Error('totp_digits_invalid');
  if (!algorithm) throw new Error('totp_algorithm_invalid');
  throw new Error('totp_secret_invalid');
}

function wholeDecimalInput(value) {
  return typeof value === 'string' && /^[0-9]+$/.test(value.trim()) ? Number(value) : value;
}

export function validateAssetForm(input, definition) {
  if (!definition) throw new Error('asset_type_required');
  if (!input.assetName?.trim()) throw new Error('asset_name_required');
  if (input.fields?.includeNotes && !input.fields.notes?.trim()) throw new Error('asset_notes_required');
  if (definition.category === 'MEDIA-FILES') return;
  const fields = input.fields || {};
  if (definition.id === 'TOTP') { totpSettings(fields); return; }
  for (const field of definition.fields) {
    const value = fields[field];
    if (fieldRequired(field) && (!value || Array.isArray(value) && value.length === 0)) throw new Error(`${field}_required`);
    const maxLength = fieldMaxLength(field, definition.id);
    if (maxLength && typeof value === 'string' && value.length > maxLength) throw new Error(`${field}_too_long`);
    if (field === 'email' && value && !emailPattern.test(value)) throw new Error('invalid_email');
    if (field === 'cardNumber' && value && !validCard(value)) throw new Error('invalid_card');
  }
  if (definition.id === 'SEED-PHRASE' && (!Array.isArray(fields.words) || fields.words.length > 24 || fields.words.some((word) => typeof word !== 'string' || !word.trim() || word.trim().length > 8))) throw new Error('invalid_seed_words');
  for (const field of ['blockchain', 'wallet']) {
    if (fields[field] === 'Other' && !fields[`custom${field[0].toUpperCase()}${field.slice(1)}`]?.trim()) throw new Error(`custom_${field}_required`);
  }
  const secretFields = definition.fields.filter((field) => field !== 'customBlockchain' && field !== 'customWallet');
  if (!secretFields.some((field) => {
    const value = fields[field];
    return Array.isArray(value) ? value.some((item) => item?.trim()) : typeof value === 'string' && value.length > 0;
  })) throw new Error('asset_secret_required');
}

export function assetFormError(error, messages) {
  const availability = availabilityMessage(error);
  if (availability) return availability;
  const code = error instanceof Error ? error.message : '';
  if (code === 'totp_secret_invalid') return 'Enter a valid Base32 key.';
  if (code === 'totp_period_invalid') return `Enter a whole number of seconds from ${TOTP_MIN_PERIOD} to ${TOTP_MAX_PERIOD}.`;
  if (code === 'totp_digits_invalid') return 'Choose 6 or 8 digits.';
  if (code === 'totp_algorithm_invalid') return 'Enter a supported algorithm: SHA-1, SHA-256 or SHA-512.';
  if (code === 'file_too_large') return messages.fileLimit;
  if (code === 'file_required') return 'Choose a file.';
  if (code === 'invalid_seed_words' || code === 'words_required') return messages.invalidAsset;
  if (code === 'invalid_email') return 'Enter a valid email address.';
  if (code === 'invalid_card') return 'Enter a valid card number.';
  if (code === 'asset_type_required') return 'Choose an asset type.';
  if (code === 'asset_name_required') return 'Enter an asset name.';
  if (code === 'asset_notes_required') return 'Enter notes or turn off Add notes.';
  if (code === 'asset_secret_required') return 'Fill in at least one asset field.';
  if (code.endsWith('_too_long')) return `This field is too long: ${messages.assetFields[code.slice(0, -9)] || code.slice(0, -9)}.`;
  if (code.endsWith('_required')) return `Fill in ${messages.assetFields[code.slice(0, -9)] || code.slice(0, -9)}.`;
  return null;
}
