import { ArrowRight, LockKeyhole, Mail } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, Navigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PasswordVisibilityButton, WorkspaceAuthLayout } from './workspace-auth';
import { useAppDispatch, useAppSelector } from '@/hooks/store';
import { loginThunk } from '@/store/slices/auth.slice';
import { loginSchema, LoginSchema } from '@/validations/auth';

export function LoginPage() {
  const dispatch = useAppDispatch();
  const auth = useAppSelector((s) => s.auth);
  const [showPassword, setShowPassword] = useState(false);
  const [signInError, setSignInError] = useState('');

  const form = useForm<LoginSchema>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  if (auth.isAuthenticated && auth.user) {
    const home = auth.user.role === 'ADMIN' ? '/admin/dashboard' : '/staff/dashboard';
    return <Navigate to={home} replace />;
  }

  const onSubmit = form.handleSubmit(async (values) => {
    setSignInError('');
    try {
      await dispatch(loginThunk(values)).unwrap();
      toast.success('Login successful');
    } catch {
      setSignInError('We couldn’t sign you in. Check your email and password and try again.');
    }
  });

  return (
    <WorkspaceAuthLayout title="Sign in" description="Use your staff or administrator account.">
      <form className="admin-auth-form" onSubmit={onSubmit} noValidate>
        <div className="admin-auth-field">
          <label htmlFor="workspace-email">Email address</label>
          <div className="admin-auth-input">
            <Mail size={18} aria-hidden="true" />
            <input id="workspace-email" type="email" autoComplete="username" placeholder="you@example.com"
              aria-invalid={Boolean(form.formState.errors.email)}
              aria-describedby={form.formState.errors.email ? 'workspace-email-error' : undefined}
              {...form.register('email')} />
          </div>
          {form.formState.errors.email && <p className="admin-auth-error" id="workspace-email-error">{form.formState.errors.email.message}</p>}
        </div>
        <div className="admin-auth-field">
          <label htmlFor="workspace-password">Password</label>
          <div className="admin-auth-input">
            <LockKeyhole size={18} aria-hidden="true" />
            <input id="workspace-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password"
              aria-invalid={Boolean(form.formState.errors.password)}
              aria-describedby={form.formState.errors.password ? 'workspace-password-error' : undefined}
              {...form.register('password')} />
            <PasswordVisibilityButton visible={showPassword} onToggle={() => setShowPassword((visible) => !visible)} />
          </div>
          {form.formState.errors.password && <p className="admin-auth-error" id="workspace-password-error">{form.formState.errors.password.message}</p>}
        </div>
        <Link to="/forgot-password">Forgot password?</Link>
        {signInError && <p className="admin-auth-error" role="alert">{signInError}</p>}
        <button type="submit" className="workspace-action admin-auth-submit" disabled={auth.loading}>
          {auth.loading ? 'Signing in…' : 'Sign in'} <ArrowRight size={18} aria-hidden="true" />
        </button>
      </form>
    </WorkspaceAuthLayout>
  );
}
