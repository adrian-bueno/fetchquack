import { bootstrapApplication } from '@angular/platform-browser';
import { VERSION } from '@angular/core';

import { AppComponent } from './app.component';
import { appConfig } from './app.config';
import { installHarness } from './harness';

bootstrapApplication(AppComponent, appConfig)
  .then((appRef) => installHarness(appRef.injector, VERSION.full))
  .catch((error) => {
    (window as any).ngxHarnessError = String(error?.stack ?? error);
    console.error(error);
  });
