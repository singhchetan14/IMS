import { queueCounts, syncQueue } from './queue';
import { api } from '../api';

/**
 * Before signing out, try to send waiting sales. If some are still on the device, warn: they
 * stay saved and sync the next time the same person signs in on this device.
 */
export async function okToSignOut(user: { tenantId: string; id: string } | null): Promise<boolean> {
  if (!user) return true;
  try {
    await syncQueue(api, { tenantId: user.tenantId, userId: user.id });
    const { queued, needsAttention } = await queueCounts(user.tenantId);
    const unsynced = queued + needsAttention;
    if (unsynced === 0) return true;
    return window.confirm(
      `${unsynced} sale(s) are not on the server yet. They stay saved on this device and are sent ` +
        'the next time you sign in here. Sign out anyway?',
    );
  } catch {
    return true;
  }
}
