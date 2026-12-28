import { json } from "@/app/server/store";
import {
  emailDeliveryConfigured,
  emailVerificationRequired,
  turnstileConfig,
} from "@/app/server/email-verification";

export const dynamic = "force-dynamic";

export async function GET() {
  const turnstile = turnstileConfig();
  return json({
    emailVerification: emailVerificationRequired(),
    passwordReset: emailDeliveryConfigured(),
    turnstileSiteKey: turnstile.enabled ? turnstile.siteKey : "",
  });
}
