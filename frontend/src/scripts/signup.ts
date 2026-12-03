type Field = 'name' | 'email';
type FieldErrors = Partial<Record<Field, string>>;

const FIELDS: readonly Field[] = ['name', 'email'];

// The API host sleeps when idle and answers 503 while it wakes, often without CORS headers, which a
// browser reports as a network error. The API is idempotent per email, so those failures are retried
// within one overall budget; the budget is not reset per attempt.
const REQUEST_BUDGET_MS = 20_000;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
const MIN_RETRY_DELAY_MS = 500;
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([502, 503]);

// Mirrors the API rules closely enough for instant feedback; the API remains the authority.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@.]+$/;

const MESSAGES = {
  nameRequired: 'Enter your name.',
  nameTooLong: 'Name must be 100 characters or fewer.',
  emailRequired: 'Enter your email address.',
  emailInvalid: 'Enter a valid email address, like name@store.com.',
  emailTooLong: 'Email must be 254 characters or fewer.',
  rateLimited: 'Too many attempts. Please wait a minute, then try again.',
  timeout: 'The request took too long. Please try again.',
  network: 'We couldn’t reach Versalo. Check your connection and try again.',
  server: 'Something went wrong on our side. Please try again.',
  unavailable: 'Versalo is temporarily unavailable. Please try again in a moment.',
  waking: 'The service is starting up. Still trying…',
} as const;

function validate(name: string, email: string): FieldErrors {
  const errors: FieldErrors = {};

  if (name === '') {
    errors.name = MESSAGES.nameRequired;
  } else if (name.length > 100) {
    errors.name = MESSAGES.nameTooLong;
  }

  if (email === '') {
    errors.email = MESSAGES.emailRequired;
  } else if (email.length > 254) {
    errors.email = MESSAGES.emailTooLong;
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = MESSAGES.emailInvalid;
  }

  return errors;
}

function isReceived(body: unknown): boolean {
  return typeof body === 'object' && body !== null && 'status' in body && body.status === 'received';
}

