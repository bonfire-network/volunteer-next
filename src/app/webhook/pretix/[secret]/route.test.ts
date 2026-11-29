/**
 * @jest-environment node
 */

import { NextRequest } from 'next/server';
import { syncTicketsForOrders } from '@/lib/ticketing';
import { getOrder } from '@/service/pretix-service';
import { POST } from './route';

// --- Mocks -----------------------------------------------------------------

jest.mock('@/lib/ticketing', () => ({ syncTicketsForOrders: jest.fn() }));
jest.mock('@/service/pretix-service', () => ({ getOrder: jest.fn() }));

const mockSync = syncTicketsForOrders as unknown as jest.Mock;
const mockGetOrder = getOrder as unknown as jest.Mock;

// --- Environment ---------------------------------------------------------------

const SECRET = 'correct-horse-battery';
const originalSecret = process.env.TICKETING_SECRET;
const originalOrganiser = process.env.PRETIX_ORGANISER;

/** Sets TICKETING_SECRET, or removes it. (Assigning undefined would store the string "undefined".) */
const setSecret = (value?: string) => {
  if (value === undefined) {
    delete process.env.TICKETING_SECRET;
  } else {
    process.env.TICKETING_SECRET = value;
  }
};

/** Sets PRETIX_ORGANISER, or removes it. (Assigning undefined would store the string "undefined".) */
const setOrganiser = (value?: string) => {
  if (value === undefined) {
    delete process.env.PRETIX_ORGANISER;
  } else {
    process.env.PRETIX_ORGANISER = value;
  }
};

// --- Helpers -----------------------------------------------------------------

const ORDER = { code: 'ABC12', event: 'fest', status: 'p', customer: 'cust-1', positions: [] };

const webhook = (overrides: Record<string, unknown> = {}) => ({
  notification_id: 1,
  organizer: 'acme',
  event: 'fest',
  code: 'ABC12',
  action: 'pretix.event.order.paid',
  ...overrides
});

const makeRequest = (body: unknown, secret: string) =>
  new NextRequest(`http://localhost/webhook/pretix/${encodeURIComponent(secret)}`, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });

/**
 * Calls the route the way Next does: the request, plus a context whose params is a promise.
 * A string body is sent as is, which lets tests send invalid JSON.
 */
const callRoute = (request: NextRequest, secret: string) =>
  POST(request, { params: Promise.resolve({ secret }) } as Parameters<typeof POST>[1]);

const post = (body: unknown, secret: string = SECRET) =>
  callRoute(makeRequest(body, secret), secret);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  setSecret(SECRET);
  setOrganiser(originalOrganiser);
  mockGetOrder.mockResolvedValue(ORDER);
  mockSync.mockResolvedValue(undefined);
});

afterAll(() => {
  setSecret(originalSecret);
  jest.restoreAllMocks();
});

// --- Tests -----------------------------------------------------------------------

