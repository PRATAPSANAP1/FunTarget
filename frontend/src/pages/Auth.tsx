import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { request } from '../lib/api';
import { landing, useSession } from '../lib/session';
import { ActionForm, Field } from '../ui/kit';
import { Wrap } from '../ui/Shell';

const text = (d: FormData, k: string) => String(d.get(k) ?? '');
const Box = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Wrap className="max-w-[460px]">
    <h1 className="mb-6 text-5xl">{title}</h1>
    <div className="panel p-6">{children}</div>
  </Wrap>
);

export function RegisterPage() {
  const { status, start } = useSession();
  const from = (useLocation().state as { from?: string } | null)?.from;
  if (status === 'signedIn') return <Navigate to={landing(from)} replace />;
  return (
    <Box title="Create your account">
      <ActionForm submit="Create account" onSubmit={(d) => start('/auth/register', { email: text(d, 'email'), password: text(d, 'password'), username: text(d, 'username') })}>
        <Field label="Email" name="email" type="email" autoComplete="email" required />
        <Field label="Username" name="username" autoComplete="username" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]+" hint="Other players see this. Letters, numbers and underscores." />
        <Field label="Password" name="password" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters." />
      </ActionForm>
      <p className="mt-5 text-mute">
        Already have an account?{' '}
        <Link className="link" to="/login" state={{ from }}>
          Sign in
        </Link>
      </p>
    </Box>
  );
}

export function ForgotPage() {
  return (
    <Box title="Reset your password">
      <ActionForm submit="Send reset link" onSubmit={async (d) => (await request<{ data: { message: string } }>('POST', '/auth/forgot-password', { body: { email: text(d, 'email') }, anonymous: true })).data.message}>
        <Field label="Email" name="email" type="email" autoComplete="email" required />
      </ActionForm>
      <Link className="link mt-5 inline-block" to="/login">
        Back to sign in
      </Link>
    </Box>
  );
}

export function ResetPage() {
  // In the fragment, so the token is never sent to a server or written to an access log.
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token'));
  const navigate = useNavigate();
  if (!token)
    return (
      <Box title="Link not complete">
        <p>
          Open the full link from your email, or{' '}
          <Link className="link" to="/forgot-password">
            ask for a new one
          </Link>
          .
        </p>
      </Box>
    );
  return (
    <Box title="Choose a new password">
      <ActionForm
        submit="Save password"
        onSubmit={async (d) => {
          await request('POST', '/auth/reset-password', { body: { token, password: text(d, 'password') }, anonymous: true });
          navigate('/login');
        }}
      >
        <Field label="New password" name="password" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters. You will be signed out everywhere else." />
      </ActionForm>
    </Box>
  );
}
