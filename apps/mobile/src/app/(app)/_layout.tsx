import { Redirect, Tabs } from 'expo-router';
import { Loading, Screen, colors } from '../../components/ui';
import { useI18n } from '../../lib/I18nProvider';
import { useSession } from '../../lib/session';

/** Everything behind sign-in. Five tabs, the most-used first, each big enough for a thumb. */
export default function AppLayout() {
  const { status } = useSession();
  const { t } = useI18n();
  if (status === 'loading') {
    return (
      <Screen top>
        <Loading />
      </Screen>
    );
  }
  if (status !== 'signedIn') return <Redirect href="/sign-in" />;
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        tabBarLabelStyle: { fontSize: 13 },
        tabBarStyle: { minHeight: 56 },
        tabBarIcon: () => null,
        tabBarIconStyle: { display: 'none' },
      }}
    >
      <Tabs.Screen
        name="home"
        options={{ title: t('nav.home'), tabBarAccessibilityLabel: t('nav.home') }}
      />
      <Tabs.Screen
        name="scan"
        options={{ title: t('mobile.tab.scan'), tabBarAccessibilityLabel: t('mobile.tab.scan') }}
      />
      <Tabs.Screen
        name="receive"
        options={{
          title: t('mobile.tab.receive'),
          tabBarAccessibilityLabel: t('mobile.tab.receive'),
        }}
      />
      <Tabs.Screen
        name="counts"
        options={{
          title: t('nav.counts'),
          headerShown: false,
          tabBarAccessibilityLabel: t('nav.counts'),
        }}
      />
      <Tabs.Screen
        name="low-stock"
        options={{
          title: t('mobile.tab.lowStock'),
          tabBarAccessibilityLabel: t('mobile.tab.lowStock'),
        }}
      />
      <Tabs.Screen name="snap" options={{ title: t('mobile.snap.title'), href: null }} />
    </Tabs>
  );
}
