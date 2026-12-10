import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../common/errors';
import { ENV, type Env } from '../../config/env';

let commonPasswords: Set<string> | undefined;

/** Loads the bundled list of the 10,000 most common passwords once per process. */
export function loadCommonPasswords(): Set<string> {
  if (!commonPasswords) {
    const file = path.resolve(__dirname, 'data/common-passwords.txt');
    commonPasswords = new Set(
      readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .filter((line) => line && !line.startsWith('#'))
        .map((line) => line.trim().toLowerCase()),
    );
  }
  return commonPasswords;
}

export interface PasswordContext {
  email: string;
  tenantSlug: string;
}

/**
 * Rejects weak passwords beyond the length rule (ASVS 5.0 V6.2): passwords from a bundled
 * common-password list, passwords equal to the email or shop ID, and optionally passwords
 * found in known breaches (Have I Been Pwned range API, k-anonymity: only the first five
 * characters of the SHA-1 hash leave the server). The breach check is off by default,
 * because self-hosted servers may have no internet, and it fails open when offline.
 */
@Injectable()
export class PasswordPolicyService {
  private readonly logger = new Logger(PasswordPolicyService.name);

  constructor(@Inject(ENV) private readonly env: Env) {}

  async assertAcceptable(password: string, ctx: PasswordContext): Promise<void> {
    const problem = this.localProblem(password, ctx) ?? (await this.breachProblem(password));
    if (problem) {
      throw new AppError('VALIDATION_FAILED', problem, 400, [
        { path: 'password', message: problem },
      ]);
    }
  }

  localProblem(password: string, ctx: PasswordContext): string | null {
    const normalised = password.trim().toLowerCase();
    if (loadCommonPasswords().has(normalised)) {
      return 'This password is too common. Choose a longer phrase that is unique to you.';
    }
    const email = ctx.email.trim().toLowerCase();
    const forbidden = [email, email.split('@')[0] ?? '', ctx.tenantSlug.trim().toLowerCase()];
    if (forbidden.some((value) => value && normalised === value)) {
      return 'The password cannot be the same as your email or shop ID.';
    }
    return null;
  }

  private async breachProblem(password: string): Promise<string | null> {
    if (!this.env.PASSWORD_BREACH_API) return null;
    const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    try {
      const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'ims-password-check' },
        signal: AbortSignal.timeout(2_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.text();
      const found = body.split(/\r?\n/).some((line) => {
        const [hashSuffix, count] = line.trim().split(':');
        return hashSuffix === suffix && Number(count) > 0;
      });
      return found ? 'This password has appeared in a data breach. Choose a different one.' : null;
    } catch (err) {
      this.logger.warn({ err }, 'Breached-password check unavailable; allowing password');
      return null;
    }
  }
}
