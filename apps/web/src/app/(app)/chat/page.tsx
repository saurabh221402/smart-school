'use client';

import { Badge, Button, Card, Dialog, EmptyState, Field, PageHeader, Select, Skeleton, Switch } from '@smartschool/ui';
import { MessagesSquare, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { QueryState } from '@/components/query-state';
import { scopeOf } from '@/lib/nav';
import { useAction, useScopedQuery } from '@/lib/query';
import { useShellContext } from '@/lib/use-context';

interface Thread { id: string; student: string; with: string; lastMessageAt: string | null; unread: number }

/** FR-COM-04 conversations: guardians start them about a child; teachers reply and can switch chat off. */
export default function ChatPage() {
  const t = useTranslations();
  const ctx = useShellContext().data;
  const family = scopeOf(ctx, 'messages.parent_teacher') === 'S';
  const q = useScopedQuery<Thread[]>(['chats'], '/chat', { refetchInterval: 30_000 });
  const [starting, setStarting] = useState(false);
  return (
    <>
      <PageHeader title={t('chat.title')} description={family ? t('chat.familyHint') : t('chat.teacherHint')} actions={family ? <Button onClick={() => setStarting(true)}><Plus />{t('chat.new')}</Button> : <ChatSwitch />} />
      {starting ? <StartDialog onClose={() => setStarting(false)} /> : null}
      <QueryState isLoading={q.isLoading} error={q.error} skeleton={<Skeleton className="h-64" />}>
        {q.data?.length === 0 ? <EmptyState icon={<MessagesSquare />} title={t('chat.empty')} /> : null}
        <Card className="divide-y divide-border">
          {q.data?.map((c) => (
            <Link key={c.id} href={`/chat/${c.id}`} className="flex items-center gap-3 p-4 hover:bg-surface-2">
              <span className="min-w-0 flex-1"><span className="block font-medium">{c.with}</span><span className="text-sm text-muted">{t('chat.about', { student: c.student })}</span></span>
              {c.lastMessageAt ? <span className="text-xs text-muted">{new Date(c.lastMessageAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}</span> : null}
              {c.unread ? <Badge tone="brand">{c.unread}</Badge> : null}
            </Link>
          ))}
        </Card>
      </QueryState>
    </>
  );
}

function ChatSwitch() {
  const t = useTranslations();
  const [on, setOn] = useState(true);
  const save = useAction((enabled: boolean) => ({ path: '/chat/preference', method: 'PUT', body: { enabled } }), { success: t('common.saved') });
  return <label className="flex items-center gap-2 text-sm"><Switch checked={on} onCheckedChange={(v) => { setOn(v); save.mutate(v); }} aria-label={t('chat.accepting')} />{t('chat.accepting')}</label>;
}

function StartDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const kids = useScopedQuery<{ data: Array<{ id: string; name: string }> }>(['students', 'mine'], '/students?limit=20');
  const [studentId, setStudentId] = useState<string | null>(null);
  const sid = studentId ?? kids.data?.data[0]?.id ?? null;
  const contacts = useScopedQuery<Array<{ membershipId: string; name: string; roles: string[]; chatEnabled: boolean }>>(['chat-contacts', sid], sid ? `/chat/contacts/${sid}` : null);
  const start = useAction((teacherMembershipId: string) => ({ path: '/chat', method: 'POST', body: { studentId: sid, teacherMembershipId } }), { onSuccess: (r) => router.push(`/chat/${(r as { id: string }).id}`) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={t('chat.new')} closeLabel={t('common.close')}>
      <div className="grid gap-3">
        {(kids.data?.data.length ?? 0) > 1 ? <Field label={t('nav.children')}><Select value={sid ?? ''} onChange={(e) => setStudentId(e.target.value)}>{kids.data!.data.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</Select></Field> : null}
        <QueryState isLoading={contacts.isLoading} error={contacts.error}>
          <ul className="divide-y divide-border">
            {contacts.data?.map((c) => (
              <li key={c.membershipId} className="flex items-center gap-3 py-2">
                <span className="flex-1"><span className="block font-medium">{c.name}</span><span className="text-xs text-muted">{c.roles.map((r) => (r === 'class_teacher' ? t('chat.classTeacher') : r)).join(', ')}</span></span>
                <Button size="sm" disabled={!c.chatEnabled} onClick={() => start.mutate(c.membershipId)}>{c.chatEnabled ? t('chat.message') : t('chat.off')}</Button>
              </li>
            ))}
          </ul>
        </QueryState>
      </div>
    </Dialog>
  );
}
