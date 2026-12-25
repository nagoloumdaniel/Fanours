'use client';

import { useI18n } from '@fanours/i18n';
import { Input, Select } from '@fanours/ui';
import { useCountries } from '@/lib/countries';
import type { Address } from '@/lib/shop-types';

// Champ, longueur maximale, obligatoire, autocomplétion.
const FIELDS = [
  ['recipient', 120, true, 'name'],
  ['company', 120, false, 'organization'],
  ['line1', 200, true, 'address-line1'],
  ['line2', 200, false, 'address-line2'],
  ['postalCode', 20, false, 'postal-code'],
  ['city', 100, true, 'address-level2'],
  ['region', 100, false, 'address-level1'],
  ['phone', 30, true, 'tel'],
] as const;

export type AddressDraft = Record<(typeof FIELDS)[number][0] | 'country', string>;
export type AddressErrors = Partial<Record<keyof AddressDraft, string>>;

export const emptyAddress: AddressDraft = {
  recipient: '',
  company: '',
  line1: '',
  line2: '',
  postalCode: '',
  city: '',
  region: '',
  country: '',
  phone: '',
};

export const draftOf = (address: Address): AddressDraft => ({
  recipient: address.recipient,
  company: address.company ?? '',
  line1: address.line1,
  line2: address.line2 ?? '',
  postalCode: address.postalCode ?? '',
  city: address.city,
  region: address.region ?? '',
  country: address.country,
  phone: address.phone,
});

/** Forme attendue par l'API : un champ facultatif vide vaut `null`. */
export const addressOf = (draft: AddressDraft): Address => ({
  recipient: draft.recipient.trim(),
  company: draft.company.trim() || null,
  line1: draft.line1.trim(),
  line2: draft.line2.trim() || null,
  postalCode: draft.postalCode.trim() || null,
  city: draft.city.trim(),
  region: draft.region.trim() || null,
  country: draft.country,
  phone: draft.phone.trim(),
});

export function useAddressRules() {
  const { t } = useI18n();
  return (draft: AddressDraft): AddressErrors => {
    const errors: AddressErrors = {};
    for (const [name, , required] of FIELDS) {
      if (required && !draft[name].trim()) errors[name] = t('auth.field.required');
    }
    if (!draft.country) errors.country = t('auth.field.required');
    if (draft.phone.trim() && !/^\+?[0-9 ().-]{6,30}$/.test(draft.phone.trim())) {
      errors.phone = t('address.phone.invalid');
    }
    return errors;
  };
}

export function AddressFields({
  legend,
  value,
  onChange,
  errors,
}: {
  readonly legend: string;
  readonly value: AddressDraft;
  readonly onChange: (next: AddressDraft) => void;
  readonly errors: AddressErrors;
}) {
  const { t } = useI18n();
  const { options } = useCountries();
  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0 sm:grid-cols-2">
      <legend className="mb-3 p-0 font-heading text-lg font-bold">{legend}</legend>
      <div className="sm:col-span-2">
        <Select
          emptyLabel={t('common.noOptions')}
          label={t('address.country')}
          placeholder={t('import.country.placeholder')}
          value={value.country}
          onChange={(country) => onChange({ ...value, country })}
          options={options}
          {...(errors.country ? { error: errors.country } : {})}
        />
      </div>
      {FIELDS.map(([name, maxLength, required, autoComplete]) => (
        <div key={name} className={name === 'line1' || name === 'line2' ? 'sm:col-span-2' : ''}>
          <Input
            name={name}
            maxLength={maxLength}
            required={required}
            autoComplete={autoComplete}
            {...(name === 'phone' ? { type: 'tel', inputMode: 'tel' as const } : {})}
            label={t(`address.${name}`)}
            placeholder={t(`address.${name}.placeholder`)}
            value={value[name]}
            onChange={(next) => onChange({ ...value, [name]: next })}
            {...(errors[name] ? { error: errors[name] } : {})}
          />
        </div>
      ))}
    </fieldset>
  );
}

export function AddressLines({ address }: { readonly address: Address }) {
  const { name } = useCountries();
  const lines = [
    address.recipient,
    address.company,
    address.line1,
    address.line2,
    [address.postalCode, address.city].filter(Boolean).join(' '),
    address.region,
    name(address.country),
    address.phone,
  ].filter(Boolean);
  return (
    <p className="m-0 text-sm break-words">
      {lines.map((line, i) => (
        <span key={i} className="block">
          {line}
        </span>
      ))}
    </p>
  );
}
