import * as SecureStore from 'expo-secure-store';

/**
 * The only things the app keeps on the phone between launches: the shop ID and email of the
 * last sign-in, so staff do not retype them. Passwords, codes and session tokens are never
 * stored by the app (sessions live in the platform's HttpOnly cookie store). Secure Store is
 * the Keychain on iOS and the Keystore-backed store on Android.
 */
const KEY = 'ims.signin';

export interface Remembered {
  tenantSlug: string;
  email: string;
}

export async function loadRemembered(): Promise<Remembered | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Remembered>;
    return typeof v.tenantSlug === 'string' && typeof v.email === 'string'
      ? { tenantSlug: v.tenantSlug, email: v.email }
      : null;
  } catch {
    return null;
  }
}

export async function saveRemembered(value: Remembered): Promise<void> {
  try {
    await SecureStore.setItemAsync(
      KEY,
      JSON.stringify({ tenantSlug: value.tenantSlug, email: value.email }),
      { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
    );
  } catch {
    // Remembering is a convenience; failing to store is not an error for the person.
  }
}
