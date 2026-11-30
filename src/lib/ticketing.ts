/**
 * Ticketing integration library
 * @since 2026-11-26
 * @author Michael Townsend <@continuities>
 */

import { inTransaction } from '@/db';
import { getOrders, getOrganiser, getOrganisers } from '@/service/pretix-service';
import {
  addTickets,
  removeShiftsForLostTickets,
  removeTickets,
  saveTicketSyncHistory
} from '@/service/ticketing-service';
import { isTicketingEnabled } from './environment';

/**
 * Fetches all purchased tickets from the ticketing provider
 * and updates the ticketing tables with the most recent data.
 */
export const syncTickets = async () => {
  if (!isTicketingEnabled()) {
    return;
  }
  const systemOrganiser = process.env.PRETIX_ORGANISER;
  try {
    const organisersData = systemOrganiser
      ? [await getOrganiser(systemOrganiser)]
      : await getOrganisers();
    const orders = (
      await Promise.all(
        organisersData.map(async (o) =>
          (await getOrders(o.slug)).map((or) => ({ organiser: o.slug, order: or }))
        )
      )
    ).flat();
    return await syncTicketsForOrders(orders, true);
  } catch (e) {
    console.error('Failed to sync tickets', e);
    // We could save the failure to the sync history table here.
    // For now, skipping it until it becomes important.
  }
};

/**
 * Updates the ticketing tables from the provided Order information
 * @param orders Order+Organiser pairs to generate tickets from
 * @param recordHistory Whether to record this sync in the history table. Pass 'true' for full syncs.
 */
export const syncTicketsForOrders = async (
  orders: { order: PretixOrder; organiser: TicketOrganiser }[],
  recordHistory: boolean = false
) => {
  if (!isTicketingEnabled()) {
    return;
  }
  const ticketingProvider = process.env.TICKETING_PROVIDER as TicketProvider;
  const authProvider = process.env.OAUTH_PROVIDER_ID!;
  const paidTickets: [AccountId, OrderedTicket][] = [];
  const canceledTickets: [AccountId, OrderedTicket][] = [];
  for (const { order, organiser } of orders) {
    const status = order.status === 'p' ? 'paid' : order.status === 'c' ? 'canceled' : undefined;
    if (!order.customer || !status) {
      continue;
    }
    for (const position of order.positions) {
      const ticket: OrderedTicket = {
        provider: 'pretix',
        organiser,
        event: order.event,
        id: position.item,
        orderRef: `${organiser}/${order.event}/${order.code}`
      };
      const positionStatus = status === 'canceled' || position.canceled ? 'canceled' : 'paid';
      (positionStatus === 'canceled' ? canceledTickets : paidTickets).push([
        order.customer,
        ticket
      ]);
    }
  }

  await inTransaction(async (client) => {
    await removeTickets(canceledTickets, client);
    await addTickets(paidTickets, client);
    if (canceledTickets.length > 0) {
      await removeShiftsForLostTickets(canceledTickets, authProvider, client);
    }
    if (recordHistory) {
      await saveTicketSyncHistory(ticketingProvider, 'success', client);
    }
  });
};
