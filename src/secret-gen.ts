/** Synthetic credentials for tests: right shape, random content, never real. */
import type { Rng } from "./rng.js";

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export const SECRETS: Record<string, (r: Rng) => string> = {
  aws_access_key: (r) => `AKIA${r.letters(16, "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")}`,
  github_token: (r) => `ghp_${r.letters(36, `${ALNUM}abcdefghijklmnopqrstuvwxyz`)}`,
  slack_token: (r) => `xoxb-${r.digits(12)}-${r.digits(13)}-${r.letters(24, ALNUM)}`,
  stripe_key: (r) => `sk_live_${r.letters(28, `${ALNUM}abcdefghijklmnopqrstuvwxyz`)}`,
  google_api_key: (r) => `AIza${r.letters(35, `${ALNUM}abcdefghijklmnopqrstuvwxyz_-`)}`,
};
