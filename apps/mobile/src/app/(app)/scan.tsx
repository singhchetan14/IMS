import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { BarcodeScanner } from '../../components/BarcodeScanner';
import { Button, Card, ErrorText, Loading, Muted, Screen, styles } from '../../components/ui';
import { ApiError, errorMessage, qs } from '../../lib/api';
import { useI18n } from '../../lib/I18nProvider';
import { variantLabel } from '../../lib/receive';
import { useApi } from '../../lib/session';
import type { BalanceRow, Location, VariantSummary } from '../../lib/types';

/** Scan a box to see what it is and how many are in each location. */
export default function Scan() {
  const api = useApi();
  const { t } = useI18n();
  const [code, setCode] = useState<string | null>(null);

  const lookup = useQuery({
    queryKey: ['lookup', code],
    queryFn: () =>
      api.get<{ variant: VariantSummary }>(`/v1/catalog/lookup/${encodeURIComponent(code ?? '')}`),
    enabled: code !== null,
    retry: false,
  });
  const variant = lookup.data?.variant;
  const balances = useQuery({
    queryKey: ['balances', variant?.id],
    queryFn: () =>
      api.get<{ items: BalanceRow[] }>(`/v1/inventory/balances${qs({ variantId: variant?.id })}`),
    enabled: Boolean(variant),
  });
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const locationName = (id: string) => locations.data?.items.find((l) => l.id === id)?.name ?? '';
  const notFound = lookup.error instanceof ApiError && lookup.error.status === 404;

  return (
    <Screen>
      {code === null ? (
        <BarcodeScanner onCode={setCode} />
      ) : (
        <>
          {lookup.isLoading && <Loading />}
          {notFound ? (
            <ErrorText message={t('mobile.scan.notFound')} />
          ) : lookup.error ? (
            <ErrorText message={errorMessage(lookup.error)} />
          ) : null}
          {variant && (
            <Card>
              <Text style={{ fontSize: 20, fontWeight: '700' }} accessibilityRole="header">
                {variantLabel(variant)}
              </Text>
              <Muted>{variant.sku}</Muted>
              {balances.isLoading && <Loading />}
              {balances.data?.items.map((b) => (
                <View key={b.locationId} style={styles.row} accessible>
                  <Text style={{ flex: 1, fontSize: 16 }}>{locationName(b.locationId)}</Text>
                  <Text style={{ fontSize: 16, fontWeight: '600' }}>
                    {b.available} {t('mobile.stock.available')}
                  </Text>
                </View>
              ))}
              {balances.error ? <ErrorText message={errorMessage(balances.error)} /> : null}
            </Card>
          )}
          <Button label={t('mobile.scan.again')} onPress={() => setCode(null)} />
        </>
      )}
    </Screen>
  );
}
