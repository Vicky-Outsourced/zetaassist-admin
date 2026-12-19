'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, ShieldCheck } from 'lucide-react';
import { AuthProvider, useAuth } from '@/components/providers/AuthProvider';
import { ToastProvider, useToast } from '@/components/ui/ToastProvider';
import { ErrorBanner, FormField, INPUT_CLASS, PrimaryButton } from '@/components/ui/Primitives';

function LoginFormView() {
  const { user, loading, bootstrapRequired, login, bootstrapSuperAdmin } = useAuth();
  const { notify } = useToast();
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupName, setSetupName] = useState('Primary Super Admin');
  const [setupEmail, setSetupEmail] = useState('admin@zetaassist.local');
  const [setupPassword, setSetupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!loading && user) {
      router.replace('/');
    }
  }, [loading, user, router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      notify('Signed in to ZetaAssist Admin Panel.');
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (setupPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (setupPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      await bootstrapSuperAdmin(setupName.trim(), setupEmail.trim(), setupPassword);
      notify('Initial Super Admin credentials configured and signed in.');
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-sm text-slate-600">
        Loading authentication state...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-9 h-9 rounded-md bg-[#0F172A] flex items-center justify-center">
            <ShieldCheck className="w-5 h-5 text-blue-400" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 leading-tight">
              ZetaAssist Admin Panel
            </h1>
            <p className="text-xs text-slate-500">Internal Operations Console</p>
          </div>
        </div>

        {error && (
          <div className="mb-5">
            <ErrorBanner message={error} />
          </div>
        )}

        {bootstrapRequired ? (
          <form onSubmit={handleBootstrap} className="space-y-4">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 leading-relaxed">
              <p className="font-semibold text-slate-900 mb-1">
                First-Run Super Admin Setup
              </p>
              <p>
                Server environment variables (<span className="font-mono">ADMIN_SUPER_EMAIL</span>,{' '}
                <span className="font-mono">ADMIN_SUPER_PASSWORD_HASH</span>) are not set yet.
                Set the initial Super Admin password below to lock this preview instance. Environment
                secrets always override this fallback when configured.
              </p>
            </div>

            <FormField label="Super Admin Name" required>
              <input
                type="text"
                required
                value={setupName}
                onChange={(e) => setSetupName(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="Super Admin Email" required>
              <input
                type="email"
                required
                value={setupEmail}
                onChange={(e) => setSetupEmail(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="Password" required hint="Minimum 8 characters. Stored using scrypt hashing.">
              <input
                type="password"
                required
                minLength={8}
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                className={INPUT_CLASS}
                autoComplete="new-password"
              />
            </FormField>

            <FormField label="Confirm Password" required>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={INPUT_CLASS}
                autoComplete="new-password"
              />
            </FormField>

            <PrimaryButton type="submit" disabled={submitting} className="w-full py-2.5">
              <Lock className="w-4 h-4" />
              {submitting ? 'Configuring Super Admin...' : 'Initialize & Sign In'}
            </PrimaryButton>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <FormField label="Administrative Email" required>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@zetaassist.local"
                className={INPUT_CLASS}
                autoComplete="email"
              />
            </FormField>

            <FormField label="Password" required>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className={INPUT_CLASS}
                autoComplete="current-password"
              />
            </FormField>

            <PrimaryButton type="submit" disabled={submitting} className="w-full py-2.5">
              <Lock className="w-4 h-4" />
              {submitting ? 'Signing In...' : 'Sign In'}
            </PrimaryButton>

            <p className="pt-2 text-xs text-slate-500 text-center">
              Authorized ZetaAssist administrative accounts only. Public registration is disabled.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export function LoginView() {
  return (
    <ToastProvider>
      <AuthProvider>
        <LoginFormView />
      </AuthProvider>
    </ToastProvider>
  );
}
