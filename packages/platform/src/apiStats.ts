/** Per minute, a hash with `requests` and `errors`. The API writes it and the worker's self-alerts read it. */
export const apiStatsKey = (epochMinute: number) => `stats:api:${epochMinute}`;
export const API_STATS_TTL_SECONDS = 15 * 60;
