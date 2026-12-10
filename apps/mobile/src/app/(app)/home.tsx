import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import {
  Button,
  Card,
  ErrorText,
  Loading,
  Muted,
  Screen,
  Title,
  styles,
} from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useI18n } from '../../lib/I18nProvider';
import { formatMoney } from '../../lib/money';
import { variantLabel } from '../../lib/receive';
import { useApi, useSession } from '../../lib/session';
import type { OwnerDashboard } from '../../lib/types';

export default function Home() {
  const api = useApi();
  const { user, can, signOut } = useSession();
  const { t } = useI18n();
  const router = useRouter();
  const dashboard = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<OwnerDashboard>('/v1/dashboard/today'),
    enabled: can('inventory:read'),
    refetchInterval: 60_000,
  });
  const d = dashboard.data;

  return (
    <Screen>
      <Title>{user?.name.split(' ')[0] ?? ''}</Title>
      {dashboard.error ? <ErrorText message={errorMessage(dashboard.error)} /> : null}
      {dashboard.isLoading && <Loading />}
      {d && (
        <>
          {d.sales && (
            <Card>
              <Text style={styles.bigNumber}>{formatMoney(d.sales.totalMinor)}</Text>
              <Muted>
                {t('mobile.home.salesToday')} · {d.sales.count}
              </Muted>
            </Card>
          )}
          <Card>
            <Text style={styles.bigNumber}>{d.lowStock.count}</Text>
            <Muted>{t('mobile.tab.lowStock')}</Muted>
            {d.lowStock.items.length === 0 ? (
              <Muted>{t('mobile.home.nothingLow')}</Muted>
            ) : (
              d.lowStock.items.slice(0, 5).map((i) => (
                <View key={`${i.variantId}:${i.locationId}`} style={styles.row}>
                  <Text style={{ flex: 1, fontSize: 16 }}>{variantLabel(i.variant)}</Text>
                  <Text style={styles.badgeWarn}>
                    {i.available} {t('mobile.lowStock.left')}
                  </Text>
                </View>
              ))
            )}
            <Button
              label={t('mobile.tab.lowStock')}
              variant="secondary"
              onPress={() => router.push('/low-stock')}
            />
          </Card>
          {d.purchaseOrdersDue && (
            <Card>
              <Text style={styles.bigNumber}>{d.purchaseOrdersDue.count}</Text>
              <Muted>{t('mobile.home.deliveriesDue')}</Muted>
            </Card>
          )}
        </>
      )}
      <Button
        label={t('mobile.snap.title')}
        variant="secondary"
        onPress={() => router.push('/snap')}
      />
      <Button label={t('action.signOut')} variant="secondary" onPress={() => void signOut()} />
    </Screen>
  );
}
