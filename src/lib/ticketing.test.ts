import { inTransaction } from '@/db';
import { getOrders, getOrganiser, getOrganisers } from '@/service/pretix-service';
import {
  addTickets,
  removeTickets,
  saveTicketSyncHistory,
  removeShiftsForLostTickets
} from '@/service/ticketing-service';
import { syncTickets, syncTicketsForOrders } from './ticketing';

// --- Mocks -----------------------------------------------------------------

jest.mock('@/db', () => ({ __esModule: true, inTransaction: jest.fn() }));

jest.mock('@/service/pretix-service', () => ({
  getOrders: jest.fn(),
  getOrganiser: jest.fn(),
  getOrganisers: jest.fn()
}));

jest.mock('@/service/ticketing-service', () => ({
  addTickets: jest.fn(),
  removeTickets: jest.fn(),
  saveTicketSyncHistory: jest.fn(),
  removeShiftsForLostTickets: jest.fn()
}));

const mockInTransaction = inTransaction as unknown as jest.Mock;
const mockGetOrders = getOrders as unknown as jest.Mock;
const mockGetOrganiser = getOrganiser as unknown as jest.Mock;
const mockGetOrganisers = getOrganisers as unknown as jest.Mock;
const mockAddTickets = addTickets as unknown as jest.Mock;
const mockRemoveTickets = removeTickets as unknown as jest.Mock;
const mockSaveHistory = saveTicketSyncHistory as unknown as jest.Mock;
const mockRemoveShiftsForLostTickets = removeShiftsForLostTickets as unknown as jest.Mock;

// --- Environment ---------------------------------------------------------------

const ENV_KEYS = ['TICKETING_PROVIDER', 'PRETIX_ORGANISER', 'OAUTH_PROVIDER_ID'] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

/** Sets an environment variable, or removes it. (Assigning undefined would store the string "undefined".) */
const setEnv = (key: (typeof ENV_KEYS)[number], value?: string) => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

// --- Fixtures and helpers -------------------------------------------------------

/** Stands in for the PoolClient that inTransaction hands to its callback. */
const client = { name: 'transaction-client' };

const makeTicket = (
  organiser: string,
  event: string,
  id: number,
  orderCode: string = 'ABC12'
): OrderedTicket => ({
  provider: 'pretix',
  organiser,
  event,
  id,
  orderRef: `${organiser}/${event}/${orderCode}`
});

/** One order position per item id. */
const positions = (...items: number[]) =>
  items.map((item, index) => ({ id: index + 1, item, canceled: false }));

const makeOrder = (overrides: Record<string, unknown> = {}) => ({
  code: 'ABC12',
  event: 'festival-2026',
  status: 'p',
  customer: 'cust-1',
  positions: positions(11),
  ...overrides
});

const canceledOrder = (overrides: Record<string, unknown> = {}) =>
  makeOrder({ status: 'c', ...overrides });

/** Wraps orders in the Order+Organiser pairs that syncTicketsForOrders takes. */
const forOrganiser = (organiser: string, ...orders: Record<string, unknown>[]) =>
  orders.map((order) => ({ organiser, order: order as unknown as PretixOrder }));

/**
 * Sets up Pretix with the given organisers (keys) and their orders (values).
 * getOrders is called with an organiser slug and returns that organiser's orders.
 */
const setupPretix = (ordersByOrganiser: Record<string, unknown[]>) => {
  const organisers = Object.keys(ordersByOrganiser).map((slug) => ({ slug, name: slug }));
  mockGetOrganisers.mockResolvedValue(organisers);
  mockGetOrganiser.mockImplementation(async (slug: string) =>
    organisers.find((organiser) => organiser.slug === slug)
  );
  mockGetOrders.mockImplementation(async (slug: string) => ordersByOrganiser[slug] ?? []);
};

/** Every [account, ticket] pair that was passed to addTickets. */
const savedTickets = (): [AccountId, Ticket][] => mockAddTickets.mock.calls[0]?.[0] ?? [];

