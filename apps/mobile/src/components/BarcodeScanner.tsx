import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useI18n } from '../lib/I18nProvider';
import { createScanGate, normalizeCode } from '../lib/scan';
import { Button, Field, Muted } from './ui';

/** Shoe boxes carry EAN-13 or UPC-A; IMS-printed labels are EAN-13 or Code 128 SKUs. */
const BARCODE_TYPES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39'];

/**
 * Camera barcode scanning with a typed fallback (for damaged labels, emulators and people who
 * cannot use the camera). Calls `onCode` once per distinct scan.
 */
export function BarcodeScanner({
  onCode,
  paused,
}: {
  onCode: (code: string) => void;
  paused?: boolean;
}) {
  const { t } = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const [typed, setTyped] = useState('');
  const gate = useMemo(() => createScanGate(), []);

  const submitTyped = () => {
    const code = normalizeCode(typed);
    if (code) {
      setTyped('');
      onCode(code);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      {permission?.granted ? (
        <View style={s.cameraBox} accessible accessibilityLabel={t('mobile.tab.scan')}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: BARCODE_TYPES }}
            onBarcodeScanned={
              paused
                ? undefined
                : (result) => {
                    const code = normalizeCode(result.data);
                    if (code && gate(code)) onCode(code);
                  }
            }
          />
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <Muted>{t('mobile.scan.permission')}</Muted>
          <Button label={t('mobile.scan.allow')} onPress={() => void requestPermission()} />
        </View>
      )}
      <Field
        label={t('mobile.scan.typeCode')}
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="characters"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={submitTyped}
      />
      <Button label={t('mobile.scan.find')} variant="secondary" onPress={submitTyped} />
    </View>
  );
}

const s = StyleSheet.create({
  cameraBox: { height: 240, borderRadius: 12, overflow: 'hidden', backgroundColor: '#000' },
});
