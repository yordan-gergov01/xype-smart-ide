/** Base of everything the hub seam throws. Messages are fixed and repeat no answer. */
export class HubError extends Error {
  override name = 'HubError';
}

export class SignInRefusedError extends HubError {
  override name = 'SignInRefusedError';
}

/** There is no session, or the hub ended it. */
export class SignedOutError extends HubError {
  override name = 'SignedOutError';
}

export class HubUnavailableError extends HubError {
  override name = 'HubUnavailableError';
}

/** The team has no such job. */
export class NotFoundError extends HubError {
  override name = 'NotFoundError';
}

export class HubBusyError extends HubError {
  override name = 'HubBusyError';
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super('the hub asks to wait');
    this.retryAfterMs = retryAfterMs;
  }
}

/** The answer does not have the agreed shape; `field` names where, never the value. */
export class InvalidAnswerError extends HubError {
  override name = 'InvalidAnswerError';

  constructor(field: string) {
    super(`the hub's answer is not valid: ${field}`);
  }
}
