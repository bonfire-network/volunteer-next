/**
 * Service for interacting with the Pretix API
 * @since 2026-11-22
 * @author Michael Townsend <@continuities>
 */

const { PRETIX_API_KEY, PRETIX_HOST, PRETIX_ORGANISER, NODE_ENV } = process.env;

const ORDER_FIELDS = [
  'status',
  'customer',
  'event',
  'code',
  'positions.item',
  'positions.canceled'
];

const stripSlashes = (host: string) => host.replace(/\/+$/, '');

const doFetch = async <T>(uri: string | URL): Promise<WithTimestamp<T>> => {
  const result = await fetch(uri, {
    headers: {
      Authorization: `Token ${PRETIX_API_KEY}`,
      Accept: 'application/json'
    }
  });
  if (!result.ok) {
    throw new Error(`Pretix call to ${uri} failed: ${result.status} ${result.statusText}`);
  }

  const timestamp = result.headers.get('X-Page-Generated') ?? new Date().toISOString();
  const data = await result.json();

  return {
    timestamp,
    data
  };
};

const buildUrl = (uri: string, params: Record<string, string | string[]>): URL => {
  const url = new URL(uri);
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) {
      for (const vi of v) {
        url.searchParams.append(k, vi);
      }
    } else {
      url.searchParams.set(k, v);
    }
  }
  return url;
};

const getListFromPretix = async <T>(
  endpoint: string,
  params: Record<string, string | string[]> = {}
): Promise<WithTimestamp<T[]>> => {
  if (!PRETIX_API_KEY) {
    throw new Error('PRETIX_API_KEY missing in environment');
  }
  if (!PRETIX_HOST) {
    throw new Error('PRETIX_HOST missing in environment');
  }

  const results: T[] = [];
  const url = buildUrl(`${stripSlashes(PRETIX_HOST)}/api/v1/${endpoint}`, params);

  let timestamp = '';
  for (let uri: string | URL | null = url; uri; ) {
    const res: WithTimestamp<Paginated<T>> = await doFetch(uri);
    results.push(...res.data.results);
    uri = res.data.next;
    if (uri && new URL(uri).origin !== stripSlashes(PRETIX_HOST)) {
      throw new Error('Pretix pagination is redirecting outside of PRETIX_HOST');
    }
    timestamp = res.timestamp;
  }

  return { data: results, timestamp };
};

const getFromPretix = async <T>(
  endpoint: string,
  params: Record<string, string | string[]> = {}
): Promise<T> => {
  if (!PRETIX_API_KEY) {
    throw new Error('PRETIX_API_KEY missing in environment');
  }
  if (!PRETIX_HOST) {
    throw new Error('PRETIX_HOST missing in environment');
  }
  const url = buildUrl(`${stripSlashes(PRETIX_HOST)}/api/v1/${endpoint}`, params);
  return (await doFetch<T>(url)).data;
};

const withOrganiser =
  <T>(endpoint: string, params: Record<string, string | string[]> = {}) =>
  async (organiser?: string): Promise<T[]> => {
    if (organiser) {
      return (
        await getListFromPretix<T>(
          `organizers/${encodeURIComponent(organiser)}/${endpoint}`,
          params
        )
      ).data;
    }
    const organisers = await getOrganisers();
    return (
      await Promise.all(
        organisers.map<Promise<T[]>>(
          async ({ slug }) =>
            (
              await getListFromPretix<T>(
                `organizers/${encodeURIComponent(slug)}/${endpoint}`,
                params
              )
            ).data
        )
      )
    ).flat();
  };

/**
 * Fetches a single organiser from Pretix
 * @param organiser - Organiser slug to fetch data for
 * @returns A PretixOrganiser
 */
export const getOrganiser = async (organiser: TicketOrganiser): Promise<PretixOrganiser> =>
  await getFromPretix(`organizers/${encodeURIComponent(organiser)}`);

/**
 * Fetches a list of all Organisers from Pretix
 * @returns An array of PretixOrganisers
 */
export const getOrganisers = async (): Promise<PretixOrganiser[]> =>
  (await getListFromPretix<PretixOrganiser>('organizers')).data;

