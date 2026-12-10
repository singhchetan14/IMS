import { loginSchema, mfaVerifySchema } from '@ims/shared';
import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { Button, ErrorText, Field, Screen, Title, colors, TOUCH } from '../components/ui';
import { errorMessage } from '../lib/api';
import { apiConfig } from '../lib/env';
import { useI18n } from '../lib/I18nProvider';
import { loadRemembered } from '../lib/remembered';
import { useSession } from '../lib/session';

export default function SignIn() {
  const { status, signIn, verifyMfa } = useSession();
  const { t, lang, setLang } = useI18n();
  const [tenantSlug, setTenantSlug] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(apiConfig.error);

  useEffect(() => {
    void loadRemembered().then((r) => {
      if (r) {
        setTenantSlug(r.tenantSlug);
        setEmail(r.email);
      }
    });
  }, []);

  if (status === 'signedIn') return <Redirect href="/home" />;

  const submit = async () => {
    setError(null);
    const parsed = loginSchema.safeParse({
      tenantSlug: tenantSlug.trim().toLowerCase(),
      email,
      password,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the details and try again.');
      return;
    }
    setBusy(true);
    try {
      await signIn(parsed.data);
      setPassword('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitMfa = async () => {
    setError(null);
    const parsed = mfaVerifySchema.safeParse(
      useRecovery ? { recoveryCode: code } : { code: code.trim() },
    );
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the code and try again.');
      return;
    }
    setBusy(true);
    try {
      await verifyMfa(parsed.data);
      setCode('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen top>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('lang.label')}
        onPress={() => setLang(lang === 'en' ? 'ne' : 'en')}
        style={{ minHeight: TOUCH, justifyContent: 'center', alignSelf: 'flex-end' }}
      >
        <Text style={{ color: colors.primary, fontSize: 16 }}>
          {lang === 'en' ? 'नेपाली' : 'English'}
        </Text>
      </Pressable>
      {status === 'mfa' ? (
        <>
          <Title>{t('mobile.mfa.title')}</Title>
          <Field
            label={useRecovery ? t('mobile.mfa.recovery') : t('mobile.mfa.code')}
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            autoCorrect={false}
            keyboardType={useRecovery ? 'default' : 'number-pad'}
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            onSubmitEditing={() => void submitMfa()}
          />
          <ErrorText message={error} />
          <Button label={t('mobile.mfa.submit')} busy={busy} onPress={() => void submitMfa()} />
          <Button
            label={useRecovery ? t('mobile.mfa.code') : t('mobile.mfa.useRecovery')}
            variant="secondary"
            onPress={() => {
              setUseRecovery(!useRecovery);
              setCode('');
            }}
          />
        </>
      ) : (
        <>
          <Title>{t('mobile.signIn.title')}</Title>
          <Field
            label={t('mobile.signIn.shop')}
            value={tenantSlug}
            onChangeText={setTenantSlug}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Field
            label={t('mobile.signIn.email')}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            autoComplete="email"
          />
          <Field
            label={t('mobile.signIn.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            textContentType="password"
            autoComplete="current-password"
            onSubmitEditing={() => void submit()}
          />
          <ErrorText message={error} />
          <Button
            label={t('mobile.signIn.submit')}
            busy={busy}
            disabled={!apiConfig.url || status === 'loading'}
            onPress={() => void submit()}
          />
        </>
      )}
    </Screen>
  );
}
