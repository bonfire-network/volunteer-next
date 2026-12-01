/**
 * Ticketing integration library
 * @since 2026-11-26
 * @author Michael Townsend <@continuities>
 */

import { inTransaction } from '@/db';
import { getOrders, getOrganiser, getOrganisers } from '@/service/pretix-service';
import {
  addTickets,
  getLastSuccessfulSync,
  removeShiftsForLostTickets,
  removeTickets,
  saveTicketSyncHistory
} from '@/service/ticketing-service';
import { isTicketingEnabled } from './environment';
import { type PoolClient } from 'pg';

/**
 * Fetches all purchased tickets from the ticketing provider
 * and updates the ticketing tables with the most recent data.
 */
export const syncTickets = async () => {
  if (!isTicketingEnabled()) {
    return;
  }
  const systemOrganiser = process.env.PRETIX_ORGANISER;
  const ticketingProvider = process.env.TICKETING_PROVIDER as TicketProvider;
  try {
    const organisersData = systemOrganiser
      ? [await getOrganiser(systemOrganiser)]
      : await getOrganisers();
    const organiserKeys = organisersData.map((o) => o.slug);
    const lastSync = await getLastSuccessfulSync(ticketingProvider, organiserKeys);
    const organisers = await Promise.all(
      organisersData.map<Promise<[TicketOrganiser, WithTimestamp<PretixOrder[]>]>>(async (o) => {
        return [
          o.slug,
          await getOrders({
            organiser: o.slug,
            since: lastSync[o.slug]
          })
        ];
      })
    );

    if (organisers.length === 0) {
      return;
    }

    const earliestTimestamp = organisers.reduce((prev, curr) =>
      new Date(prev[1].timestamp) < new Date(curr[1].timestamp) ? prev : curr
    )[1].timestamp;
    const orders = organisers.flatMap(([organiser, { data }]) =>
      data.map((order) => ({ order, organiser }))
    );
    return await inTransaction(async (client) => {
      await syncTicketsForOrders(orders, client);
      if (!isNaN(Date.parse(earliestTimestamp))) {
        // Only save sync history if there's a valid timestamp
        await saveTicketSyncHistory(
          ticketingProvider,
          organiserKeys,
          'success',
          earliestTimestamp,
          client
        );
      }
    });
  } catch (e) {
    console.error('Failed to sync tickets', e);
    // We could save the failure to the sync history table here.
    // For now, skipping it until it becomes important.
  }
};

/**
 * Updates the ticketing tables from the provided Order information
 * @param orders Order+Organiser pairs to generate tickets from
 * @param client Optional PoolClient for transaction support
 */
export const syncTicketsForOrders = async (
  orders: { order: PretixOrder; organiser: TicketOrganiser }[],
  client?: PoolClient
) => {
  if (!isTicketingEnabled()) {
    return;
  }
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

  const databaseActions = async (client: PoolClient) => {
    await removeTickets(canceledTickets, client);
    await addTickets(paidTickets, client);
    if (canceledTickets.length > 0) {
      await removeShiftsForLostTickets(canceledTickets, authProvider, client);
    }
  };

  if (client) {
    return databaseActions(client);
  }

  return inTransaction(databaseActions);
};
