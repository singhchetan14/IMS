import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Image } from 'react-native';
import { Button, ErrorText, Muted, Screen, Title } from '../../components/ui';
import { useI18n } from '../../lib/I18nProvider';

/**
 * Snap to add (scaffold). Takes a photo of a new shoe box and shows it. The photo stays on the
 * phone: nothing is uploaded yet. Next step (tracked in the roadmap): read the box label and
 * prefill a new product in the web app's product form.
 */
export default function Snap() {
  const { t } = useI18n();
  const [uri, setUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const take = async () => {
    setError(null);
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setError(t('mobile.scan.permission'));
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.6, exif: false });
    if (!result.canceled && result.assets[0]) setUri(result.assets[0].uri);
  };

  return (
    <Screen>
      <Title>{t('mobile.snap.title')}</Title>
      <Muted>{t('mobile.snap.soon')}</Muted>
      <Button label={t('mobile.snap.take')} onPress={() => void take()} />
      <ErrorText message={error} />
      {uri ? (
        <Image
          source={{ uri }}
          style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 12 }}
          accessibilityLabel={t('mobile.snap.title')}
        />
      ) : null}
    </Screen>
  );
}