/**
 * Fetches a list of all Events from Pretix
 * @param organiser? - Optional Organiser slug to fetch events for. If omitted, fetches for all organisers
 * @returns An array of PretixEvents
 */
export const getEvents = withOrganiser<PretixEvent>('events');

/**
 * Fetches a list of all Customers from Pretix
 * @param organiser? - Optional Organiser slug to fetch customers for. If omitted, fetches for all organisers
 * @returns An array of PretixCustomers
 */
export const getCustomers = withOrganiser<PretixCustomer>('customers');

/**
 * Fetches a list of all Orders from Pretix
 * @param organiser - Organiser slug to fetch orders for
 * @param event - Optional event slug to fetch orders for. Otherwise fetches across all events
 * @param since - Optional ISO-8601 datetime. If provided, fetches only Orders modified since this time.
 * @returns An array of PretixOrders
 */
export const getOrders = async ({
  organiser,
  event,
  since
}: {
  organiser: TicketOrganiser;
  event?: TicketEvent;
  since?: DatetimeString;
}): Promise<WithTimestamp<PretixOrder[]>> => {
  const options: Record<string, string | string[]> = {
    include_canceled_positions: 'true',
    include: ORDER_FIELDS
  };
  const eventComponent = event ? `/events/${encodeURIComponent(event)}` : '';
  if (since) {
    options.modified_since = since;
  }
  if (NODE_ENV === 'production') {
    options.testmode = 'false';
  }
  return getListFromPretix(
    `organizers/${encodeURIComponent(organiser)}${eventComponent}/orders`,
    options
  );
};

/**
 * Fetches a single Order by its organiser, event, and code
 * @param organiser Organiser slug of the Order
 * @param event Event slug of the Order
 * @param code Code of the Order
 * @returns
 */
export const getOrder = async (
  organiser: TicketOrganiser,
  event: TicketEvent,
  code: TicketOrderCode
): Promise<PretixOrder> => {
  const options: Record<string, string | string[]> = {
    include_canceled_positions: 'true',
    include: ORDER_FIELDS
  };
  if (NODE_ENV === 'production') {
    options.testmode = 'false';
  }
  return getFromPretix(
    `organizers/${encodeURIComponent(organiser)}/events/${encodeURIComponent(event)}/orders/${encodeURIComponent(code)}`,
    options
  );
};

/**
 * Fetches a list of all Items from Pretix
 * @param organiser - Organiser slug to fetch orders for
 * @param event - Event slug to fetch orders for
 * @returns An array of PretixItems
 */
export const getItems = async (
  organiser: TicketOrganiser,
  event: TicketEvent
): Promise<PretixItem[]> =>
  (
    await getListFromPretix<PretixItem>(
      `organizers/${encodeURIComponent(organiser)}/events/${encodeURIComponent(event)}/items`
    )
  ).data;
/**
 * Generates a TicketingContext using the Pretix API
 * @returns A TicketingContext loaded from the Pretix API
 */
export const getTicketingContext = async (): Promise<TicketingContext | undefined> => {
  const organisersData = PRETIX_ORGANISER
    ? [await getOrganiser(PRETIX_ORGANISER)]
    : await getOrganisers();

  try {
    return {
      provider: 'pretix',
      organisers: Object.fromEntries(
        await Promise.all(
          organisersData.map<Promise<[TicketOrganiser, TicketingOrganiserContext]>>(async (o) => [
            o.slug,
            {
              name: o.name,
              events: Object.fromEntries(
                await Promise.all(
                  (await getEvents(o.slug)).map<Promise<[TicketEvent, TicketingEventContext]>>(
                    async (e) => [
                      e.slug,
                      {
                        name: e.name,
                        items: Object.fromEntries(
                          (await getItems(o.slug, e.slug)).map<[TicketId, MultilingualString]>(
                            (item) => [Number(item.id), item.name]
                          )
                        )
                      }
                    ]
                  )
                )
              )
            }
          ])
        )
      )
    };
  } catch (e) {
    console.error('Fetching Pretix context failed', e);
    return undefined;
  }
};
