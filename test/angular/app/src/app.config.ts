import { type ApplicationConfig, InjectionToken, inject } from '@angular/core';
import { provideNgxHttpClient } from 'fetchquack/ngx';
import type { HttpInterceptorFn } from 'fetchquack';

import { changeDetectionProviders } from './change-detection';

/** Mock server URL, passed by the e2e tests as `?api=<url>`. */
export const API_URL = new InjectionToken<string>('API_URL');

export const apiUrl: string = new URLSearchParams(location.search).get('api') ?? 'http://localhost:3000';

/** Global interceptor that relies on inject() — only works if fetchquack/ngx runs it in an injection context. */
const injectedHeaderInterceptor: HttpInterceptorFn = (ctx, next) => {
  const api = inject(API_URL);
  if (ctx.url.startsWith(api)) {
    ctx.headers['X-Global-Inject'] = 'ok';
  }
  return next(ctx);
};

export const appConfig: ApplicationConfig = {
  providers: [
    ...changeDetectionProviders,
    { provide: API_URL, useValue: apiUrl },
    provideNgxHttpClient({ globalInterceptors: [injectedHeaderInterceptor] }),
  ],
};
