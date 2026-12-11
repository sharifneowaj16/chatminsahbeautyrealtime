import 'server-only';
import { createHash } from 'node:crypto';

const HASH_PREFIX = 'sha256:';

export function hashAdminRefreshToken(rawToken: string): string {
  const trimmed = rawToken.trim();
  if (trimmed.startsWith(HASH_PREFIX)) {
    return trimmed;
  }
  return HASH_PREFIX + createHash('sha256').update(trimmed).digest('hex');
}

export function getAdminRefreshTokenLookupCandidates(rawToken: string): string[] {
  const trimmed = rawToken.trim();
  const hashed = hashAdminRefreshToken(trimmed);
  return hashed === trimmed ? [hashed] : [hashed, trimmed];
}
