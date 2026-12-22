import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { WorkspaceId } from '../types';
import { WORKSPACES } from '../data/seedData';
import { type AuthUserSummary, authService } from '../services/authService';
import { Button, Card, FieldLabel, Input } from '../components/ui';

type AuthStep =
  | 'signin'
  | 'signup'
  | 'forgot'
  | 'reset'
  | 'onboarding'
  | 'select-workspace';

function readInitialResetToken(): string {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get('token') ?? '';
}

export const AuthPage: React.FC = () => {
  const {
    signInLocal,
    workspaceId,
    updateWorkspaceDetails,
    refreshWorkspaces,
    createBackendWorkspace,
    switchBackendWorkspace,
  } = useApp();
  const initialToken = readInitialResetToken();
  const [step, setStep] = useState<AuthStep>(initialToken ? 'reset' : 'signin');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetTokenInput, setResetTokenInput] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authenticatedUser, setAuthenticatedUser] = useState<AuthUserSummary | null>(null);

  const [selectedWs, setSelectedWs] = useState<WorkspaceId>(workspaceId);
  const [customWsName, setCustomWsName] = useState('');
  const [wsGoal, setWsGoal] = useState('Ship consistent weekly video campaigns');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const clearAlerts = () => {
    setError(null);
    setNotice(null);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setSubmitting(true);
    try {
      const res = await authService.signIn(email, password);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      if (res.user) {
        setAuthenticatedUser(res.user);
        setName(res.user.name);
        setEmail(res.user.email);
      }
      setPassword('');
      setNotice(res.message);
      setStep('select-workspace');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setSubmitting(true);
    try {
      const res = await authService.signUp(name, email, password);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      if (res.user) {
        setAuthenticatedUser(res.user);
        setName(res.user.name);
        setEmail(res.user.email);
      }
      setPassword('');
      setNotice(res.message);
      setStep('onboarding');
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setSubmitting(true);
    try {
      const res = await authService.requestPasswordReset(email);
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setNotice(res.message);
      setStep('reset');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAlerts();
    setSubmitting(true);
    try {
      const res = await authService.resetPassword(
        resetTokenInput,
        newPassword,
        confirmPassword
      );
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setNotice(res.message);
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setResetTokenInput('');
      setStep('signin');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const finalName = customWsName.trim() || WORKSPACES[selectedWs].name;
      const apiType =
        selectedWs === 'personal' ? 'PERSONAL' : selectedWs === 'agency' ? 'AGENCY' : 'BUSINESS';
      await createBackendWorkspace({ name: finalName, type: apiType, goal: wsGoal });
      updateWorkspaceDetails(selectedWs, finalName, wsGoal);
      signInLocal(
        authenticatedUser?.name || name,
        authenticatedUser?.email || email,
        selectedWs,
        authenticatedUser
          ? { id: authenticatedUser.id, emailVerified: authenticatedUser.emailVerified }
          : undefined
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectWorkspace = async () => {
    setSubmitting(true);
    try {
      const existing = await refreshWorkspaces();
      const apiType =
        selectedWs === 'personal' ? 'PERSONAL' : selectedWs === 'agency' ? 'AGENCY' : 'BUSINESS';
      const matching = existing.find((w) => w.type === apiType) ?? existing[0];
      if (matching) {
        await switchBackendWorkspace(matching.id);
      } else {
        await createBackendWorkspace({ name: WORKSPACES[selectedWs].name, type: apiType });
      }
      signInLocal(
        authenticatedUser?.name || name,
        authenticatedUser?.email || email,
        selectedWs,
        authenticatedUser
          ? { id: authenticatedUser.id, emailVerified: authenticatedUser.emailVerified }
          : undefined
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-light-surface-container-low flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Brand Panel */}
        <section className="lg:col-span-5 rounded-2xl bg-light-primary text-light-on-primary p-8 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-light-on-primary/15 flex items-center justify-center">
                <span className="material-symbols-outlined text-[22px]">waves</span>
              </div>
              <div>
                <div className="font-display text-[20px] leading-tight">ZunoWave</div>
                <div className="text-[12px] opacity-85">Create Beyond Limits.</div>
              </div>
            </div>

            <div className="space-y-2.5">
              <h1 className="font-headline text-[26px] leading-snug">
                Multi-tenant AI content production.
              </h1>
              <p className="text-[13.5px] opacity-85 leading-relaxed">
                Move from brief to publication-ready drafts inside isolated Personal, Business, and
                Agency workspaces.
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-light-on-primary/10 p-4 text-[12px] leading-relaxed border border-light-on-primary/15 space-y-1">
            <div className="font-semibold">Secured by Better Auth</div>
            <p className="opacity-90">
              Sessions use HttpOnly cookies backed by PostgreSQL with scrypt password hashing,
              rate limiting, and instant server-side revocation.
            </p>
          </div>
        </section>

        {/* Right Flow Card */}
        <Card className="lg:col-span-7 p-7 flex flex-col justify-center space-y-5">
          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-light-error-container text-light-on-error-container text-[12.5px] font-medium">
              {error}
            </div>
          )}
          {notice && (
            <div className="px-3.5 py-2.5 rounded-lg bg-info-container text-on-info-container text-[12.5px] font-medium">
              {notice}
            </div>
          )}

          {/* Sign In */}
          {step === 'signin' && (
            <form onSubmit={handleSignIn} className="space-y-4">
              <div>
                <h2 className="font-headline text-[22px] text-light-on-surface">
                  Sign in to ZunoWave
                </h2>
                <p className="text-[13px] text-light-on-surface-variant mt-0.5">
                  Sign in with your ZunoWave account credentials.
                </p>
              </div>
              <div>
                <FieldLabel htmlFor="signin-email">Work Email</FieldLabel>
                <Input
                  id="signin-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <FieldLabel htmlFor="signin-password">Password</FieldLabel>
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setStep('forgot');
                    }}
                    className="text-[12px] font-medium text-light-primary hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
                <Input
                  id="signin-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                />
              </div>
              <Button type="submit" className="w-full" size="lg" icon="login" disabled={submitting}>
                {submitting ? 'Signing in…' : 'Sign In'}
              </Button>
              <div className="text-center text-[12.5px] text-light-on-surface-variant">
                New to ZunoWave?{' '}
                <button
                  type="button"
                  onClick={() => {
                    clearAlerts();
                    setStep('signup');
                  }}
                  className="font-semibold text-light-primary hover:underline cursor-pointer"
                >
                  Create an account
                </button>
              </div>
            </form>
          )}

          {/* Sign Up */}
          {step === 'signup' && (
            <form onSubmit={handleSignUp} className="space-y-4">
              <div>
                <h2 className="font-headline text-[22px] text-light-on-surface">
                  Create your ZunoWave account
                </h2>
                <p className="text-[13px] text-light-on-surface-variant mt-0.5">
                  Step 1 of 2 — Set up your verified account credentials.
                </p>
              </div>
              <div>
                <FieldLabel htmlFor="signup-name">Full Name</FieldLabel>
                <Input
                  id="signup-name"
                  required
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel htmlFor="signup-email">Work Email</FieldLabel>
                <Input
                  id="signup-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <FieldLabel htmlFor="signup-password">Password (min 8 chars)</FieldLabel>
                <Input
                  id="signup-password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <Button
                type="submit"
                className="w-full"
                size="lg"
                icon="arrow_forward"
                disabled={submitting}
              >
                {submitting ? 'Creating account…' : 'Create Account & Continue'}
              </Button>
              <div className="text-center text-[12.5px] text-light-on-surface-variant">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => {
                    clearAlerts();
                    setStep('signin');
                  }}
                  className="font-semibold text-light-primary hover:underline cursor-pointer"
                >
                  Sign in
                </button>
              </div>
            </form>
          )}

          {/* Forgot Password */}
          {step === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-4">
              <div>
                <h2 className="font-headline text-[22px] text-light-on-surface">
                  Forgot password
                </h2>
                <p className="text-[13px] text-light-on-surface-variant mt-0.5">
                  Enter your email to receive a password reset link and token.
                </p>
              </div>
              <div>
                <FieldLabel htmlFor="forgot-email">Account Email</FieldLabel>
                <Input
                  id="forgot-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" size="lg" icon="key" disabled={submitting}>
                {submitting ? 'Sending reset request…' : 'Send Password Reset Link'}
              </Button>
              <div className="text-center text-[12.5px]">
                <button
                  type="button"
                  onClick={() => {
                    clearAlerts();
                    setStep('signin');
                  }}
                  className="font-medium text-light-on-surface-variant hover:text-light-primary cursor-pointer"
                >
                  ← Back to Sign In
                </button>
              </div>
            </form>
          )}

          {/* Password Reset */}
          {step === 'reset' && (
            <form onSubmit={handleReset} className="space-y-4">
              <div>
                <h2 className="font-headline text-[22px] text-light-on-surface">
                  Reset password
                </h2>
                <p className="text-[13px] text-light-on-surface-variant mt-0.5">
                  Enter the reset token from your email and choose a new password.
                </p>
              </div>
              <div>
                <FieldLabel htmlFor="reset-token">Reset Token</FieldLabel>
                <Input
                  id="reset-token"
                  required
                  value={resetTokenInput}
                  onChange={(e) => setResetTokenInput(e.target.value)}
                  className="font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="reset-new">New Password</FieldLabel>
                  <Input
                    id="reset-new"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="reset-confirm">Confirm Password</FieldLabel>
                  <Input
                    id="reset-confirm"
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>
              </div>
              <Button
                type="submit"
                className="w-full"
                size="lg"
                icon="lock_reset"
                disabled={submitting}
              >
                {submitting ? 'Updating password…' : 'Reset Password'}
              </Button>
            </form>
          )}

          {/* Workspace Onboarding */}
          {step === 'onboarding' && (
            <form onSubmit={handleCompleteOnboarding} className="space-y-4">
              <div>
                <h2 className="font-headline text-[22px] text-light-on-surface">
                  Workspace Onboarding
                </h2>
                <p className="text-[13px] text-light-on-surface-variant mt-0.5">
                  Step 2 of 2 — Configure your primary workspace type and goal.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(Object.keys(WORKSPACES) as WorkspaceId[]).map((id) => {
                  const ws = WORKSPACES[id];
                  const active = selectedWs === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedWs(id)}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-light-primary bg-light-secondary-container/50'
                          : 'border-light-outline-variant/70 bg-light-surface-container-low/60'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[18px] text-light-primary">
                        {ws.icon}
                      </span>
                      <div className="text-[12.5px] font-semibold mt-1">
                        {ws.name.replace(' Workspace', '')}
                      </div>
                      <div className="text-[11px] text-light-on-surface-variant">{ws.subtitle}</div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[12px] text-light-on-surface-variant bg-light-surface-container-low p-2.5 rounded-lg">
                {authService.describeWorkspaceOnboarding(selectedWs)}
              </p>
              <div>
                <FieldLabel htmlFor="onb-name">Workspace Name</FieldLabel>
                <Input
                  id="onb-name"
                  value={customWsName}
                  onChange={(e) => setCustomWsName(e.target.value)}
                  placeholder={WORKSPACES[selectedWs].name}
                />
              </div>
              <div>
                <FieldLabel htmlFor="onb-goal">Primary Production Goal</FieldLabel>
                <Input
                  id="onb-goal"
                  value={wsGoal}
                  onChange={(e) => setWsGoal(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" size="lg" icon="rocket_launch">
                Finish Onboarding & Enter Studio
              </Button>
            </form>
          )}

          {/* Workspace Selection */}
          {step === 'select-workspace' && (
            <div className="space-y-4">
              <div>
                <h2 className="font-headline text-[22px] text-light-on-surface">
                  Select a Workspace
                </h2>
                <p className="text-[13px] text-light-on-surface-variant mt-0.5">
                  Each workspace keeps its own context and navigation focus.
                </p>
              </div>
              <div className="space-y-2.5">
                {(Object.keys(WORKSPACES) as WorkspaceId[]).map((id) => {
                  const ws = WORKSPACES[id];
                  const active = selectedWs === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedWs(id)}
                      className={`w-full p-4 rounded-xl border flex items-center gap-3.5 text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-light-primary bg-light-secondary-container/45'
                          : 'border-light-outline-variant/70 hover:bg-light-surface-container-low'
                      }`}
                    >
                      <div className="h-10 w-10 rounded-xl bg-light-secondary-container text-light-primary flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined text-[20px]">{ws.icon}</span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[14px] font-semibold text-light-on-surface">
                          {ws.name}
                        </div>
                        <div className="text-[12px] text-light-on-surface-variant">
                          {ws.tier} • {ws.subtitle}
                        </div>
                      </div>
                      {active && (
                        <span className="material-symbols-outlined text-[20px] text-light-primary">
                          check_circle
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between gap-2 pt-2">
                <Button variant="ghost" onClick={() => setStep('signin')}>
                  ← Back
                </Button>
                <Button size="lg" icon="arrow_forward" onClick={handleSelectWorkspace}>
                  Enter Workspace
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