function retryAfterMs(response: Response | null): number | null {
  const header = response?.headers.get('Retry-After');
  if (!header) {
    return null;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1_000;
  }
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

function serverFieldErrors(body: unknown): FieldErrors {
  const errors: FieldErrors = {};
  if (typeof body !== 'object' || body === null || !('errors' in body)) {
    return errors;
  }
  const reported = body.errors;
  if (typeof reported !== 'object' || reported === null) {
    return errors;
  }
  for (const field of FIELDS) {
    const messages: unknown = Reflect.get(reported, field);
    if (Array.isArray(messages) && typeof messages[0] === 'string') {
      errors[field] = messages[0];
    }
  }
  return errors;
}

/**
 * Conversion semantics: exactly one generate_lead per page load, pushed only after the API
 * confirms the signup. A submission (including its automatic retries) blocks further submits, and
 * a confirmed signup replaces the form, so double clicks, repeated Enter presses and retries cannot
 * produce a second event. A reload starts a new page lifecycle and is not deduplicated.
 */
export function initSignupForm(form: HTMLFormElement, success: HTMLElement): void {
  window.dataLayer = window.dataLayer || [];

  const nameInput = form.elements.namedItem('name');
  const emailInput = form.elements.namedItem('email');
  if (!(nameInput instanceof HTMLInputElement) || !(emailInput instanceof HTMLInputElement)) {
    return;
  }
  const inputs: Record<Field, HTMLInputElement> = { name: nameInput, email: emailInput };
  const errorSlots = Object.fromEntries(
    FIELDS.map((field) => [field, form.querySelector<HTMLElement>(`[data-error-for="${field}"]`)]),
  ) as Record<Field, HTMLElement | null>;
  const alert = form.querySelector<HTMLElement>('[data-form-alert]');
  const status = form.querySelector<HTMLElement>('[data-form-status]');
  const submit = form.querySelector<HTMLButtonElement>('[data-submit]');
  const submitLabel = submit?.textContent ?? '';

  let state: 'idle' | 'submitting' | 'done' = 'idle';

  // Native constraint validation stays active if this script never runs.
  form.noValidate = true;

  const setFieldError = (field: Field, message: string | undefined): void => {
    const slot = errorSlots[field];
    inputs[field].setAttribute('aria-invalid', message ? 'true' : 'false');
    if (slot) {
      slot.textContent = message ?? '';
      slot.hidden = !message;
    }
  };

  const showErrors = (errors: FieldErrors): boolean => {
    for (const field of FIELDS) {
      setFieldError(field, errors[field]);
    }
    const firstInvalid = FIELDS.find((field) => errors[field]);
    if (firstInvalid) {
      inputs[firstInvalid].focus();
      return true;
    }
    return false;
  };

  const setBusy = (busy: boolean): void => {
    form.setAttribute('aria-busy', String(busy));
    // aria-disabled rather than disabled keeps focus on the button while the request runs.
    submit?.setAttribute('aria-disabled', String(busy));
    if (submit) {
      submit.textContent = busy ? 'Submitting…' : submitLabel;
    }
    if (status) {
      status.textContent = busy ? 'Submitting your signup…' : '';
    }
  };

  const fail = (message: string): void => {
    if (alert) {
      alert.textContent = message;
    }
  };

  for (const field of FIELDS) {
    inputs[field].addEventListener('input', () => {
      if (inputs[field].getAttribute('aria-invalid') === 'true') {
        const errors = validate(inputs.name.value.trim(), inputs.email.value.trim());
        setFieldError(field, errors[field]);
      }
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state !== 'idle') {
      return;
    }

    const name = inputs.name.value.trim();
    const email = inputs.email.value.trim();
    fail('');
    if (showErrors(validate(name, email))) {
      return;
    }

    state = 'submitting';
    setBusy(true);

    // Plain timers rather than AbortSignal.timeout(): browser clock emulation cannot advance the
    // latter, which would leave the timeout and retry paths untestable.
    const controller = new AbortController();
    const deadline = Date.now() + REQUEST_BUDGET_MS;
    const timer = window.setTimeout(() => controller.abort(), REQUEST_BUDGET_MS);

    try {
      for (let attempt = 0; ; attempt++) {
        let response: Response | null = null;
        let body: unknown = null;
        try {
          response = await fetch(form.action, {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email }),
            signal: controller.signal,
          });
          body = await response.json().catch(() => null);
        } catch {
          // A network error: retried below unless the budget is spent.
        }
        if (controller.signal.aborted) {
          fail(MESSAGES.timeout);
          return;
        }

        if (response && !RETRYABLE_STATUSES.has(response.status)) {
          // Any other 2xx (a misconfigured endpoint, a proxy page) must not count as a signup.
          if (response.ok && isReceived(body)) {
            state = 'done';
            form.hidden = true;
            success.hidden = false;
            success.focus();
            window.dataLayer.push({event: "generate_lead", plan: "starter"});
          } else if (response.status === 422) {
            if (!showErrors(serverFieldErrors(body))) {
              fail(MESSAGES.server);
            }
          } else if (response.status === 429) {
            fail(MESSAGES.rateLimited);
          } else {
            fail(MESSAGES.server);
          }
          return;
        }

        const fallback = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? MIN_RETRY_DELAY_MS;
        const delay = Math.max(retryAfterMs(response) ?? fallback, MIN_RETRY_DELAY_MS);
        if (Date.now() + delay >= deadline) {
          fail(response ? MESSAGES.unavailable : MESSAGES.network);
          return;
        }
        if (status) {
          status.textContent = MESSAGES.waking;
        }
        await sleep(delay, controller.signal);
      }
    } finally {
      window.clearTimeout(timer);
      if (state === 'submitting') {
        state = 'idle';
        setBusy(false);
      }
    }
  });
}
