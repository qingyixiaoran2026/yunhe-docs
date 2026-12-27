import { json } from "@/app/server/store";
import {
  emailVerificationRequired,
  turnstileConfig,
} from "@/app/server/email-verification";

export const dynamic = "force-dynamic";

export async function GET() {
  const turnstile = turnstileConfig();
  return json({
    emailVerification: emailVerificationRequired(),
    turnstileSiteKey: turnstile.enabled ? turnstile.siteKey : "",
  });
}
