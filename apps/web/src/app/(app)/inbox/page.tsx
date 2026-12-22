'use client';

import { EmptyState, PageHeader } from '@smartschool/ui';
import { Inbox } from 'lucide-react';
import { useTranslations } from 'next-intl';

/** Action inbox (FR-DSH-02). Items arrive as modules ship (leave, concessions, approvals). */
export default function InboxPage() {
  const t = useTranslations();
  return (
    <>
      <PageHeader title={t('inbox.title')} />
      <EmptyState icon={<Inbox />} title={t('inbox.empty')} />
    </>
  );
}
