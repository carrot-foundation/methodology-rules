import { type AxiosInstance, create as createAxios } from 'axios';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';

import { AwsHttpService } from './aws-http.service';
import * as awsHelpers from './aws-http.service.helpers';

vi.mock('@carrot-fndn/shared/env', () => ({
  getAwsRegion: () => 'us-east-1',
}));

vi.mock('./aws-http.service.helpers', () => ({
  signRequest: vi.fn(),
}));

describe('HttpService', () => {
  let service: AwsHttpService;
  let mockAxios: vi.Mocked<AxiosInstance>;

  beforeEach(() => {
    mockAxios = {
      request: vi.fn(),
    } as unknown as vi.Mocked<AxiosInstance>;

    vi.mocked(awsHelpers.signRequest).mockResolvedValue({
      body: { data: 'signed' },
      headers: { Authorization: 'AWS4-HMAC-SHA256' },
    } as never);

    service = new AwsHttpService(mockAxios);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('post', () => {
    it('should send the signed body and headers through the Node transport', async () => {
      const receiveHeaders = vi.fn<(headers: IncomingHttpHeaders) => void>();
      const server = createServer((request, response) => {
        receiveHeaders(request.headers);
        request.pipe(response);
      }).listen(0, 'localhost');

      await once(server, 'listening');

      try {
        const address = server.address();

        if (!address || typeof address === 'string') {
          throw new Error('Expected a local TCP address');
        }

        const body = '{"match": {"key":"value"}}';
        const headers = {
          authorization: 'synthetic-signature',
          'content-type': 'application/json',
          host: 'audit.example',
        };
        vi.mocked(awsHelpers.signRequest).mockResolvedValueOnce({
          body,
          headers,
          hostname: 'audit.example',
          method: 'POST',
          path: '/documents/check-duplicates',
          protocol: 'https',
        });

        const httpService = new AwsHttpService(
          createAxios({ proxy: false, responseType: 'text' }),
        );

        await expect(
          httpService['post'](
            `http://localhost:${address.port}/documents/check-duplicates`,
            { match: { key: 'value' } },
          ),
        ).resolves.toBe(body);
        expect(receiveHeaders).toHaveBeenCalledWith(
          expect.objectContaining(headers),
        );
      } finally {
        const closed = once(server, 'close');

        server.close();
        await closed;
      }
    });

    it('should successfully make a POST request', async () => {
      const mockResponse = { success: true };

      mockAxios.request.mockResolvedValueOnce({ data: mockResponse });

      const result = await service['post']('https://api.example.com', {
        data: 'test',
      });

      expect(result).toEqual(mockResponse);
      expect(mockAxios.request).toHaveBeenCalledWith({
        data: { data: 'signed' },
        headers: { Authorization: 'AWS4-HMAC-SHA256' },
        method: 'POST',
        url: 'https://api.example.com',
      });

      expect(awsHelpers.signRequest).toHaveBeenCalledWith(
        {
          body: { data: 'test' },
          method: 'POST',
          query: undefined,
          url: expect.any(URL),
        },
        'us-east-1',
      );
    });

    it('should throw error when request fails', async () => {
      mockAxios.request.mockRejectedValueOnce(new Error('Request failed'));

      await expect(
        service['post']('https://api.example.com', { data: 'test' }),
      ).rejects.toThrow('AWS HTTP POST request failed: Request failed');
    });

    it('should throw original error when non-Error object is thrown', async () => {
      const nonErrorObject = { message: 'Custom error' };

      mockAxios.request.mockRejectedValueOnce(nonErrorObject);

      await expect(
        service['post']('https://api.example.com', { data: 'test' }),
      ).rejects.toBe(nonErrorObject);
    });
  });

  describe('signRequest', () => {
    it('should handle GET requests differently', async () => {
      await service['signRequest']({
        dto: { data: 'test' },
        method: 'GET',
        url: 'https://api.example.com',
      });

      expect(awsHelpers.signRequest).toHaveBeenCalledWith(
        {
          body: undefined,
          method: 'GET',
          query: { data: 'test' },
          url: expect.any(URL),
        },
        'us-east-1',
      );
    });

    it('should handle non-GET requests correctly', async () => {
      await service['signRequest']({
        dto: { data: 'test' },
        method: 'PUT',
        url: 'https://api.example.com',
      });

      expect(awsHelpers.signRequest).toHaveBeenCalledWith(
        {
          body: { data: 'test' },
          method: 'PUT',
          query: undefined,
          url: expect.any(URL),
        },
        'us-east-1',
      );
    });
  });
});
