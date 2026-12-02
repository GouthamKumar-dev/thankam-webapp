import { ArrowRight, Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { WorkspaceAuthLayout } from './workspace-auth';
import { authService } from '@/features/auth/auth.service';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);

  const [feedback, setFeedback] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFeedback('');
    setLoading(true);
    try {
      const result = await authService.forgotPassword(email);
      setFeedback(result.message);
    } catch (error: any) {
      toast.error(error?.response?.data?.message ?? 'Failed to process request');
    } finally {
      setLoading(false);
    }
  };

  return (
    <WorkspaceAuthLayout title="Forgot password?" description="Enter the email address for your team account to request reset instructions." recovery>
      <form className="admin-auth-form" onSubmit={submit}>
        <div className="admin-auth-field">
          <label htmlFor="recovery-email">Email address</label>
          <div className="admin-auth-input">
            <Mail size={18} aria-hidden="true" />
            <input id="recovery-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
          </div>
        </div>
        {feedback && <p className="admin-auth-feedback" role="status">{feedback}</p>}
        <button type="submit" className="workspace-action admin-auth-submit" disabled={loading || !email.trim()}>
          {loading ? 'Sending instructions…' : 'Send reset instructions'} <ArrowRight size={18} aria-hidden="true" />
        </button>
      </form>
    </WorkspaceAuthLayout>
  );
}
