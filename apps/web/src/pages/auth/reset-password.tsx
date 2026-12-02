import { ArrowRight, LockKeyhole } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PasswordVisibilityButton, WorkspaceAuthLayout } from './workspace-auth';
import { authService } from '@/features/auth/auth.service';

export function ResetPasswordPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const tokenFromQuery = useMemo(
    () => new URLSearchParams(location.search).get('token') ?? '',
    [location.search],
  );

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!tokenFromQuery) {
      toast.error('Reset link is invalid or missing token');
      return;
    }

    if (newPassword.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }

    setLoading(true);
    try {
      await authService.resetPassword(tokenFromQuery, newPassword);
      toast.success('Password reset successfully');
      navigate('/login');
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Failed to reset password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <WorkspaceAuthLayout title="Reset password" description="Choose a new password with at least eight characters." recovery>
      {tokenFromQuery ? (
        <form className="admin-auth-form" onSubmit={submit}>
          <div className="admin-auth-field">
            <label htmlFor="workspace-new-password">New password</label>
            <div className="admin-auth-input">
              <LockKeyhole size={18} aria-hidden="true" />
              <input id="workspace-new-password" type={showNewPassword ? 'text' : 'password'} autoComplete="new-password" value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)} required minLength={8} />
              <PasswordVisibilityButton label="new password" visible={showNewPassword} onToggle={() => setShowNewPassword((visible) => !visible)} />
            </div>
          </div>
          <div className="admin-auth-field">
            <label htmlFor="workspace-confirm-password">Confirm password</label>
            <div className="admin-auth-input">
              <LockKeyhole size={18} aria-hidden="true" />
              <input id="workspace-confirm-password" type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)} required minLength={8} />
              <PasswordVisibilityButton label="confirmation password" visible={showConfirmPassword} onToggle={() => setShowConfirmPassword((visible) => !visible)} />
            </div>
          </div>
          <button type="submit" className="workspace-action admin-auth-submit" disabled={loading}>
            {loading ? 'Saving password…' : 'Save new password'} <ArrowRight size={18} aria-hidden="true" />
          </button>
        </form>
      ) : (
        <div className="admin-auth-form">
          <p className="admin-auth-error">This reset link is missing its token.</p>
          <Link to="/forgot-password" className="justify-self-start">Request a new reset link</Link>
        </div>
      )}
    </WorkspaceAuthLayout>
  );
}
