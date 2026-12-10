import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { Card, ErrorText, Loading, Muted, Screen, styles } from '../../../components/ui';
import { errorMessage, qs } from '../../../lib/api';
import { useI18n } from '../../../lib/I18nProvider';
import { openForCounting } from '../../../lib/counts';
import { useApi } from '../../../lib/session';
import type { CountSummary, Location } from '../../../lib/types';

/** Counts that are open for counting. Creating and posting counts stays in the web app. */
export default function CountList() {
  const api = useApi();
  const { t } = useI18n();
  const router = useRouter();
  const counts = useQuery({
    queryKey: ['counts'],
    queryFn: () => api.get<{ items: CountSummary[] }>(`/v1/counts${qs({ limit: 100 })}`),
  });
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const open = openForCounting(counts.data?.items ?? []);
  const locationName = (id: string) => locations.data?.items.find((l) => l.id === id)?.name ?? '';

  return (
    <Screen>
      {counts.isLoading && <Loading />}
      {counts.error ? <ErrorText message={errorMessage(counts.error)} /> : null}
      {counts.data && open.length === 0 && <Muted>{t('mobile.counts.empty')}</Muted>}
      {open.map((c) => (
        <Pressable
          key={c.id}
          accessibilityRole="button"
          accessibilityLabel={`${c.number}, ${locationName(c.locationId)}`}
          onPress={() => router.push({ pathname: '/counts/[id]', params: { id: c.id } })}
        >
          <Card>
            <Text style={styles.label}>{c.number}</Text>
            <Muted>
              {locationName(c.locationId)}
              {c.blind ? ' · blind' : ''}
            </Muted>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
