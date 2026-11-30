import 'zone.js';
import { EnvironmentProviders, Provider, provideZoneChangeDetection } from '@angular/core';

/** Angular 19 app: classic zone.js change detection (the default for this major). */
export const changeDetectionProviders: Array<Provider | EnvironmentProviders> = [provideZoneChangeDetection({ eventCoalescing: true })];
