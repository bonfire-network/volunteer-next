/**
 * Service for managing tickets and ticket requirements in the database
 * @since 2026-11-26
 * @author Michael Townsend <@continuities>
 */

import pool from '@/db';
import { isTicketingEnabled } from '@/lib/environment';
import { ticketFromString, ticketToString } from '@/utils/ticket';
import { PoolClient } from 'pg';
import { cache } from 'react';

/**
 * Fetches ticket requirements for an event
 * @param event The eventId for which to fetch ticket requirements
 * @returns A promise resolving to a list of Ticket objects
 */
export const getTicketRequirementsForEvent = async (event: EventId): Promise<Ticket[]> => {
  if (!isTicketingEnabled()) {
    return [];
  }
  const res = await pool.query(
    `
        SELECT
          "eventId",
          "ticket"
        FROM ticket_requirement
        WHERE "eventId" = $1
     `,
    [event]
  );
  return res.rows.map((row) => ticketFromString(row.ticket));
};

/**
 * Adds ticket requirements to an event
 * @param event The eventId for which to add ticket requirements
 * @param toAdd List of TicketStrings to add to the event
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const addTicketRequirementsToEvent = async (
  event: EventId,
  toAdd: TicketString[],
  client?: PoolClient
) => {
  if (!isTicketingEnabled() || toAdd.length === 0) {
    return;
  }
  const db = client || pool;
  const placeholders = toAdd
    .map((_, index) => {
      const base = index * 2;
      return `($${base + 1}, $${base + 2})`;
    })
    .join(', ');
  const params = toAdd.flatMap((ticket) => [event, ticket]);
  await db.query(
    `
      INSERT INTO "ticket_requirement" ("eventId", "ticket")
      VALUES ${placeholders}
      ON CONFLICT ("eventId", "ticket") DO NOTHING
    `,
    params
  );
};

/**
 * Removes ticket requirements from an event
 * @param event The eventId for which to remove ticket requirements
 * @param toAdd List of TicketStrings to remove from the event
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const removeTicketRequirementsFromEvent = async (
  event: EventId,
  toRemove: TicketString[],
  client?: PoolClient
) => {
  if (!isTicketingEnabled() || toRemove.length === 0) {
    return;
  }
  const db = client || pool;
  await db.query(
    `
    DELETE FROM ticket_requirement
    WHERE "eventId" = $1
    AND "ticket" = ANY($2::text[])
    `,
    [event, toRemove]
  );
};

/**
 * Fetches the Events that require the specified Tickets
 * @param tickets List of ticket requirements to get events for
 * @param client Optional pool for transaction support
 * @returns A map of ticketstrings to the events that require them
 */
export const getEventsRequiringTickets = async (
  tickets: TicketString[],
  client?: PoolClient
): Promise<Record<TicketString, EventId[]>> => {
  if (!isTicketingEnabled() || tickets.length === 0) {
    return {};
  }
  const db = client || pool;
  const res = await db.query(
    `
    SELECT ticket, "eventId"
    FROM ticket_requirement
    WHERE ticket = ANY($1::text[])
    `,
    [tickets]
  );
  const eventsByTicket: Record<TicketString, EventId[]> = {};
  for (const row of res.rows) {
    if (!eventsByTicket[row.ticket]) {
      eventsByTicket[row.ticket] = [];
    }
    eventsByTicket[row.ticket].push(row.eventId);
  }
  return eventsByTicket;
};

const getAccountTicketParams = (accountTickets: [AccountId, OrderedTicket][]) => {
  const accountIdsParam: AccountId[] = [];
  const ticketsParam: TicketString[] = [];
  const orderRefsParam: string[] = [];
  for (const [accountId, ticket] of accountTickets) {
    accountIdsParam.push(accountId);
    ticketsParam.push(ticketToString(ticket));
    orderRefsParam.push(ticket.orderRef);
  }
  return { accountIdsParam, ticketsParam, orderRefsParam };
};

