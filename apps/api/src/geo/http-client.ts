import { Injectable } from '@nestjs/common';

export const HTTP_CLIENT = Symbol('HTTP_CLIENT');

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** Thin injectable wrapper around the global `fetch` so tests can stub it. */
@Injectable()
export class HttpClient {
  fetch: FetchFn = (input, init) => fetch(input, init);
}
