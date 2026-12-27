import { useState, type SubmitEvent } from 'react';

import { HubError, SignInRefusedError } from '@/hub/errors.ts';
import type { Hub } from '@/hub/hub.ts';
import { explain } from '@/ui/answer.tsx';

interface SignInProps {
  readonly hub: Hub;
  /** The session ended by itself, so the person may wonder why they are here. */
  readonly ended: boolean;
  /** How long the session lasts, from the host. */
  readonly note: string;
  readonly onSignedIn: () => void;
}

export function SignIn({ hub, ended, note, onSignedIn }: SignInProps) {
  const { submit, busy, problem } = useSignIn(hub, onSignedIn);
  // `post`, so that a form sent without this script never puts the secret in an address.
  return (
    <form className="sign-in" method="post" onSubmit={submit}>
      <h1>Sign in to the hub</h1>
      {ended && problem === undefined && <p role="status">Your session ended. Sign in again.</p>}
      {problem !== undefined && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <label>
        Client ID
        <input name="client-id" autoComplete="username" spellCheck={false} required autoFocus />
      </label>
      <label>
        Client secret
        <input name="client-secret" type="password" autoComplete="current-password" required />
      </label>
      <button type="submit" className="primary" aria-disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="quiet">An admin of your hub gives you both. {note}</p>
    </form>
  );
}

function useSignIn(hub: Hub, onSignedIn: () => void) {
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const send = async (form: HTMLFormElement) => {
    const secret = field(form, 'client-secret');
    setBusy(true);
    setProblem(undefined);
    try {
      const clientId = field(form, 'client-id').value.trim();
      await hub.signIn({ clientId, clientSecret: secret.value.trim() });
      onSignedIn();
    } catch (error) {
      setProblem(reason(error));
      secret.value = '';
      secret.focus();
      setBusy(false);
    }
  };
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy) void send(event.currentTarget);
  };
  return { submit, busy, problem };
}

function field(form: HTMLFormElement, name: string): HTMLInputElement {
  const found = form.elements.namedItem(name);
  if (!(found instanceof HTMLInputElement)) throw new Error(`the form has no ${name}`);
  return found;
}

function reason(error: unknown): string {
  if (error instanceof SignInRefusedError) return 'The client ID or the secret is not right.';
  return explain(error instanceof HubError ? error : new HubError('sign-in failed'));
}
