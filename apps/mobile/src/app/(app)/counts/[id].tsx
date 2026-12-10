import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { BarcodeScanner } from '../../../components/BarcodeScanner';
import {
  Button,
  Card,
  ErrorText,
  Loading,
  Muted,
  Screen,
  Title,
  styles,
} from '../../../components/ui';
import { ApiError, errorMessage } from '../../../lib/api';
import { useI18n } from '../../../lib/I18nProvider';
import { countedLines } from '../../../lib/counts';
import { variantLabel } from '../../../lib/receive';
import { useApi, useSession } from '../../../lib/session';
import type { StockCount } from '../../../lib/types';

/** Count one shelf: every scan adds one pair. Expected quantities stay hidden in blind counts. */
export default function CountDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const { can } = useSession();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const key = ['count', id];

  const count = useQuery({
    queryKey: key,
    queryFn: () => api.get<StockCount>(`/v1/counts/${encodeURIComponent(id)}`),
    enabled: Boolean(id),
  });

  const record = useMutation({
    mutationFn: (code: string) =>
      api.post<StockCount>(`/v1/counts/${encodeURIComponent(id)}/lines`, {
        code,
        quantity: 1,
        mode: 'add',
      }),
    onSuccess: () => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (err) =>
      setError(
        err instanceof ApiError && err.status === 404
          ? t('mobile.scan.notFound')
          : errorMessage(err),
      ),
  });

  const submit = useMutation({
    mutationFn: () => api.post(`/v1/counts/${encodeURIComponent(id)}/submit`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ['counts'] });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const c = count.data;
  if (count.isLoading) {
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  }
  if (!c) {
    return (
      <Screen>
        <ErrorText message={errorMessage(count.error)} />
      </Screen>
    );
  }
  const counting = c.status === 'counting';

  return (
    <Screen>
      <Title>{c.number}</Title>
      <Muted>
        {c.summary.counted}/{c.summary.lines} {t('mobile.counts.counted')}
      </Muted>
      {counting && can('counts:count') ? (
        <BarcodeScanner onCode={(code) => record.mutate(code)} paused={record.isPending} />
      ) : null}
      <ErrorText message={error} />
      <Card>
        {countedLines(c.lines).map((l) => (
          <View key={l.id} style={styles.row} accessible>
            <Text style={{ flex: 1, fontSize: 16 }}>{variantLabel(l.variant)}</Text>
            <Text style={{ fontSize: 16, fontWeight: '600' }}>
              {l.countedQuantity}
              {c.showsExpected && l.expectedQuantity !== null ? ` / ${l.expectedQuantity}` : ''}
            </Text>
          </View>
        ))}
      </Card>
      {counting && can('counts:count') ? (
        <Button
          label={t('mobile.counts.finish')}
          busy={submit.isPending}
          onPress={() => submit.mutate()}
        />
      ) : null}
    </Screen>
  );
}
