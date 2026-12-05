/**
 * Operator & Profile Privacy Redaction Shield
 *
 * Single source of truth for STRIDE sensitive-material detection and deterministic
 * redaction across wholeSpaceRewriter, codeContractEvaluator, and sandboxed profile
 * runtime logs so private keys, JWTs, API tokens, emails, and local paths never leak.
 */

const SENSITIVE_PATTERNS: Array<{ label: string; regex: RegExp; replacement: string }> = [
  {
    label: 'pem-private-key',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED_PRIVATE_KEY]',
  },
  {
    label: 'jwt-or-bearer',
    regex: /\b(?:Bearer\s+)?eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: '[REDACTED_TOKEN]',
  },
  {
    label: 'provider-api-key',
    regex: /\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g,
    replacement: '[REDACTED_SECRET]',
  },
  {
    label: 'email-address',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  {
    label: 'local-filesystem-path',
    regex: /(?:\/(?:Users|home|root|var\/folders)\/[^\s"'`]+|[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\s"'`]+|\.verdant\/(?:keys|secrets|private)[^\s"'`]*)/g,
    replacement: '[REDACTED_PATH]',
  },
  {
    label: 'verdant-secret-env',
    regex: /\b(?:VERDANT_HPKE_PRIVATE_KEY|VERDANT_IPNS_MAILBOX_KEY|VERDANT_IDENTITY_PRIVATE_KEY)\s*=\s*\S+/gi,
    replacement: '[REDACTED_VERDANT_SECRET]',
  },
  {
    label: 'query-secret',
    regex: /([?&](?:token|key|secret|auth|apikey|api_key|password|sig)=)[^&#\s]+/gi,
    replacement: '$1[REDACTED]',
  },
];

/**
 * Strips any query string, hash fragment, or userinfo from the browser origin
 * so sensitive URL parameters never leak into snapshots or telemetry.
 */
export function sanitizePublicOrigin(rawOrigin?: string): string {
  const candidate =
    rawOrigin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://static.verdant.local');
  try {
    const url = new URL(candidate);
    return `${url.protocol}//${url.host}`;
  } catch {
    return 'https://static.verdant.local';
  }
}

class SecurityRedactionShield {
  private redactedItemsCount = 0;

  /**
   * Non-mutating STRIDE sensitive-material check shared across wholeSpaceRewriter
   * and codeContractEvaluator (single source of truth for secret-leakage prevention).
   */
  containsSensitiveMaterial(
    input: string,
    options: { includeEmails?: boolean; includeLocalPaths?: boolean } = {},
  ): { matched: boolean; labels: string[] } {
    if (!input) return { matched: false, labels: [] };
    const includeEmails = options.includeEmails ?? false;
    const includeLocalPaths = options.includeLocalPaths ?? false;
    const labels: string[] = [];
    for (const rule of SENSITIVE_PATTERNS) {
      if (!includeEmails && rule.label === 'email-address') continue;
      if (!includeLocalPaths && rule.label === 'local-filesystem-path') continue;
      rule.regex.lastIndex = 0;
      if (rule.regex.test(input)) {
        labels.push(rule.label);
      }
      rule.regex.lastIndex = 0;
    }
    return { matched: labels.length > 0, labels };
  }

  /**
   * Deterministic redaction pass applied to logs, inbound strings, and snapshots.
   */
  redactSensitiveText(input: string): string {
    if (!input) return input;
    let out = input;
    for (const rule of SENSITIVE_PATTERNS) {
      out = out.replace(rule.regex, () => {
        this.redactedItemsCount += 1;
        return rule.replacement;
      });
    }
    return out;
  }

  getRedactedItemsCount(): number {
    return this.redactedItemsCount;
  }
}

export const securityShield = new SecurityRedactionShield();
