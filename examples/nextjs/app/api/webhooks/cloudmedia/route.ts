// POST /api/webhooks/cloudmedia — verifies X-CloudMedia-Signature on the RAW body.
import { revalidatePath } from 'next/cache';
import { constructWebhookEvent, WebhookSignatureError } from '@cloudmedia/sdk';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CLOUDMEDIA_WEBHOOK_SECRET;
  if (!secret) return new Response('Webhook secret not configured', { status: 500 });
  const raw = new Uint8Array(await request.arrayBuffer());
  try {
    const event = await constructWebhookEvent<{ id: string; publicId?: string }>(raw, request.headers.get('x-cloudmedia-signature'), secret);
    if (event.event === 'asset.processed' || event.event === 'asset.deleted') revalidatePath('/');
    return new Response(null, { status: 204 });
  } catch (err) {
    if (err instanceof WebhookSignatureError) return new Response('Invalid signature', { status: 400 });
    throw err;
  }
}
