declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    KV?: KVNamespace;
    REALTIME?: DurableObjectNamespace;
    BROWSER?: Fetcher;
    PDF_QUEUE?: DurableObjectNamespace;
    ALLOW_TEST_AUTH_HEADERS?: string;
    RESEND_API_KEY?: string;
    EMAIL_FROM?: string;
    EMAIL_CODE_SECRET?: string;
    EMAIL_VERIFICATION_REQUIRED?: string;
    TURNSTILE_SITE_KEY?: string;
    TURNSTILE_SECRET_KEY?: string;
  }
}
