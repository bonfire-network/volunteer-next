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
 * @param toRemove List of TicketStrings to remove from the event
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
 * @param organiser The list of organisers that were synced
 * @param status Status of the sync
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const saveTicketSyncHistory = async (
  provider: TicketProvider,
  organisers: TicketOrganiser[],
  status: TicketSyncHistoryStatus,
  time: DatetimeString,
  client?: PoolClient
) => {
  if (!isTicketingEnabled() || organisers.length === 0) {
    return;
  }
  const db = client || pool;
  const placeholders = organisers
    .map((_, index) => {
      const base = index * 4;
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`;
    })
    .join(', ');
  const params = organisers.flatMap((organiser) => [provider, organiser, status, time]);
  await db.query(
    `
    INSERT INTO ticket_sync_history ("provider", "organiser", "status", "createdAt")
    VALUES ${placeholders}
    `,
    params
  );
};

/**
 * Gets the last time each specified organiser was successfully synced, in ISO datetime string format
 * @param provider Provider to check
 * @param organisers List of organisers to check
 * @param client Optional PoolClient for transactions
 * @returns A mapping of organisers to their last successful sync in ISO string format
 */
export const getLastSuccessfulSync = async (
  provider: TicketProvider,
  organisers: TicketOrganiser[],
  client?: PoolClient
): Promise<Record<TicketOrganiser, DatetimeString>> => {
  const db = client || pool;
  const { rows } = await db.query(
    `
    SELECT DISTINCT ON (organiser) "createdAt", organiser
    FROM ticket_sync_history
    WHERE provider = $1
    AND organiser = ANY($2::text[])
    AND status = 'success'
    ORDER BY organiser, "createdAt" DESC
    `,
    [provider, organisers]
  );
  return Object.fromEntries(
    rows.map(({ organiser, createdAt }) => [organiser, createdAt.toISOString()])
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
 * Removes the shift signups of volunteers who have just lost a ticket that an event requires,
 * and no longer hold any other ticket that meets the event's requirements.
 * @param canceled Account+Ticket pairs that were just canceled
 * @param accountProvider The auth provider id that the accounts belong to (e.g. 'pretix')
 * @param client Optional PoolClient for transactions
 * @returns The signups that were removed, for logging or notifying the volunteers
 */
export const removeShiftsForLostTickets = async (
  canceled: [AccountId, OrderedTicket][],
  accountProvider: string,
  client?: PoolClient
): Promise<{ userId: UserId; shiftId: ShiftId; eventId: EventId }[]> => {
  if (!isTicketingEnabled() || canceled.length === 0) {
    return [];
  }
  const db = client || pool;
  const { accountIdsParam, ticketsParam } = getAccountTicketParams(canceled);
  const res = await db.query(
    `
    WITH canceled AS (
      SELECT DISTINCT c."accountId", c.ticket
      FROM unnest($1::text[], $2::text[]) AS c("accountId", ticket)
    ),
    affected AS (
      SELECT DISTINCT acc."userId", tr."eventId"
      FROM canceled c
      JOIN account acc ON acc."accountId" = c."accountId" AND acc."providerId" = $3
      JOIN ticket_requirement tr ON tr.ticket = c.ticket
    )
    DELETE FROM shift_volunteer sv
    USING affected a, shift s, team t
    WHERE sv.user_id = a."userId"
      AND s.id = sv.shift_id
      AND t.id = s."teamId"
      AND t."eventId" = a."eventId"
      AND NOT EXISTS (
        SELECT 1
        FROM account acc2
        JOIN account_ticket atk ON atk."accountId" = acc2."accountId"
        JOIN ticket_requirement tr2 ON tr2.ticket = atk.ticket
        WHERE acc2."userId" = a."userId" AND tr2."eventId" = a."eventId"
      )
    RETURNING sv.user_id AS "userId", sv.shift_id AS "shiftId", a."eventId"
    `,
    [accountIdsParam, ticketsParam, accountProvider]
  );
  return res.rows;
};
