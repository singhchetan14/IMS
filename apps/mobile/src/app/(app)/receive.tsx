import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { BarcodeScanner } from '../../components/BarcodeScanner';
import { Button, Card, ErrorText, Muted, Screen, TOUCH, colors, styles } from '../../components/ui';
import { ApiError, errorMessage } from '../../lib/api';
import { newIdempotencyKey } from '../../lib/env';
import { useI18n } from '../../lib/I18nProvider';
import {
  addItem,
  saveLines,
  setQuantity,
  totalUnits,
  variantLabel,
  type ReceiveLine,
} from '../../lib/receive';
import { useApi, useSession } from '../../lib/session';
import type { Location, VariantSummary } from '../../lib/types';

/** Receive a delivery: pick where it goes, scan each box, save. One stock movement per item. */
export default function Receive() {
  const api = useApi();
  const { can } = useSession();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [locationId, setLocationId] = useState<string | null>(null);
  const [lines, setLines] = useState<ReceiveLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
  });
  const usable = locations.data?.items.filter((l) => l.type !== 'in_transit') ?? [];
  const target = locationId ?? (usable.length === 1 ? usable[0]!.id : null);

  if (!can('inventory:receive')) {
    return (
      <Screen>
        <Muted>Your role cannot receive stock.</Muted>
      </Screen>
    );
  }

  const onCode = async (code: string) => {
    setError(null);
    setNotice(null);
    try {
      const r = await api.get<{ variant: VariantSummary }>(
        `/v1/catalog/lookup/${encodeURIComponent(code)}`,
      );
      setLines((cur) => addItem(cur, r.variant, newIdempotencyKey));
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? t('mobile.scan.notFound')
          : errorMessage(err),
      );
    }
  };

  const save = async () => {
    if (!target) return;
    setSaving(true);
    setError(null);
    const result = await saveLines(lines, target, (body, key) =>
      api.post('/v1/inventory/movements', body, { idempotencyKey: key }),
    );
    setLines(result.remaining);
    setSaving(false);
    void queryClient.invalidateQueries({ queryKey: ['balances'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    if (result.error) setError(errorMessage(result.error));
    else setNotice(`${t('mobile.receive.saved')} (${result.saved})`);
  };

  return (
    <Screen>
      <Text style={styles.label}>{t('mobile.receive.location')}</Text>
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
        accessibilityRole="radiogroup"
      >
        {usable.map((l) => {
          const selected = l.id === target;
          return (
            <Pressable
              key={l.id}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={l.name}
              onPress={() => setLocationId(l.id)}
              style={{
                minHeight: TOUCH,
                paddingHorizontal: 16,
                borderRadius: 24,
                justifyContent: 'center',
                borderWidth: 1,
                borderColor: colors.primary,
                backgroundColor: selected ? colors.primary : colors.card,
              }}
            >
              <Text style={{ color: selected ? colors.onPrimary : colors.primary, fontSize: 16 }}>
                {l.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {locations.error ? <ErrorText message={errorMessage(locations.error)} /> : null}

      <BarcodeScanner onCode={(c) => void onCode(c)} paused={saving} />
      <ErrorText message={error} />
      {notice ? <Text style={{ color: colors.primary, fontSize: 16 }}>{notice}</Text> : null}

      <Card>
        {lines.length === 0 ? (
          <Muted>{t('mobile.receive.empty')}</Muted>
        ) : (
          lines.map((l) => (
            <View key={l.variant.id} style={styles.row}>
              <Text style={{ flex: 1, fontSize: 16 }}>{variantLabel(l.variant)}</Text>
              <TextInput
                accessibilityLabel={`${variantLabel(l.variant)} quantity`}
                keyboardType="number-pad"
                value={String(l.quantity)}
                onChangeText={(v) => {
                  // Clearing the box to type a new number must not drop the line; typing 0 does.
                  const digits = v.replace(/\D/g, '');
                  if (digits)
                    setLines((cur) =>
                      setQuantity(cur, l.variant.id, Number(digits), newIdempotencyKey),
                    );
                }}
                style={[styles.input, { width: 80, textAlign: 'center' }]}
              />
            </View>
          ))
        )}
      </Card>
      <Button
        label={`${t('mobile.receive.save')}${lines.length ? ` (${totalUnits(lines)})` : ''}`}
        disabled={!target || lines.length === 0}
        busy={saving}
        onPress={() => void save()}
      />
    </Screen>
  );
}
