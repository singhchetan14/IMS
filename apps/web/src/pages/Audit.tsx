import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type AuditEvent, type AuditVerification } from '../api';
import { Empty, ErrorNote, Loading } from '../components/ui';
import { dateTimeBoth } from '../lib/dates';
import { useI18n } from '../lib/i18n';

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
          {verify.data.valid
            ? `All ${verify.data.checked} events check out. Nothing has been changed.`
            : `The log was altered at event #${verify.data.brokenAtSeq}. Contact support.`}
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
