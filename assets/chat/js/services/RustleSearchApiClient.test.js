// @ts-check

import fetchMock from 'jest-fetch-mock';
import RustleSearchApiClient from './RustleSearchApiClient';

const API_URL = 'https://api-v2.rustlesearch.dev/graphql';

function requestBody() {
  const [, init] = fetchMock.mock.calls[0];
  return JSON.parse(/** @type {string} */ (init?.body));
}

describe('RustleSearchApiClient', () => {
  let apiClient;

  beforeEach(() => {
    apiClient = new RustleSearchApiClient();
    fetchMock.resetMocks();
  });

  describe('getLogs', () => {
    it('should fetch and return messages successfully with all parameters', async () => {
      const messages = [
        {
          username: 'testuser',
          text: 'Another message',
          ts: '2024-01-15T11:00:00Z',
        },
        {
          username: 'testuser',
          text: 'Hello world',
          ts: '2024-01-15T10:30:00Z',
        },
      ];
      fetchMock.mockResponseOnce(
        JSON.stringify({ data: { search: { messages } } }),
      );

      const result = await apiClient.getLogs(
        'testuser',
        'Destinygg',
        new Date('2020-01-01'),
        new Date('2024-01-15'),
      );

      expect(fetchMock).toHaveBeenCalledWith(
        API_URL,
        expect.objectContaining({
          method: 'POST',
          credentials: 'omit',
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      expect(requestBody().query).toContain('search(input: $input)');
      expect(requestBody().variables).toEqual({
        input: {
          username: 'testuser',
          channel: 'Destinygg',
          startDate: '2020-01-01',
          endDate: '2024-01-15',
        },
      });
      expect(result).toEqual(messages);
    });

    it('should leave the dates out when none are given', async () => {
      fetchMock.mockResponseOnce(
        JSON.stringify({ data: { search: { messages: [] } } }),
      );

      const result = await apiClient.getLogs('testuser', 'Destinygg');

      expect(requestBody().variables).toEqual({
        input: { username: 'testuser', channel: 'Destinygg' },
      });
      expect(result).toEqual([]);
    });

    it('should throw the GraphQL error message', async () => {
      fetchMock.mockResponseOnce(
        JSON.stringify({
          data: null,
          errors: [
            {
              message: 'Insufficient permissions.',
              extensions: { code: 'FORBIDDEN' },
            },
          ],
        }),
      );

      await expect(apiClient.getLogs('testuser', 'Destinygg')).rejects.toThrow(
        'Insufficient permissions.',
      );
    });

    it('should report rate limiting', async () => {
      fetchMock.mockResponseOnce('', { status: 429 });

      await expect(apiClient.getLogs('testuser', 'Destinygg')).rejects.toThrow(
        'Too many requests',
      );
    });

    it('should report an unavailable API when the response is not JSON', async () => {
      fetchMock.mockResponseOnce('', { status: 404 });

      await expect(apiClient.getLogs('testuser', 'Destinygg')).rejects.toThrow(
        'RustleSearch is unavailable (HTTP 404)',
      );
    });
  });
});
