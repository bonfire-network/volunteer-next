// --- Environment ---------------------------------------------------------------

const ENV_KEYS = ['TICKETING_PROVIDER'] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

/** Sets an environment variable, or removes it. (Assigning undefined would store the string "undefined".) */
const setEnv = (key: (typeof ENV_KEYS)[number], value?: string) => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

afterAll(() => {
  ENV_KEYS.forEach((key) => setEnv(key, originalEnv[key]));
  jest.restoreAllMocks();
});

// --- isTicketingEnabled -------------------------------------------------------------------

import { isTicketingEnabled } from './environment';

describe('isTicketingEnabled', () => {
  it.each([
    { provider: undefined, enabled: false },
    { provider: '', enabled: false },
    { provider: 'eventbrite', enabled: false },
    { provider: 'pretix', enabled: true }
  ])('returns $enabled when TICKETING_PROVIDER is $provider', ({ provider, enabled }) => {
    setEnv('TICKETING_PROVIDER', provider);
    expect(isTicketingEnabled()).toBe(enabled);
  });
});
