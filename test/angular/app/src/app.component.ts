import { Component, DestroyRef, inject, signal } from '@angular/core';
import { fetchSignal, NgxHttpClient } from 'fetchquack/ngx';
import { take } from 'rxjs';

import { API_URL } from './app.config';

/**
 * Renders SSE events through a signal, and a fetchSignal() result. Used to check that change detection
 * picks up values emitted by fetchquack/ngx (with zone.js and zoneless).
 */
@Component({
  selector: 'app-root',
  standalone: true,
  template: `
    <h1>fetchquack Angular harness</h1>
    <button id="start-sse" (click)="startSse()">Start SSE</button>
    <p id="sse-count">events: {{ count() }}</p>
    <p id="sse-last">last: {{ last() }}</p>
    <button id="load-greeting" (click)="greeting.reload()">Load greeting</button>
    <p id="greeting-status">status: {{ greeting.status() }}</p>
    <p id="greeting">{{ greeting.value()?.message }}</p>
  `,
})
export class AppComponent {
  private readonly http = inject(NgxHttpClient);
  private readonly api = inject(API_URL);
  private readonly destroyRef = inject(DestroyRef);

  readonly count = signal(0);
  readonly last = signal('');

  /** fetchSignal in a field initializer: rendered from a template without any manual subscription. */
  readonly greeting = fetchSignal<{ message: string }>({ method: 'GET', url: `${this.api}/json` }, { immediate: false });

  startSse(): void {
    const subscription = this.http
      .sse<{ message: string }>({ method: 'GET', url: `${this.api}/sse?count=3&delay=20`, parseJson: true })
      .pipe(take(3))
      .subscribe((event) => {
        this.count.update((n) => n + 1);
        this.last.set(String(event.data?.message ?? event.data));
      });
    this.destroyRef.onDestroy(() => subscription.unsubscribe());
  }
}
