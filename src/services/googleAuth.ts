import { google } from 'googleapis';
import type { AppConfig } from '../config.js';

export type GoogleClients = {
  searchconsole: ReturnType<typeof google.searchconsole>;
  analyticsdata: ReturnType<typeof google.analyticsdata>;
};

export function parseServiceAccountJson(json: string): Record<string, unknown> {
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON');
  }
}

export function serviceAccountClientEmail(json: string | undefined): string | null {
  if (!json) return null;
  const credentials = parseServiceAccountJson(json);
  const email = credentials.client_email;
  return typeof email === 'string' ? email : null;
}

export function createGoogleClients(cfg: AppConfig): GoogleClients {
  if (!cfg.googleServiceAccountJson) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not configured');
  }
  const credentials = parseServiceAccountJson(cfg.googleServiceAccountJson);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: [
      'https://www.googleapis.com/auth/webmasters.readonly',
      'https://www.googleapis.com/auth/webmasters',
      'https://www.googleapis.com/auth/analytics.readonly',
    ],
  });

  return {
    searchconsole: google.searchconsole({ version: 'v1', auth }),
    analyticsdata: google.analyticsdata({ version: 'v1beta', auth }),
  };
}
