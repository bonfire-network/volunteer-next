/**
 * Functions that check environment variables
 * @since 2026-11-28
 * @author Michael Townsend <@continuities>
 */

/**
 * Checks whether ticketing integration is enabled
 * Currently only supports pretix
 * @returns Whether ticketing is enabled
 */
export const isTicketingEnabled = () => {
  // For now, 'pretix' is the only implemented provider
  return process.env.TICKETING_PROVIDER === 'pretix';
};
