/**
 * Ticketing integration library
 * @since 2026-11-26
 * @author Michael Townsend <@continuities>
 */

import { inTransaction } from '@/db';
import { getOrders, getOrganiser, getOrganisers } from '@/service/pretix-service';
import { removeAccountShiftsForEvent } from '@/service/shift-service';
import {
  accountHasTicket,
  addTickets,
  getEventsRequiringTickets,
  removeTickets,
  saveTicketSyncHistory
} from '@/service/ticketing-service';
import { isTicketingEnabled } from './environment';
import { deduplicateBy } from '@/utils/list';
import { ticketToString } from '@/utils/ticket';

/**
 * Fetches all purchased tickets from the ticketing provider
 * and updates the database with the most recent data.
 */
export const syncTickets = async () => {
  if (!isTicketingEnabled()) {
    return;
  }
  const provider = process.env.TICKETING_PROVIDER as TicketProvider;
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

    const uniqueCanceledTickets = deduplicateBy(
      canceledTickets.map<Ticket>(([, ticket]) => ticket),
      ticketToString
    );
    const eventsRequiring = await getEventsRequiringTickets(
      uniqueCanceledTickets.map(ticketToString)
    );
    const accountsToCheck = deduplicateBy(
      canceledTickets.flatMap(([accountId, ticket]) =>
        (eventsRequiring[ticketToString(ticket)] ?? []).map<[AccountId, EventId]>((eventId) => [
          accountId,
          eventId
        ])
      ),
      ([accountId, eventId]) => `${accountId}/${eventId}`
    );

    await inTransaction(async (client) => {
      await removeTickets(canceledTickets, client);
      await addTickets(paidTickets, client);
      // This isn't the most performant way to do this, but fine for now
      // TODO: Replace all this mess with a single DB query to delete all
      // unticketed shifts in one fell swoop
      await Promise.all(
        accountsToCheck.map(async ([accountId, eventId]) => {
          // Check `hasTicket` in case other tickets still grant access
          const hasTicket = await accountHasTicket(accountId, eventId, client);
          if (!hasTicket) {
            await removeAccountShiftsForEvent(accountId, eventId, client);
          }
        })
      );
      await saveTicketSyncHistory(provider, 'success', client);
    });
  } catch (e) {
    console.error('Failed to sync tickets', e);
    // We could save the failure to the sync history table here.
    // For now, skipping it until it becomes important.
  }
};

/**
 * Syncs purchased tickets for a single user to the database
 * @param user The id of the user for which to update ticketing data
 */
export const syncTicketsForUser = async (user: UserId) => {
  // TODO
};
