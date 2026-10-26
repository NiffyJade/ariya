import "server-only";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export const env = {
  // Public address of this deployment: used in payment redirects, emails and QR codes.
  // NEXT_PUBLIC_APP_URL wins (set it in production); previews fall back to the address Vercel gives them.
  appUrl: () =>
    (process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")).replace(/\/$/, ""),
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  supabaseAnonKey: () => required("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  supabaseServiceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
  flutterwaveSecretKey: () => required("FLW_SECRET_KEY"),
  flutterwaveWebhookHash: () => required("FLW_WEBHOOK_HASH"),
  // Optional: without these, outbox rows simply wait until n8n is configured
  n8nWebhookUrl: () => process.env.N8N_WEBHOOK_URL ?? "",
  n8nSigningSecret: () => process.env.N8N_SIGNING_SECRET ?? "",
  cronSecret: () => required("CRON_SECRET"),
};
