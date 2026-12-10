// The sign-in sheet for sites that ask for a name and password before showing a page (HTTP
// authentication: router admin pages, staging sites, company intranets).

import { useRef, useState } from 'react';
import { CircleAlert } from 'lucide-react';
import type { AuthRequest } from '@shared/ipc';
import { Field, Sheet } from './Sheet';

export function AuthPrompt({ request, onAnswer }: { request: AuthRequest; onAnswer: (answer: { user: string; pass: string } | null) => void }) {
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const answered = useRef(false);
  const answer = (v: { user: string; pass: string } | null) => {
    if (answered.current) return;
    answered.current = true;
    onAnswer(v);
  };
  const via = request.isProxy ? ' through a proxy' : '';
  return (
    <Sheet
      title={request.isProxy ? `Sign in to the proxy ${request.host}` : `Sign in to ${request.host}`}
      subtitle={`${request.realm ? `${request.realm}. ` : ''}Your password is sent to this site${via}.`}
      size="small"
      testId="auth-prompt"
      onClose={() => answer(null)}
      footer={
        <>
          <button type="button" className="btn" data-testid="auth-cancel" onClick={() => answer(null)}>Cancel</button>
          <button type="submit" form="auth-form" className="btn primary" data-testid="auth-submit">Sign In</button>
        </>
      }
    >
      <form id="auth-form" className="auth-form" onSubmit={(e) => { e.preventDefault(); answer({ user, pass }); }}>
        {request.retry && <p className="notice danger" role="alert" data-testid="auth-retry"><CircleAlert size={14} aria-hidden="true" /> <span>That name or password wasn’t accepted. Try again.</span></p>}
        {!request.secure && <p className="notice" role="status" data-testid="auth-insecure">This connection isn’t private. Anyone on the network could read what you type.</p>}
        <Field label="Username">
          <input className="input" autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false} value={user} data-testid="auth-user" onChange={(e) => setUser(e.target.value)} />
        </Field>
        <Field label="Password">
          <input className="input" type="password" autoComplete="off" value={pass} data-testid="auth-pass" onChange={(e) => setPass(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}
