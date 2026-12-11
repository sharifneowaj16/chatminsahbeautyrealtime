import { NextRequest, NextResponse } from 'next/server';
import {
  requireAdminMutationPermission,
  requireAdminPermission,
} from '@/app/api/admin/_utils';
import { ADMIN_PERMISSIONS } from '@/lib/auth/admin-permissions';
import { secureCompareText } from '@/lib/security/request-secret';
import { getPathaoBaseUrl } from '@/lib/pathao';
import {
  getPathaoWebhookCallbackUrl,
  getPathaoWebhookIntegrationSecret,
} from '@/lib/pathao-webhook';

export const dynamic = 'force-dynamic';

function configStatus(request: NextRequest) {
  const integrationSecret = getPathaoWebhookIntegrationSecret();
  const webhookSecret = process.env.PATHAO_WEBHOOK_SECRET?.trim() || '';
  const secretsDistinct =
    Boolean(integrationSecret && webhookSecret) &&
    !secureCompareText(integrationSecret, webhookSecret);

  return {
    callbackUrl: getPathaoWebhookCallbackUrl(request.nextUrl.origin),
    baseUrl: getPathaoBaseUrl(),
    credentialsConfigured: Boolean(
      process.env.PATHAO_CLIENT_ID &&
        process.env.PATHAO_CLIENT_SECRET &&
        process.env.PATHAO_USERNAME &&
        process.env.PATHAO_PASSWORD
    ),
    storeConfigured: Boolean(process.env.PATHAO_STORE_ID),
    webhookSecretConfigured: Boolean(webhookSecret),
    integrationSecretConfigured: Boolean(integrationSecret),
    secretsDistinct,
  };
}

export async function GET(request: NextRequest) {
  const { response } = await requireAdminPermission(
    request,
    ADMIN_PERMISSIONS.SETTINGS_VIEW
  );
  if (response) return response;

  return NextResponse.json(configStatus(request));
}

export async function POST(request: NextRequest) {
  const { response: authResponse } = await requireAdminMutationPermission(
    request,
    ADMIN_PERMISSIONS.SETTINGS_EDIT
  );
  if (authResponse) return authResponse;

  const status = configStatus(request);
  const integrationSecret = getPathaoWebhookIntegrationSecret();
  const webhookSecret = process.env.PATHAO_WEBHOOK_SECRET?.trim() || '';

  try {
    if (!integrationSecret) {
      return NextResponse.json(
        {
          ...status,
          test: {
            ok: false,
            error: 'PATHAO_WEBHOOK_INTEGRATION_SECRET is not configured.',
          },
        },
        { status: 400 }
      );
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (webhookSecret) {
      headers['X-PATHAO-Signature'] = webhookSecret;
    }

    const response = await fetch(status.callbackUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ event: 'webhook_integration' }),
      cache: 'no-store',
    });
    const headerValue = response.headers.get('X-Pathao-Merchant-Webhook-Integration-Secret');

    return NextResponse.json({
      ...status,
      test: {
        ok: response.status === 202 && secureCompareText(headerValue, integrationSecret),
        status: response.status,
        headerMatched: secureCompareText(headerValue, integrationSecret),
      },
    });
  } catch (error) {
    return NextResponse.json(
      {
        ...status,
        test: {
          ok: false,
          error: error instanceof Error ? error.message : 'Webhook test failed',
        },
      },
      { status: 502 }
    );
  }
}
