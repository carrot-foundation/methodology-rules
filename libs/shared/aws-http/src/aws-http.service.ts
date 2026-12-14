import type { AnyObject, Uri } from '@carrot-fndn/shared/types';
import type { AxiosInstance } from 'axios';

import { getAwsRegion } from '@carrot-fndn/shared/env';

import { signRequest, type SignRequestInput } from './aws-http.service.helpers';

type Body = Required<SignRequestInput['body']>;

export class AwsHttpService {
  constructor(readonly httpService: AxiosInstance) {}

  protected async post<Response, DTO extends Body = AnyObject>(
    url: Uri,
    dto: DTO,
  ): Promise<Response> {
    try {
      const { headers, ...signedRequest } = await signRequest(
        { body: dto, method: 'POST', url: new URL(url) },
        getAwsRegion(),
      );

      const { data } = await this.httpService.request<Response>({
        data: signedRequest.body as unknown,
        headers,
        method: 'POST',
        url,
      });

      return data;
    } catch (error) {
      if (error instanceof Error) {
        throw new TypeError(`AWS HTTP POST request failed: ${error.message}`);
      }

      throw error;
    }
  }
}
