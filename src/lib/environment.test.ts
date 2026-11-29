import { isTicketingEnabled } from './environment';

// --- Environment ---------------------------------------------------------------

const ENV_KEYS = ['TICKETING_PROVIDER', 'OAUTH_PROVIDER_ID'] as const;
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

describe('isTicketingEnabled', () => {
  it.each([
    { provider: undefined, auth: 'auth', enabled: false },
    { provider: '', auth: 'auth', enabled: false },
    { provider: 'eventbrite', auth: 'auth', enabled: false },
    { provider: 'pretix', auth: 'auth', enabled: true },
    { provider: 'pretix', auth: undefined, enabled: false }
  ])(
    'returns $enabled when TICKETING_PROVIDER is $provider and OAUTH_PROVIDER_ID is $auth',
    ({ provider, auth, enabled }) => {
      setEnv('TICKETING_PROVIDER', provider);
      setEnv('OAUTH_PROVIDER_ID', auth);
      expect(isTicketingEnabled()).toBe(enabled);
    }
  );
});