/**
 * Saves tickets to the database, by accountId
 * @param accountTickets list of Account+Ticket pairs to add
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const addTickets = async (
  accountTickets: [AccountId, OrderedTicket][],
  client?: PoolClient
) => {
  if (!isTicketingEnabled()) {
    return;
  }
  const db = client || pool;
  const { accountIdsParam, ticketsParam, orderRefsParam } = getAccountTicketParams(accountTickets);

  if (accountIdsParam.length === 0) {
    return;
  }

  await db.query(
    `
    INSERT INTO account_ticket ("accountId", "ticket", "orderRef")
    SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
    ON CONFLICT DO NOTHING
    `,
    [accountIdsParam, ticketsParam, orderRefsParam]
  );
};

/**
 * Removes tickets from the database, by accountId
 * @param accountTickets list of Account+Ticket pairs to remove
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const removeTickets = async (
  accountTickets: [AccountId, OrderedTicket][],
  client?: PoolClient
) => {
  if (!isTicketingEnabled()) {
    return;
  }
  const db = client || pool;
  const { accountIdsParam, ticketsParam, orderRefsParam } = getAccountTicketParams(accountTickets);
  if (accountIdsParam.length === 0) {
    return;
  }

  await db.query(
    `
    DELETE FROM account_ticket
    WHERE ("accountId", "ticket", "orderRef") IN (
      SELECT * FROM unnest($1::text[], $2::text[], $3::text[])
    )
    `,
    [accountIdsParam, ticketsParam, orderRefsParam]
  );
};

/**
 * Saves sync history to the database
 * @param provider Provider that was synced
 * @param status Status of the sync
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const saveTicketSyncHistory = async (
  provider: TicketProvider,
  status: TicketSyncHistoryStatus,
  client?: PoolClient
) => {
  if (!isTicketingEnabled()) {
    return;
  }
  const db = client || pool;
  await db.query(
    `
    INSERT INTO ticket_sync_history ("provider", "status")
    VALUES ($1, $2)
    `,
    [provider, status]
  );
};

/**
 * Fetches all tickets for a UserId
 * @param userId The UserId for which to fetch tickets
 * @returns A list of Tickets for that UserId
 */
export const getTicketsForUser = async (userId: UserId): Promise<Ticket[]> => {
  if (!isTicketingEnabled()) {
    return [];
  }
  const res = await pool.query(
    `
    SELECT ticket, "orderRef"
    FROM account_ticket 
    JOIN account ON account_ticket."accountId" = account."accountId"
    WHERE account."userId" = $1
    `,
    [userId]
  );
  return res.rows.map((row) => ({ ...ticketFromString(row.ticket), orderRef: row.orderRef }));
};

/**
 * Returns whether or not a user has a ticket to an event
 * @param userId The UserId to check
 * @param eventId The EventId to check
 * @returns true if the user has a ticket to the event, or the event does not need tickets
 */
export const userHasTicket = cache(async (userId: UserId, eventId: EventId): Promise<boolean> => {
  if (!isTicketingEnabled()) {
    return true; // Without a ticketing provider, we all "have tickets"
  }
  const res = await pool.query(
    `
    SELECT (
      NOT EXISTS (SELECT 1 FROM ticket_requirement WHERE "eventId" = $2)
      OR EXISTS (
        SELECT 1
        FROM account acc
        JOIN account_ticket atk ON atk."accountId" = acc."accountId"
        JOIN ticket_requirement tr ON tr.ticket = atk.ticket
        WHERE acc."userId" = $1 AND tr."eventId" = $2
      )
    ) AS "hasTicket"
    `,
    [userId, eventId]
  );
  return res.rows[0].hasTicket;
});

/**
 * Returns whether or not an account has a ticket to an event
 * @param accountId The AccountId to check
 * @param eventId The EventId to check
 * @param client Optional PoolClient for transaction support
 * @returns true if the account has a ticket to the event, or the event does not need tickets
 */
export const accountHasTicket = async (
  accountId: AccountId,
  eventId: EventId,
  client?: PoolClient
): Promise<boolean> => {
  if (!isTicketingEnabled()) {
    return true; // Without a ticketing provider, we all "have tickets"
  }
  const db = client || pool;
  const res = await db.query(
    `
    SELECT (
      NOT EXISTS (SELECT 1 FROM ticket_requirement WHERE "eventId" = $2)
      OR EXISTS (
        SELECT 1
        FROM account_ticket atk
        JOIN ticket_requirement tr ON tr.ticket = atk.ticket
        WHERE atk."accountId" = $1 AND tr."eventId" = $2
      )
    ) AS "hasTicket"
    `,
    [accountId, eventId]
  );
  return res.rows[0].hasTicket;
};
