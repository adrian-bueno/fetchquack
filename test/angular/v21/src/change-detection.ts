import { EnvironmentProviders, Provider, provideZonelessChangeDetection } from '@angular/core';

/** Angular 21 app: zoneless change detection (the default for this major), no zone.js installed. */
export const changeDetectionProviders: Array<Provider | EnvironmentProviders> = [provideZonelessChangeDetection()];
