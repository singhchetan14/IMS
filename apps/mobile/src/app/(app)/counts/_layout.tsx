import { Stack } from 'expo-router';
import { useI18n } from '../../../lib/I18nProvider';

export default function CountsLayout() {
  const { t } = useI18n();
  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: t('nav.counts') }} />
      <Stack.Screen name="[id]" options={{ title: t('nav.counts') }} />
    </Stack>
  );
}
