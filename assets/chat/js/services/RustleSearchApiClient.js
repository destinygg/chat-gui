// @ts-check

/**
 * @typedef {Object} RustleSearchMessage
 * @property {string} username
 * @property {string} text
 * @property {string} ts - ISO timestamp string
 */

/**
 * @typedef {Object} RustleSearchGraphQLError
 * @property {string} message
 * @property {{code?: string}} [extensions]
 */

/**
 * @typedef {Object} RustleSearchResponse
 * @property {{search: {messages: Array<RustleSearchMessage>}} | null} [data]
 * @property {Array<RustleSearchGraphQLError>} [errors]
 */

const API_URL = 'https://api-v2.rustlesearch.dev/graphql';

const SEARCH_QUERY = `query Search($input: SearchInput!) {
  search(input: $input) {
    messages { username text ts }
  }
}`;

/** @param {Date} date */
function toDateString(date) {
  return date.toISOString().split('T')[0];
}

export default class RustleSearchApiClient {
  /**
   * Fetches the user's most recent messages, newest first.
   *
   * @param {string} username
   * @param {'Destinygg'} channel
   * @param {Date} [startDate]
   * @param {Date} [endDate]
   * @returns {Promise<Array<RustleSearchMessage>>}
   * @throws {Error}
   */
  async getLogs(username, channel, startDate, endDate) {
    const input = {
      username,
      channel,
      ...(startDate && { startDate: toDateString(startDate) }),
      ...(endDate && { endDate: toDateString(endDate) }),
    };

    // The API allows any origin (`Access-Control-Allow-Origin: *`) only for
    // anonymous requests, so it must not be sent cookies.
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ query: SEARCH_QUERY, variables: { input } }),
    });

    if (response.status === 429) {
      throw new Error('Too many requests to RustleSearch, try again shortly');
    }

    /** @type {RustleSearchResponse | null} */
    let data;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    // GraphQL reports errors in the body, usually with a 200 status.
    const error = data?.errors?.[0];
    if (error) {
      throw new Error(error.message);
    }
    if (!response.ok || !data?.data?.search) {
      throw new Error(`RustleSearch is unavailable (HTTP ${response.status})`);
    }

    return data.data.search.messages;
  }
}
