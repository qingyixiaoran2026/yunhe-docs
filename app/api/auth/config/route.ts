import { json } from "@/app/server/store";
import { emailDeliveryConfigured, turnstileConfig } from "@/app/server/email-verification";

export const dynamic = "force-dynamic";

export async function GET() {
  const turnstile = turnstileConfig();
  return json({ emailVerification: emailDeliveryConfigured(), turnstileSiteKey: turnstile.enabled ? turnstile.siteKey : "" });
}
