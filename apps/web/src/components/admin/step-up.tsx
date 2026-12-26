'use client';

import { useI18n } from '@fanours/i18n';
import { Button, Dialog } from '@fanours/ui';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, STEP_UP_EVENT } from '@/lib/api';
import { CodeField } from '../auth/fields';
import { useStaff } from './context';

/** Second facteur à nouveau : la session tourne, la page est rechargée. */
export function StepUp() {
  const { t } = useI18n();
  const { csrfToken } = useStaff();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(STEP_UP_EVENT, show);
    return () => window.removeEventListener(STEP_UP_EVENT, show);
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      await api('mfa/elevate', { body: { code }, csrf: csrfToken });
      window.location.reload();
    } catch {
      setFailed(true);
      setCode('');
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        iconStart={<ShieldCheck className="size-4" />}
        onClick={() => setOpen(true)}
      >
        {t('bo.stepUp.open')}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={t('bo.stepUp.title')}
        description={t('bo.stepUp.description')}
        closeLabel={t('common.close')}
      >
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          <CodeField
            label={t('mfa.code.label')}
            value={code}
            onChange={setCode}
            {...(failed ? { error: t('bo.stepUp.failed') } : {})}
          />
          <Button type="submit" variant="primary" loading={busy} disabled={code.length < 6}>
            {t('bo.stepUp.confirm')}
          </Button>
        </form>
      </Dialog>
    </>
  );
}
