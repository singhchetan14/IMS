import { useQuery } from '@tanstack/react-query';
import { Text, View } from 'react-native';
import { Card, ErrorText, Loading, Muted, Screen, styles } from '../../components/ui';
import { errorMessage, qs } from '../../lib/api';
import { useI18n } from '../../lib/I18nProvider';
import { variantLabel } from '../../lib/receive';
import { useApi, useSession } from '../../lib/session';
import type { Location, LowStockItem } from '../../lib/types';

/** Items at or below their reorder point. Ordering them stays in the web app's Reorder page. */
export default function LowStock() {
  const api = useApi();
  const { can } = useSession();
  const { t } = useI18n();
  const allowed = can('replenishment:read') && can('inventory:read');
  const low = useQuery({
    queryKey: ['low-stock'],
    queryFn: () =>
      api.get<{ items: LowStockItem[] }>(`/v1/replenishment/low-stock${qs({ limit: 200 })}`),
    enabled: allowed,
  });
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const locationName = (id: string) => locations.data?.items.find((l) => l.id === id)?.name ?? '';

  if (!allowed) {
    return (
      <Screen>
        <Muted>Your role cannot see reorder suggestions.</Muted>
      </Screen>
    );
  }
  return (
    <Screen>
      {low.isLoading && <Loading />}
      {low.error ? <ErrorText message={errorMessage(low.error)} /> : null}
      {low.data && low.data.items.length === 0 && <Muted>{t('mobile.home.nothingLow')}</Muted>}
      {low.data?.items.map((i) => (
        <Card key={`${i.variantId}:${i.locationId}`}>
          <Text style={styles.label}>{variantLabel(i.variant)}</Text>
          <View style={styles.row}>
            <Muted>{locationName(i.locationId)}</Muted>
            <Text style={styles.badgeWarn}>
              {i.available} {t('mobile.lowStock.left')}
              {i.onOrder ? ` · ${i.onOrder} ${t('mobile.lowStock.onOrder')}` : ''}
            </Text>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
