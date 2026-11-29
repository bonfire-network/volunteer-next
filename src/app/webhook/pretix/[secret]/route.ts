/**
 * Pretix webhooks for ticketing integration
 * @since 2026-11-29
 * @author Michael Townsend <@continuities>
 */

import crypto from 'node:crypto';
import { syncTicketsForOrders } from '@/lib/ticketing';
import { getOrder } from '@/service/pretix-service';
import { NextRequest } from 'next/server';

function safeCompare(userInput: string, secret: string) {
  const a = Buffer.from(userInput, 'utf8');
  const b = Buffer.from(secret, 'utf8');

  // Avoid throwing RangeError and avoid leaking length via early return
  if (a.length !== b.length) {
    crypto.timingSafeEqual(a, a);
    return false;
  }

  return crypto.timingSafeEqual(a, b);
}

export const POST = async (
  request: NextRequest,
  { params }: RouteContext<'/webhook/pretix/[secret]'>
): Promise<Response> => {
  try {
    const { TICKETING_SECRET, PRETIX_ORGANISER } = process.env;
    const { secret } = await params;
    if (!TICKETING_SECRET || !safeCompare(secret, TICKETING_SECRET)) {
      throw new Error('Invalid secret');
    }
    const body: PretixWebhookBody = await request.json();
    switch (true) {
      case body.action === 'pretix.event.order.paid':
      case body.action === 'pretix.event.order.canceled':
      case body.action === 'pretix.event.order.reactivated':
      case body.action.startsWith('pretix.event.order.changed.'): {
        // This event might mean a ticket has been purchased or returned
        if (!PRETIX_ORGANISER || body.organizer === PRETIX_ORGANISER) {
          const order = await getOrder(body.organizer, body.event, body.code);
          await syncTicketsForOrders([{ order, organiser: body.organizer }]);
        }
        break;
      }
    }
    return Response.json({ message: 'ok' }, { status: 200 });
  } catch (e) {
    return Response.json(
      {
        message: 'Invalid request payload',
        error: (e as Error).message
      },
      { status: 400 }
    );
  }
};
