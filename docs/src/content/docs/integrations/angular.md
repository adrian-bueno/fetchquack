---
title: Angular Integration
description: RxJS integration with dependency injection support for Angular 17+
---

fetchquack provides seamless Angular integration with RxJS Observable support and full dependency injection context for interceptors.

## Installation

```bash
npm install fetchquack
```

fetchquack requires:
- Angular 17.0.0 or higher
- RxJS 7.0.0 or higher

These are peer dependencies and should already be in your Angular project.

## Setup

Configure fetchquack in your `app.config.ts`:

```typescript
import { ApplicationConfig } from '@angular/core';
import { provideNgxHttpClient } from 'fetchquack/ngx';

export const appConfig: ApplicationConfig = {
  providers: [
    provideNgxHttpClient({
      baseUrl: 'https://api.example.com/v1', // optional, for relative URLs
      retry: 2,                              // optional, default retry for fetch() (idempotent methods)
      globalInterceptors: [
        // Add your interceptors here
      ]
    })
  ]
};
```

Calling `provideNgxHttpClient()` is optional. Without it, `NgxHttpClient` still works but without global interceptors. When called, it registers a configured `HttpClient` instance with Angular's DI system.

### A different client for a lazy route

`provideNgxHttpClient()` also works in a lazy route's `providers` (or a lazy `NgModule`'s). `NgxHttpClient` and the
[signal helpers](#signal-helpers) used under that route then get the route's client, and the rest of the app keeps the root one:

```typescript
// admin.routes.ts
export const ADMIN_ROUTES: Routes = [{
  path: '',
  providers: [
    provideNgxHttpClient({ baseUrl: '/admin-api', globalInterceptors: [adminAuthInterceptor] })
  ],
  loadComponent: () => import('./admin.component')
}];
```

The route's client **replaces** the root one, it doesn't extend it: the root's global interceptors don't run for its requests.
List them again in the route's `globalInterceptors` if you need them there.

## Using NgxHttpClient

Inject `NgxHttpClient` in your components or services:

```typescript
import { Component, inject, signal } from '@angular/core';
import { NgxHttpClient } from 'fetchquack/ngx';

@Component({
  selector: 'app-user-list',
  template: `
    <div *ngFor="let user of users()">
      {{ user.name }}
    </div>
  `
})
export class UserListComponent {
  private http = inject(NgxHttpClient);
  users = signal<User[]>([]);
  
  async ngOnInit() {
    const users = await this.http.fetch<User[]>({
      method: 'GET',
      url: '/api/users'
    });
    this.users.set(users);
  }
}
```

## Promise-based Requests

Use async/await for simple requests. This is the default behavior:

```typescript
@Component({...})
export class UserComponent {
  private http = inject(NgxHttpClient);
  user = signal<User | null>(null);
  
  async loadUser(id: number) {
    try {
      const user = await this.http.fetch<User>({
        method: 'GET',
        url: `/api/users/${id}`
      });
      this.user.set(user);
    } catch (error) {
      console.error('Failed to load user:', error);
    }
  }
  
  async createUser(userData: CreateUserDto) {
    return this.http.fetch<User>({
      method: 'POST',
      url: '/api/users',
      body: userData
    });
  }
}
```

## Observable-based Requests

Add `returnObservable: true` to get an Observable instead of a Promise. The Observable automatically aborts the request when unsubscribed:

```typescript
import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

@Component({...})
export class UserComponent {
  private http = inject(NgxHttpClient);
  private destroyRef = inject(DestroyRef);
  user = signal<User | null>(null);
  
  loadUser(id: number) {
    this.http.fetch<User>({
      method: 'GET',
      url: `/api/users/${id}`,
      returnObservable: true  // Returns Observable<User>
    }).pipe(
      takeUntilDestroyed(this.destroyRef)  // Auto-cleanup and abort on destroy
    ).subscribe({
      next: (user) => this.user.set(user),
      error: (err) => console.error(err)
    });
  }
}
```

### Status, headers and the native Response

`observe` works as in the core client, in Promise or Observable mode (`returnObservable: true`).
`'response'` resolves `{ data, status, statusText, headers, url }` and `'raw'` the native `Response`:

```typescript
const { data, headers } = await this.http.fetch<User[]>({ method: 'GET', url: '/api/users', observe: 'response' });
const total = Number(headers.get('X-Total-Count'));

this.http.fetch({ method: 'GET', url: '/report.pdf', observe: 'raw', returnObservable: true })
  .subscribe(async (response) => this.download(await response.blob()));
```

Unsubscribing aborts the request only until the `Response` is emitted. With `'raw'`, reading its body afterwards is up to you
(pass it through `response.body` or read it right away).

## Streaming Responses

`fetchStream()` always returns an `Observable`. Each emission is a chunk of data. Unsubscribing automatically aborts the stream:

```typescript
@Component({
  selector: 'app-ai-chat',
  template: `<div>{{ response() }}</div>`
})
export class AiChatComponent {
  private http = inject(NgxHttpClient);
  private destroyRef = inject(DestroyRef);
  response = signal('');
  
  streamAiResponse(prompt: string) {
    this.response.set('');
    
    this.http.fetchStream({
      method: 'POST',
      url: '/api/ai/chat',
      body: { prompt },
      decodeToString: true
    }).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: (chunk) => {
        this.response.update(text => text + chunk);
      },
      error: (err) => console.error(err),
      complete: () => console.log('Stream complete')
    });
  }
}
```

## Server-Sent Events

`sse()` always returns an `Observable<SseEvent<T>>`. Each emission is a parsed SSE event. Unsubscribing automatically closes the connection:

```typescript
@Component({
  selector: 'app-notifications',
  template: `
    <div *ngFor="let n of notifications()">
      {{ n.message }}
    </div>
  `
})
export class NotificationsComponent {
  private http = inject(NgxHttpClient);
  private destroyRef = inject(DestroyRef);
  notifications = signal<Notification[]>([]);
  
  ngOnInit() {
    this.http.sse<Notification>({
      method: 'GET',
      url: '/api/notifications',
      parseJson: true,
      autoReconnect: true
    }).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe({
      next: (event) => {
        if (event.data) {
          this.notifications.update(list => [...list, event.data!]);
        }
      },
      error: (err) => console.error('SSE error:', err)
    });
  }
}
```

How the `sse()` Observable ends:
- **Without `autoReconnect`:** the Observable errors on the first error, and completes when the server closes the stream.
- **With `autoReconnect`:** transient errors (a failed request, a dropped connection) don't end the Observable. The client reconnects and events keep flowing.
  The Observable errors only on terminal failures: the maximum number of retries was reached, the response isn't `text/event-stream`,
  or `retryOnStatus` returned `false`.
- **Unsubscribing** closes the connection.

The request accepts the core SSE hooks too: `onOpen`, `onRetry` and `retryOnStatus` (see [Connection Hooks](/fetchquack/features/sse#connection-hooks)).

## Signal Helpers

`fetchSignal()`, `fetchStreamSignal()` and `sseSignal()` make a request with `NgxHttpClient` and expose its state as Angular signals,
so templates can read it directly, with no `subscribe()` and no `async` pipe. Each one is named after the `NgxHttpClient` method it uses
(`fetch()`, `fetchStream()`, `sse()`). They work with zone.js and zoneless, from Angular 17.

```typescript
import { Component, signal } from '@angular/core';
import { fetchSignal } from 'fetchquack/ngx';

@Component({
  selector: 'app-user',
  template: `
    @switch (user.status()) {
      @case ('loading') { <p>Loading…</p> }
      @case ('error') { <p>Could not load the user</p> }
      @case ('resolved') { <p>{{ user.value()?.name }}</p> }
    }
    <button (click)="next()">Next user</button>
  `
})
export class UserComponent {
  readonly id = signal(1);
  // A function is evaluated on every load, so reload() picks up the current id
  readonly user = fetchSignal<User>(() => ({ method: 'GET', url: `/api/users/${this.id()}` }));

  next() {
    this.id.update((id) => id + 1);
    this.user.reload();
  }
}
```

| Helper | `value` | `status` | Methods |
|---|---|---|---|
| `fetchSignal<T>(request, options?)` | The body (`T`, `string` with `responseType: 'text'`, `Uint8Array` with `'bytes'`). Kept while reloading. | `'idle'` · `'loading'` · `'resolved'` · `'error'` · `'aborted'` | `reload(request?)`, `abort()` |
| `fetchStreamSignal(request, options?)` | All the text received so far (`decodeToString` is always on). Reset on reload. | `'idle'` · `'loading'` · `'streaming'` · `'complete'` · `'error'` · `'aborted'` | `reload(request?)`, `abort()` |
| `sseSignal<T>(request, options?)` | The latest `SseEvent<T>`. | `'idle'` · `'connecting'` · `'open'` · `'closed'` · `'error'` | `reload(request?)`, `close()` |

Every helper also has `error` (the error that ended the request, cleared on reload). `fetchSignal` and `fetchStreamSignal` have `isLoading`.
All of them are read-only signals.

**Lifecycle:**
- Call them in an injection context (a field initializer or a constructor), or pass `{ injector }`. Outside one they throw `NG0203`.
- The request starts right away. With `{ immediate: false }` the status stays `'idle'` until `reload()`, which suits actions such as a form submit.
- `reload()` cancels the request in flight and sends a new one. Pass a request to replace it for this and later loads.
- The request is aborted when the injection context is destroyed (for example, the component).
- The request is **not** re-sent automatically when a signal it reads changes. Call `reload()` when you want new data.
  This keeps the helpers on stable Angular 17 APIs (`effect()` was developer preview there). If you call `reload()` from an `effect()` on Angular 17 or 18,
  create the effect with `{ allowSignalWrites: true }`.

**Streaming text (AI chat):**

```typescript
@Component({
  template: `
    <button (click)="answer.reload()" [disabled]="answer.isLoading()">Ask</button>
    <pre>{{ answer.value() }}</pre>
  `
})
export class ChatComponent {
  readonly prompt = signal('Tell me a joke');
  readonly answer = fetchStreamSignal(
    () => ({ method: 'POST', url: '/api/chat', body: { prompt: this.prompt() } }),
    { immediate: false }
  );
}
```

**Server-Sent Events with a connection badge:**

```typescript
@Component({
  template: `
    <span [class.online]="prices.status() === 'open'">{{ prices.status() }}</span>
    <p>{{ prices.value()?.data.amount }}</p>
  `
})
export class PricesComponent {
  readonly prices = sseSignal<Price>({
    method: 'GET',
    url: '/api/prices',
    parseJson: true,
    autoReconnect: true
  });
}
```

`sseSignal` sets the status from the connection: `'open'` when it opens (`onOpen`), back to `'connecting'` while it waits to reconnect (`onRetry`),
then `'closed'` when the stream ends or `close()` is called, or `'error'` on a terminal error. Your own `onOpen`/`onRetry` callbacks still run.
With `autoReconnect`, transient errors don't set `error`, the same as the [`sse()` Observable](#server-sent-events).

## Interceptors with Dependency Injection

The key advantage of the Angular wrapper: interceptors can use Angular's `inject()` function to access services:

```typescript
// auth.interceptor.ts
import { inject } from '@angular/core';
import { HttpInterceptorFn } from 'fetchquack';
import { AuthService } from './auth.service';

export const authInterceptor: HttpInterceptorFn = async (context, next) => {
  // inject() works here because provideNgxHttpClient wraps
  // interceptors in Angular's injection context
  const authService = inject(AuthService);
  const token = await authService.getToken();
  
  if (token) {
    context.headers['Authorization'] = `Bearer ${token}`;
  }
  
  return next(context);
};

// error-handler.interceptor.ts
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { HttpInterceptorFn, HttpError } from 'fetchquack';

export const errorHandlerInterceptor: HttpInterceptorFn = async (context, next) => {
  const router = inject(Router);
  
  try {
    return await next(context);
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 401) {
      router.navigate(['/login']);
    }
    throw error;
  }
};

// app.config.ts
import { provideNgxHttpClient } from 'fetchquack/ngx';
import { authInterceptor } from './interceptors/auth.interceptor';
import { errorHandlerInterceptor } from './interceptors/error-handler.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideNgxHttpClient({
      globalInterceptors: [
        authInterceptor,
        errorHandlerInterceptor
      ]
    })
  ]
};
```

Both global and per-request interceptors are wrapped in Angular's injection context, so `inject()` works in both cases.

## Progress Tracking

Progress tracking works the same as the base library since `fetch()` returns a Promise:

```typescript
@Component({
  selector: 'app-file-upload',
  template: `
    <input type="file" (change)="onFileSelected($event)" />
    <button (click)="upload()">Upload</button>
    <div>{{ uploadProgress() }}%</div>
  `
})
export class FileUploadComponent {
  private http = inject(NgxHttpClient);
  selectedFile = signal<File | null>(null);
  uploadProgress = signal(0);
  
  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) {
      this.selectedFile.set(input.files[0]);
    }
  }
  
  async upload() {
    const file = this.selectedFile();
    if (!file) return;
    
    await this.http.fetch({
      method: 'POST',
      url: '/api/upload',
      body: file,
      headers: { 'Content-Type': file.type },
      onUploadProgress: (progress) => {
        if (progress.percentage !== undefined) {
          this.uploadProgress.set(Math.round(progress.percentage));
        }
      }
    });
    
    console.log('Upload complete!');
  }
}
```

## Service Pattern

Create reusable services for your API:

```typescript
// user.service.ts
import { Injectable, inject } from '@angular/core';
import { NgxHttpClient } from 'fetchquack/ngx';

@Injectable({ providedIn: 'root' })
export class UserService {
  private http = inject(NgxHttpClient);
  
  getUser(id: number) {
    return this.http.fetch<User>({
      method: 'GET',
      url: `/api/users/${id}`
    });
  }
  
  getUsers() {
    return this.http.fetch<User[]>({
      method: 'GET',
      url: '/api/users'
    });
  }
  
  createUser(userData: CreateUserDto) {
    return this.http.fetch<User>({
      method: 'POST',
      url: '/api/users',
      body: userData
    });
  }
  
  updateUser(id: number, updates: Partial<User>) {
    return this.http.fetch<User>({
      method: 'PATCH',
      url: `/api/users/${id}`,
      body: updates
    });
  }
  
  deleteUser(id: number) {
    return this.http.fetch({
      method: 'DELETE',
      url: `/api/users/${id}`,
      responseType: 'text'
    });
  }
}

// Component usage
@Component({...})
export class UserComponent {
  private userService = inject(UserService);
  user = signal<User | null>(null);
  
  async loadUser(id: number) {
    this.user.set(await this.userService.getUser(id));
  }
}
```

## Error Handling with RxJS

Handle errors with RxJS operators in Observable mode:

```typescript
import { catchError, throwError } from 'rxjs';
import { HttpError } from 'fetchquack';

@Component({...})
export class DataComponent {
  private http = inject(NgxHttpClient);
  private destroyRef = inject(DestroyRef);
  
  loadData() {
    this.http.fetch<Data>({
      method: 'GET',
      url: '/api/data',
      returnObservable: true
    }).pipe(
      catchError((error: HttpError) => {
        if (error.statusCode === 404) {
          this.showNotFound();
        } else {
          this.showError(error.message);
        }
        return throwError(() => error);
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(data => this.processData(data));
  }
}
```

Or use try/catch with Promise mode:

```typescript
async loadData() {
  try {
    const data = await this.http.fetch<Data>({
      method: 'GET',
      url: '/api/data'
    });
    this.processData(data);
  } catch (error) {
    if (error instanceof HttpError) {
      this.showError(error.message);
    }
  }
}
```

## Testing

Mock `NgxHttpClient` in tests:

```typescript
import { TestBed } from '@angular/core/testing';
import { NgxHttpClient } from 'fetchquack/ngx';
import { UserService } from './user.service';

describe('UserService', () => {
  let service: UserService;
  let httpMock: jasmine.SpyObj<NgxHttpClient>;
  
  beforeEach(() => {
    const spy = jasmine.createSpyObj('NgxHttpClient', ['fetch', 'fetchStream', 'sse']);
    
    TestBed.configureTestingModule({
      providers: [
        UserService,
        { provide: NgxHttpClient, useValue: spy }
      ]
    });
    
    service = TestBed.inject(UserService);
    httpMock = TestBed.inject(NgxHttpClient) as jasmine.SpyObj<NgxHttpClient>;
  });
  
  it('should get user by id', async () => {
    const mockUser = { id: 1, name: 'Test User' };
    httpMock.fetch.and.returnValue(Promise.resolve(mockUser));
    
    const user = await service.getUser(1);
    
    expect(user).toEqual(mockUser);
    expect(httpMock.fetch).toHaveBeenCalledWith({
      method: 'GET',
      url: '/api/users/1'
    });
  });
});
```

## Best Practices

### Use takeUntilDestroyed()

Always use `takeUntilDestroyed()` with Observables to avoid memory leaks.

When calling `takeUntilDestroyed()` outside a constructor or field initializer, you must inject `DestroyRef` and pass it explicitly:

```typescript
// In constructor or field initializer — no argument needed
private data$ = this.http.sse({...})
  .pipe(takeUntilDestroyed());

// In methods like ngOnInit, loadData, etc. — pass DestroyRef
private destroyRef = inject(DestroyRef);

ngOnInit() {
  this.http.sse({...})
    .pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe(...);
}
```

### Prefer Promises for Simple Cases

Use Promises for one-off requests, Observables for streams and reactive patterns:

```typescript
// Good - simple request with async/await
async loadData() {
  const data = await this.http.fetch<Data>({...});
  this.data.set(data);
}

// Overkill for a simple one-off request
loadData() {
  this.http.fetch<Data>({
    method: 'GET',
    url: '/api/data',
    returnObservable: true
  })
    .pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe(data => this.data.set(data));
}
```

### Use Services for API Logic

Keep API logic in services, not in components:

```typescript
// Good - API logic in a service
@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(NgxHttpClient);
  getUsers() { return this.http.fetch<User[]>({...}); }
}

// Avoid - API logic directly in component
@Component({...})
export class UserComponent {
  private http = inject(NgxHttpClient);
  async loadUsers() {
    return this.http.fetch<User[]>({...});
  }
}
```

## Next Steps

- Learn about [Interceptors](/fetchquack/core/interceptors) for advanced middleware
- Explore [Streaming](/fetchquack/features/streaming) for real-time data
- Check out [Server-Sent Events](/fetchquack/features/sse) for push notifications
