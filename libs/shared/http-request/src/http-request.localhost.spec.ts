import { once } from 'node:events';
import { createServer } from 'node:http';

import { httpRequest } from './http-request';

describe('httpRequest Node transport', () => {
  it('should send JSON and return both successful and rejected HTTP responses', async () => {
    const server = createServer((request, response) => {
      response.setHeader('content-type', 'application/json');

      if (request.method === 'POST' && request.url === '/accepted') {
        request.pipe(response);

        return;
      }

      response.writeHead(422).end('{"error":"invalid request"}');
    }).listen(0, 'localhost');

    await once(server, 'listening');
    try {
      const address = server.address();

      if (!address || typeof address === 'string') {
        throw new Error('Expected a local TCP address');
      }

      const baseURL = `http://localhost:${address.port}`;
      const data = { documentId: 'synthetic-mass-id', resultStatus: 'PASSED' };

      await expect(
        httpRequest({
          baseURL,
          data,
          method: 'POST',
          proxy: false,
          url: '/accepted',
        }),
      ).resolves.toMatchObject({ data, status: 200 });
      await expect(
        httpRequest({
          baseURL,
          method: 'POST',
          proxy: false,
          url: '/rejected',
        }),
      ).resolves.toMatchObject({
        data: { error: 'invalid request' },
        status: 422,
      });
    } finally {
      const closed = once(server, 'close');

      server.close();
      await closed;
    }
  });
});