beforeEach(() => {
  jest.resetAllMocks();
  setEnv('TICKETING_PROVIDER', 'pretix');
  setEnv('PRETIX_ORGANISER', undefined);
  setEnv('OAUTH_PROVIDER_ID', 'pretix-auth');
  jest.spyOn(console, 'error').mockImplementation(() => {});

  mockInTransaction.mockImplementation(async (callback: (client: unknown) => unknown) =>
    callback(client)
  );
  mockGetOrganisers.mockResolvedValue([]);
  mockGetOrders.mockResolvedValue([]);
  mockAddTickets.mockResolvedValue(undefined);
  mockRemoveTickets.mockResolvedValue(undefined);
  mockRemoveShiftsForLostTickets.mockResolvedValue([]);
  mockSaveHistory.mockResolvedValue(undefined);
});

afterAll(() => {
  ENV_KEYS.forEach((key) => setEnv(key, originalEnv[key]));
  jest.restoreAllMocks();
});

// --- syncTickets -------------------------------------------------------------------

describe('syncTickets', () => {
  describe('when ticketing is not enabled', () => {
    it.each([[undefined], [''], ['eventbrite']])(
      'does nothing when TICKETING_PROVIDER is %p',
      async (value) => {
        setEnv('TICKETING_PROVIDER', value);

        await expect(syncTickets()).resolves.toBeUndefined();

        expect(mockGetOrganisers).not.toHaveBeenCalled();
        expect(mockGetOrganiser).not.toHaveBeenCalled();
        expect(mockGetOrders).not.toHaveBeenCalled();
        expect(mockInTransaction).not.toHaveBeenCalled();
      }
    );

    it('does nothing when OAUTH_PROVIDER_ID is not set', async () => {
      setEnv('OAUTH_PROVIDER_ID', undefined);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(mockGetOrganisers).not.toHaveBeenCalled();
      expect(mockInTransaction).not.toHaveBeenCalled();
    });
  });

  describe('which organisers are synced', () => {
    it('syncs every organiser when PRETIX_ORGANISER is not set', async () => {
      setupPretix({ 'org-a': [], 'org-b': [] });

      await syncTickets();

      expect(mockGetOrganisers).toHaveBeenCalledTimes(1);
      expect(mockGetOrganiser).not.toHaveBeenCalled();
      expect(mockGetOrders).toHaveBeenCalledTimes(2);
      expect(mockGetOrders).toHaveBeenCalledWith('org-a');
      expect(mockGetOrders).toHaveBeenCalledWith('org-b');
    });

    it('syncs only the configured organiser when PRETIX_ORGANISER is set', async () => {
      setEnv('PRETIX_ORGANISER', 'org-b');
      setupPretix({ 'org-a': [makeOrder()], 'org-b': [] });

      await syncTickets();

      expect(mockGetOrganiser).toHaveBeenCalledTimes(1);
      expect(mockGetOrganiser).toHaveBeenCalledWith('org-b');
      expect(mockGetOrganisers).not.toHaveBeenCalled();
      expect(mockGetOrders).toHaveBeenCalledTimes(1);
      expect(mockGetOrders).toHaveBeenCalledWith('org-b');
    });

    it('syncs every organiser when PRETIX_ORGANISER is an empty string', async () => {
      setEnv('PRETIX_ORGANISER', '');
      setupPretix({ 'org-a': [], 'org-b': [] });

      await syncTickets();

      expect(mockGetOrganisers).toHaveBeenCalledTimes(1);
      expect(mockGetOrganiser).not.toHaveBeenCalled();
    });

    it('fetches the orders of all organisers concurrently', async () => {
      const resolvers: Array<(orders: unknown[]) => void> = [];
      mockGetOrganisers.mockResolvedValue([
        { slug: 'org-a', name: 'A' },
        { slug: 'org-b', name: 'B' }
      ]);
      mockGetOrders.mockImplementation(
        () => new Promise<unknown[]>((resolve) => resolvers.push(resolve))
      );

      const pending = syncTickets();
      // Let the organiser lookup settle. Neither getOrders promise has resolved yet.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockGetOrders).toHaveBeenCalledTimes(2);

      resolvers.forEach((resolve) => resolve([]));
      await pending;
    });
  });

  describe('handing the orders over to be synced', () => {
    it('marks each order with the organiser it came from, and syncs them all in one transaction', async () => {
      setupPretix({
        'org-a': [makeOrder({ customer: 'cust-1', positions: positions(11) })],
        'org-b': [makeOrder({ customer: 'cust-2', event: 'meetup', positions: positions(31) })]
      });

      await syncTickets();

      expect(mockInTransaction).toHaveBeenCalledTimes(1);
      expect(mockAddTickets).toHaveBeenCalledWith(
        [
          ['cust-1', makeTicket('org-a', 'festival-2026', 11)],
          ['cust-2', makeTicket('org-b', 'meetup', 31)]
        ],
        client
      );
    });

    it('still records a successful sync when Pretix has no orders at all', async () => {
      setupPretix({ 'org-a': [] });

      await syncTickets();

      expect(mockSaveHistory).toHaveBeenCalledWith('pretix', 'success', client);
    });

    it('does not open a transaction until every organiser’s orders have been fetched', async () => {
      let resolveOrgB!: (orders: unknown[]) => void;
      mockGetOrganisers.mockResolvedValue([
        { slug: 'org-a', name: 'A' },
        { slug: 'org-b', name: 'B' }
      ]);
      mockGetOrders.mockImplementation((slug: string) =>
        slug === 'org-a'
          ? Promise.resolve([makeOrder()])
          : new Promise<unknown[]>((resolve) => (resolveOrgB = resolve))
      );

      const pending = syncTickets();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockInTransaction).not.toHaveBeenCalled();

      resolveOrgB([]);
      await pending;

      expect(mockInTransaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('failures', () => {
    it('logs the error and resolves, rather than throwing, when the organisers cannot be loaded', async () => {
      const error = new Error('pretix is down');
      mockGetOrganisers.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockInTransaction).not.toHaveBeenCalled();
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });

    it('logs the error and saves nothing when the configured organiser cannot be loaded', async () => {
      setEnv('PRETIX_ORGANISER', 'org-x');
      const error = new Error('organiser not found');
      mockGetOrganiser.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockInTransaction).not.toHaveBeenCalled();
    });

    it('saves nothing, not even the other organisers’ tickets, when one organiser’s orders cannot be fetched', async () => {
      const error = new Error('no access to org-b');
      mockGetOrganisers.mockResolvedValue([
        { slug: 'org-a', name: 'A' },
        { slug: 'org-b', name: 'B' }
      ]);
      mockGetOrders.mockImplementation(async (slug: string) => {
        if (slug === 'org-b') {
          throw error;
        }
        return [makeOrder()];
      });

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockInTransaction).not.toHaveBeenCalled();
      expect(mockAddTickets).not.toHaveBeenCalled();
    });

    it('logs the error and resolves when saving the tickets fails', async () => {
      setupPretix({ 'org-a': [makeOrder()] });
      const error = new Error('insert failed');
      mockAddTickets.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });

    it('logs the error and resolves when the transaction itself fails', async () => {
      setupPretix({ 'org-a': [makeOrder()] });
      const error = new Error('could not begin transaction');
      mockInTransaction.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
    });

    it('logs the error and resolves when removing the shifts fails', async () => {
      setupPretix({ 'org-a': [canceledOrder()] });
      const error = new Error('delete failed');
      mockRemoveShiftsForLostTickets.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });
  });
});

// --- syncTicketsForOrders ------------------------------------------------------------

describe('syncTicketsForOrders', () => {
  describe('when ticketing is not enabled', () => {
    it.each([[undefined], [''], ['eventbrite']])(
      'does nothing when TICKETING_PROVIDER is %p',
      async (value) => {
        setEnv('TICKETING_PROVIDER', value);

        await expect(
          syncTicketsForOrders(forOrganiser('org-a', makeOrder()))
        ).resolves.toBeUndefined();

        expect(mockInTransaction).not.toHaveBeenCalled();
        expect(mockSaveHistory).not.toHaveBeenCalled();
      }
    );

    it('does nothing when OAUTH_PROVIDER_ID is not set', async () => {
      setEnv('OAUTH_PROVIDER_ID', undefined);

      await expect(
        syncTicketsForOrders(forOrganiser('org-a', makeOrder()), true)
      ).resolves.toBeUndefined();

      expect(mockInTransaction).not.toHaveBeenCalled();
    });
  });

  describe('which orders become tickets', () => {
    it('creates one ticket per position of a paid order, for the order’s customer', async () => {
      await syncTicketsForOrders(
        forOrganiser('org-a', makeOrder({ customer: 'cust-1', positions: positions(11, 12) }))
      );

      expect(mockAddTickets).toHaveBeenCalledWith(
        [
          ['cust-1', makeTicket('org-a', 'festival-2026', 11)],
          ['cust-1', makeTicket('org-a', 'festival-2026', 12)]
        ],
        client
      );
    });

    it('uses the position’s item id as the ticket id and the order’s event as the ticket event', async () => {
      await syncTicketsForOrders(
        forOrganiser('org-a', makeOrder({ event: 'workshop', positions: positions(21) })),
        true
      );

      expect(savedTickets()).toEqual([['cust-1', makeTicket('org-a', 'workshop', 21)]]);
    });

    it.each([['n'], ['e'], ['c']])(
      'does not add tickets for orders with status "%s"',
      async (status) => {
        await syncTicketsForOrders(forOrganiser('org-a', makeOrder({ status })), true);

        expect(savedTickets()).toEqual([]);
      }
    );

    it.each([['n'], ['e']])('ignores orders with status "%s" entirely', async (status) => {
      await syncTicketsForOrders(forOrganiser('org-a', makeOrder({ status })), true);

      expect(mockRemoveTickets).toHaveBeenCalledWith([], client);
      expect(mockRemoveShiftsForLostTickets).not.toHaveBeenCalled();
    });

    it('ignores orders that are not linked to a customer account', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({ customer: null }),
          makeOrder({ code: 'DEF34', customer: 'cust-2' })
        ),
        true
      );

      expect(mockAddTickets).toHaveBeenCalledWith(
        [['cust-2', makeTicket('org-a', 'festival-2026', 11, 'DEF34')]],
        client
      );
    });

    it('ignores canceled orders that are not linked to a customer account', async () => {
      await syncTicketsForOrders(forOrganiser('org-a', canceledOrder({ customer: null })), true);

      expect(mockRemoveTickets).toHaveBeenCalledWith([], client);
      expect(mockRemoveShiftsForLostTickets).not.toHaveBeenCalled();
    });

    it('combines the tickets of several orders for the same customer, and keeps customers apart', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({ code: 'A', customer: 'cust-1', positions: positions(11) }),
          makeOrder({ code: 'B', customer: 'cust-1', event: 'workshop', positions: positions(21) }),
          makeOrder({ code: 'C', customer: 'cust-2', positions: positions(12) })
        ),
        true
      );

      expect(mockAddTickets).toHaveBeenCalledWith(
        [
          ['cust-1', makeTicket('org-a', 'festival-2026', 11, 'A')],
          ['cust-1', makeTicket('org-a', 'workshop', 21, 'B')],
          ['cust-2', makeTicket('org-a', 'festival-2026', 12, 'C')]
        ],
        client
      );
    });

    it('marks each ticket with the organiser it was paired with', async () => {
      await syncTicketsForOrders(
        [
          ...forOrganiser('org-a', makeOrder({ customer: 'cust-1', positions: positions(11) })),
          ...forOrganiser(
            'org-b',
            makeOrder({ customer: 'cust-2', event: 'meetup', positions: positions(31) })
          )
        ],
        true
      );

      expect(mockAddTickets).toHaveBeenCalledWith(
        [
          ['cust-1', makeTicket('org-a', 'festival-2026', 11)],
          ['cust-2', makeTicket('org-b', 'meetup', 31)]
        ],
        client
      );
    });

    it('removes tickets from canceled orders', async () => {
      await syncTicketsForOrders(
        forOrganiser('org-a', canceledOrder({ customer: 'cust-1', positions: positions(11) })),
        true
      );

      expect(mockRemoveTickets).toHaveBeenCalledWith(
        [['cust-1', makeTicket('org-a', 'festival-2026', 11)]],
        client
      );
      expect(savedTickets()).toEqual([]);
    });

    it('treats a canceled position of a paid order as canceled, and keeps the other positions', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({
            customer: 'cust-1',
            positions: [
              { id: 1, item: 11, canceled: false },
              { id: 2, item: 12, canceled: true }
            ]
          })
        ),
        true
      );

      expect(mockAddTickets).toHaveBeenCalledWith(
        [['cust-1', makeTicket('org-a', 'festival-2026', 11)]],
        client
      );
      expect(mockRemoveTickets).toHaveBeenCalledWith(
        [['cust-1', makeTicket('org-a', 'festival-2026', 12)]],
        client
      );
    });

    it('creates no tickets for a paid order that has no positions', async () => {
      await syncTicketsForOrders(forOrganiser('org-a', makeOrder({ positions: [] })), true);

      expect(savedTickets()).toEqual([]);
    });
  });

  describe('saving', () => {
    it('saves the tickets and the sync history in one transaction, with the same client', async () => {
      await syncTicketsForOrders(forOrganiser('org-a', makeOrder()), true);

      expect(mockInTransaction).toHaveBeenCalledTimes(1);
      expect(mockRemoveTickets.mock.calls[0][1]).toBe(client);
      expect(mockAddTickets).toHaveBeenCalledTimes(1);
      expect(mockAddTickets.mock.calls[0][1]).toBe(client);
      expect(mockSaveHistory).toHaveBeenCalledTimes(1);
      expect(mockSaveHistory.mock.calls[0][2]).toBe(client);
    });

    it('records a successful sync for the pretix provider', async () => {
      await syncTicketsForOrders(forOrganiser('org-a', makeOrder()), true);

      expect(mockSaveHistory).toHaveBeenCalledWith('pretix', 'success', client);
    });

    it('still records a successful sync when there are no orders', async () => {
      await syncTicketsForOrders([], true);

      expect(savedTickets()).toEqual([]);
      expect(mockSaveHistory).toHaveBeenCalledWith('pretix', 'success', client);
    });
  });

  describe('removing the shifts of volunteers who lose a required ticket', () => {
    it('calls removeShiftsForLostTickets when there are canceled tickets', async () => {
      await syncTicketsForOrders(
        forOrganiser('org-a', canceledOrder({ customer: 'cust-1' })),
        true
      );

      expect(mockRemoveShiftsForLostTickets).toHaveBeenCalledTimes(1);
      expect(mockRemoveShiftsForLostTickets).toHaveBeenCalledWith(
        [['cust-1', makeTicket('org-a', 'festival-2026', 11, 'ABC12')]],
        'pretix-auth',
        client
      );
    });

    it('passes the configured OAuth provider id, not the ticketing provider', async () => {
      setEnv('OAUTH_PROVIDER_ID', 'some-other-auth');

      await syncTicketsForOrders(forOrganiser('org-a', canceledOrder()), true);

      expect(mockRemoveShiftsForLostTickets.mock.calls[0][1]).toBe('some-other-auth');
    });

    it('does not check anything when there are no canceled tickets', async () => {
      await syncTicketsForOrders(forOrganiser('org-a', makeOrder({ customer: 'cust-1' })), true);

      expect(mockRemoveShiftsForLostTickets).not.toHaveBeenCalled();
    });

    it('removes canceled tickets, adds paid ones, then removes shifts, and only then records the success', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          canceledOrder({ code: 'A', customer: 'cust-1' }),
          makeOrder({ code: 'P', customer: 'cust-2' })
        ),
        true
      );

      const callOrder = [
        mockRemoveTickets,
        mockAddTickets,
        mockRemoveShiftsForLostTickets,
        mockSaveHistory
      ].map((mock) => mock.mock.invocationCallOrder[0]);
      expect(callOrder.every((n) => typeof n === 'number')).toBe(true);
      expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
      expect(mockInTransaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('failures', () => {
    // Unlike syncTickets, this does not catch: the caller decides what a failure means.
    it('rejects, and logs nothing itself, when saving the tickets fails', async () => {
      const error = new Error('insert failed');
      mockAddTickets.mockRejectedValue(error);

      await expect(syncTicketsForOrders(forOrganiser('org-a', makeOrder()), true)).rejects.toBe(
        error
      );

      expect(console.error).not.toHaveBeenCalled();
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });

    it('rejects, and does not record a success, when removing the shifts fails', async () => {
      const error = new Error('delete failed');
      mockRemoveShiftsForLostTickets.mockRejectedValue(error);

      await expect(
        syncTicketsForOrders(forOrganiser('org-a', canceledOrder({ customer: 'cust-1' })), true)
      ).rejects.toBe(error);

      expect(mockSaveHistory).not.toHaveBeenCalled();
    });

    it('rejects when the transaction itself fails', async () => {
      const error = new Error('could not begin transaction');
      mockInTransaction.mockRejectedValue(error);

      await expect(syncTicketsForOrders(forOrganiser('org-a', makeOrder()), true)).rejects.toBe(
        error
      );
    });
  });
});
