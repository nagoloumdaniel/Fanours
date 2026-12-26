'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Input, Textarea } from '@fanours/ui';
import { useState } from 'react';
import { api } from '@/lib/api';
import { isValid, useRules, useSubmit } from '@/lib/forms';
import { EmailField } from '../auth/fields';
import { FormError } from '../auth/parts';

export function ContactForm() {
  const { locale, t } = useI18n();
  const rules = useRules();
  const form = useSubmit();
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState(false);
  const short = (value: string) => (value.trim().length < 3 ? t('contact.form.short') : undefined);
  const errors = { email: rules.email(email), subject: short(subject), message: short(message) };
  const shown = (error: string | undefined) => (checked && error ? { error } : {});
  const send = form.submit(async () => {
    await api('contact', { body: { email, subject, message, locale, website } });
    setSubject('');
    setMessage('');
    setChecked(false);
    setSent(true);
  });

  return (
    <section aria-labelledby="contact-form" className="flex max-w-xl flex-col gap-4">
      <h2 id="contact-form" className="m-0 text-xl">
        {t('contact.form.title')}
      </h2>
      <p className="m-0 text-muted">{t('contact.form.intro')}</p>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setChecked(true);
          setSent(false);
          if (isValid(errors)) send();
        }}
      >
        <FormError message={form.error} />
        <EmailField value={email} onChange={setEmail} {...shown(errors.email)} />
        <Input
          maxLength={150}
          label={t('contact.form.subject')}
          placeholder={t('contact.form.subject.placeholder')}
          value={subject}
          onChange={setSubject}
          {...shown(errors.subject)}
        />
        <Textarea
          rows={6}
          maxLength={2000}
          label={t('contact.form.message')}
          placeholder={t('contact.form.message.placeholder')}
          value={message}
          onChange={setMessage}
          {...shown(errors.message)}
        />
        {/* Piège à robots : hors écran, hors tabulation, ignoré des lecteurs d'écran. */}
        <input
          aria-hidden="true"
          tabIndex={-1}
          autoComplete="off"
          name="website"
          placeholder={t('contact.form.website')}
          className="hidden"
          value={website}
          onChange={(event) => setWebsite(event.target.value)}
        />
        <Button type="submit" className="self-start" disabled={form.pending}>
          {t('contact.form.send')}
        </Button>
        <p role="status" className="m-0 text-sm">
          {sent ? t('contact.form.sent') : ''}
        </p>
      </form>
    </section>
  );
}