describe('POST (pretix webhook)', () => {
  describe('authentication', () => {
    const expectRejected = async (response: Response) => {
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        message: 'Invalid request payload',
        error: 'Invalid secret'
      });
      expect(mockGetOrder).not.toHaveBeenCalled();
      expect(mockSync).not.toHaveBeenCalled();
    };

    it('accepts a request whose secret matches TICKETING_SECRET', async () => {
      const response = await post(webhook(), SECRET);

      expect(response.status).toBe(200);
      expect(mockSync).toHaveBeenCalledTimes(1);
    });

    it('rejects a request whose secret does not match', async () => {
      await expectRejected(await post(webhook(), 'wrong-secret'));
    });

    it.each([
      ['a prefix of the secret', SECRET.slice(0, -1)],
      ['the secret with extra characters', `${SECRET}x`],
      ['the secret in a different case', SECRET.toUpperCase()],
      ['the secret with surrounding whitespace', ` ${SECRET} `]
    ])('rejects %s', async (_label, secret) => {
      await expectRejected(await post(webhook(), secret));
    });

    it('rejects every request when TICKETING_SECRET is not set', async () => {
      setSecret(undefined);

      await expectRejected(await post(webhook(), SECRET));
      await expectRejected(await post(webhook(), 'undefined'));
    });

    it('reads TICKETING_SECRET on each request, not once at import time', async () => {
      setSecret('rotated-secret');

      await expectRejected(await post(webhook(), SECRET));
      mockGetOrder.mockClear();
      mockSync.mockClear();

      const response = await post(webhook(), 'rotated-secret');
      expect(response.status).toBe(200);
      expect(mockSync).toHaveBeenCalledTimes(1);
    });

    it('checks the secret before reading the body', async () => {
      const request = makeRequest(webhook(), 'wrong-secret');

      await expectRejected(await callRoute(request, 'wrong-secret'));

      expect(request.bodyUsed).toBe(false);
    });

    it('reports the bad secret, not the bad JSON, when both are wrong', async () => {
      await expectRejected(await post('not json', 'wrong-secret'));
    });

    it('rejects a wrong secret even for actions that do not concern tickets', async () => {
      await expectRejected(await post(webhook({ action: 'pretix.event.checkin' }), 'wrong-secret'));
    });

    it('rejects an empty secret even when TICKETING_SECRET is empty', async () => {
      setSecret('');

      await expectRejected(await post(webhook(), ''));
    });
  });

  describe.each([
    ['pretix.event.order.paid'],
    ['pretix.event.order.canceled'],
    ['pretix.event.order.reactivated']
  ])('for the action "%s"', (action) => {
    it('fetches the order named in the payload', async () => {
      await post(webhook({ action, organizer: 'acme', event: 'fest', code: 'XYZ99' }));

      expect(mockGetOrder).toHaveBeenCalledTimes(1);
      expect(mockGetOrder).toHaveBeenCalledWith('acme', 'fest', 'XYZ99');
    });

    it('syncs the fetched order, paired with the organiser from the payload', async () => {
      await post(webhook({ action, organizer: 'acme' }));

      expect(mockSync).toHaveBeenCalledTimes(1);
      expect(mockSync).toHaveBeenCalledWith([{ order: ORDER, organiser: 'acme' }]);
    });

    it('responds 200 with an ok message', async () => {
      const response = await post(webhook({ action }));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ message: 'ok' });
    });
  });

  it('fetches the order before syncing it', async () => {
    await post(webhook());

    expect(mockGetOrder.mock.invocationCallOrder[0]).toBeLessThan(
      mockSync.mock.invocationCallOrder[0]
    );
  });

  it('does nothing for orders unrelated to the PRETIX_ORGANISER', async () => {
    setOrganiser('different-org');
    const response = await post(webhook());

    expect(response.status).toBe(200);
    expect(mockSync).not.toHaveBeenCalled();
  });

  describe('actions that do not concern tickets', () => {
    it.each([
      ['pretix.event.order.placed'],
      ['pretix.event.order.expired'],
      ['pretix.event.checkin'],
      ['something.unknown'],
      ['']
    ])('acknowledges "%s" without fetching or syncing anything', async (action) => {
      const response = await post(webhook({ action }));

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ message: 'ok' });
      expect(mockGetOrder).not.toHaveBeenCalled();
      expect(mockSync).not.toHaveBeenCalled();
    });

    it('acknowledges a payload with no action at all', async () => {
      const withoutAction: Record<string, unknown> = webhook();
      delete withoutAction.action;

      const response = await post(withoutAction);

      expect(response.status).toBe(200);
      expect(mockSync).not.toHaveBeenCalled();
    });
  });

  describe('bad requests', () => {
    it('responds 400 with the parse error when the body is not valid JSON', async () => {
      const response = await post('not json');

      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.message).toBe('Invalid request payload');
      expect(typeof body.error).toBe('string');
      expect(body.error).not.toBe('Invalid secret');
      expect(body.error.length).toBeGreaterThan(0);
      expect(mockGetOrder).not.toHaveBeenCalled();
      expect(mockSync).not.toHaveBeenCalled();
    });

    it('responds 400 when the body is empty', async () => {
      const response = await post('');

      expect(response.status).toBe(400);
      expect(mockSync).not.toHaveBeenCalled();
    });

    it('responds 400 when the JSON body is null', async () => {
      const response = await post('null');

      expect(response.status).toBe(400);
      expect(mockSync).not.toHaveBeenCalled();
    });
  });

  describe('failures downstream', () => {
    // These document the current behavior: every failure, including internal ones, is a 400.
    it('responds 400 with the error message when the order cannot be fetched', async () => {
      mockGetOrder.mockRejectedValue(new Error('Pretix call failed: 404 Not Found'));

      const response = await post(webhook());

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        message: 'Invalid request payload',
        error: 'Pretix call failed: 404 Not Found'
      });
      expect(mockSync).not.toHaveBeenCalled();
    });

    it('responds 400 with the error message when the sync fails', async () => {
      mockSync.mockRejectedValue(new Error('could not begin transaction'));

      const response = await post(webhook());

      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({
        message: 'Invalid request payload',
        error: 'could not begin transaction'
      });
    });
  });
});
