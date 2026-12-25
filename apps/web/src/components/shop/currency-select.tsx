'use client';

import { useI18n } from '@fanours/i18n';
import { Select } from '@fanours/ui';
import { DISPLAY_CURRENCIES } from '@/lib/shop';

export function CurrencySelect({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (currency: string) => void;
}) {
  const { locale, t } = useI18n();
  const names = new Intl.DisplayNames(locale, { type: 'currency' });
  return (
    <Select
      emptyLabel={t('common.noOptions')}
      label={t('currency.display.label')}
      placeholder={t('currency.display.placeholder')}
      value={value}
      onChange={onChange}
      options={DISPLAY_CURRENCIES.map((code) => ({
        value: code,
        label: `${code} · ${names.of(code) ?? code}`,
      }))}
    />
  );
}
