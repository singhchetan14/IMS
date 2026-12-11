import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type AuditEvent, type AuditVerification } from '../api';
import { Empty, ErrorNote, Loading } from '../components/ui';
import { dateTimeBoth } from '../lib/dates';
import { useI18n } from '../lib/i18n';

/** Plain-language result of a verification, for the shop owner. */
export function verificationMessage(v: AuditVerification): string {
  if (v.brokenAtSeq !== undefined) {
    return `The log was altered at event #${v.brokenAtSeq}. Contact support.`;
  }
  const a = v.anchors;
  if (a?.status === 'mismatch') {
    return `The log no longer matches its saved checkpoint at event #${a.mismatchAtSeq}: it was rewritten or cut short. If you did not just restore a backup, contact support.`;
  }
  if (a?.status === 'invalid') {
    return 'The saved checkpoints were edited, so the log cannot be confirmed. Contact support.';
  }
  const base = `All ${v.checked} events check out. Nothing has been changed.`;
  if (a?.status === 'ok') {
    return `${base} Confirmed against ${a.checked} saved checkpoint${a.checked === 1 ? '' : 's'}.`;
  }
  if (a?.status === 'none') return `${base} The first checkpoint is saved within the hour.`;
  return base;
}

export function Audit() {
  const { lang } = useI18n();
  const events = useQuery({
    queryKey: ['audit'],
    queryFn: () => api.get<{ items: AuditEvent[] }>('/v1/audit/events?limit=200'),
  });
  const verify = useMutation({
    mutationFn: () => api.get<AuditVerification>('/v1/audit/verify'),
  });
  const items = [...(events.data?.items ?? [])].reverse();

  return (
    <section>
      <header className="page-head">
        <h1>Audit log</h1>
        <button
          type="button"
          className="btn"
          onClick={() => verify.mutate()}
          disabled={verify.isPending}
        >
          {verify.isPending ? 'Checking…' : 'Verify chain'}
        </button>
      </header>
      {verify.data && (
        <p className={verify.data.valid ? 'notice ok' : 'notice bad'} role="status">
          {verificationMessage(verify.data)}
        </p>
      )}
      <ErrorNote error={events.error ?? verify.error} />
      {events.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        <Empty>No events yet.</Empty>
      ) : (
        <ul className="list card">
          {items.map((e) => (
            <li key={e.id}>
              <span>
                <span className="muted small">#{e.seq}</span> {e.action}
                <span className="muted small"> · {e.entityType}</span>
              </span>
              <time className="muted small" dateTime={e.createdAt}>
                {dateTimeBoth(e.createdAt, lang)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
