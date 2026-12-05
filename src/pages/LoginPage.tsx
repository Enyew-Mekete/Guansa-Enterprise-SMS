import React, {useEffect, useState} from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  User,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useTheme} from '../context/ThemeContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import type {PublicUser} from '../types/index.ts';
import {Modal} from '../components/ui/Modal.tsx';

export const LoginPage: React.FC = () => {
  const {loginSuccess} = useAuth();
  const {theme, toggleMode, applyServerTheme} = useTheme();
  const {toast} = useToast();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [companyName, setCompanyName] = useState("Guansa Ma'ed");
  const [tagline, setTagline] = useState('Enterprise Stock & Recipe ERP');

  const [otpState, setOtpState] = useState<{
    otpToken: string;
    emailDestination: string;
    phoneDestination: string;
    expiresInMinutes: number;
  } | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [forgotModal, setForgotModal] = useState(false);

  useEffect(() => {
    api
      .get('/public-config')
      .then((res) => {
        if (res.data?.company?.name) setCompanyName(res.data.company.name);
        if (res.data?.company?.tagline) setTagline(res.data.company.tagline);
        if (res.data?.theme) applyServerTheme(res.data.theme);
      })
      .catch(() => {});
  }, [applyServerTheme]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await api.post<{
        otpRequired: boolean;
        token?: string;
        user?: PublicUser;
        otpToken?: string;
        emailDestination?: string;
        phoneDestination?: string;
        expiresInMinutes?: number;
      }>('/auth/login', {
        identifier,
        password,
      });

      if (res.data.otpRequired && res.data.otpToken) {
        setOtpState({
          otpToken: res.data.otpToken,
          emailDestination: res.data.emailDestination || '',
          phoneDestination: res.data.phoneDestination || '',
          expiresInMinutes: res.data.expiresInMinutes || 5,
        });
        toast(
          'OTP Verification Sent',
          `A 6-digit code was sent to your Email (${res.data.emailDestination}) and Phone (${res.data.phoneDestination}).`,
          'info'
        );
      } else if (res.data.token && res.data.user) {
        loginSuccess(res.data.token, res.data.user);
        toast('Signed In', `Welcome back, ${res.data.user.fullName}.`, 'success');
      }
    } catch (err) {
      toast('Authentication Failed', getErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpState) return;
    setLoading(true);
    try {
      const res = await api.post<{token: string; user: PublicUser}>(
        '/auth/verify-otp',
        {
          otpToken: otpState.otpToken,
          code: otpCode,
        }
      );
      loginSuccess(res.data.token, res.data.user);
      toast('Verified & Signed In', `Welcome, ${res.data.user.fullName}.`, 'success');
    } catch (err) {
      toast('OTP Verification Failed', getErrorMessage(err), 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (!otpState) return;
    setResending(true);
    try {
      const res = await api.post<{
        emailDestination?: string;
        phoneDestination?: string;
        expiresInMinutes?: number;
      }>('/auth/resend-otp', {
        otpToken: otpState.otpToken,
      });
      setOtpState((prev) =>
        prev
          ? {
              ...prev,
              emailDestination: res.data.emailDestination || prev.emailDestination,
              phoneDestination: res.data.phoneDestination || prev.phoneDestination,
              expiresInMinutes: res.data.expiresInMinutes || prev.expiresInMinutes,
            }
          : null
      );
      toast(
        'OTP Re-sent',
        'A fresh verification code was sent to your Email and Phone.',
        'info'
      );
    } catch (err) {
      toast('Resend Failed', getErrorMessage(err), 'error');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 relative">
      <button
        type="button"
        onClick={toggleMode}
        className="fixed top-4 right-4 p-2.5 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 shadow-xs hover:border-[var(--brand-primary)]"
        aria-label="Toggle theme"
      >
        {theme.mode === 'dark' ? (
          <Sun className="w-4 h-4 text-[#F59E0B]" />
        ) : (
          <Moon className="w-4 h-4" />
        )}
      </button>

      <div className="w-full max-w-[440px] rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden">
        <div
          className="px-8 pt-7 pb-6 text-white"
          style={{
            background: `linear-gradient(135deg, var(--brand-primary) 0%, #1D4ED8 100%)`,
          }}
        >
          <div className="flex items-center gap-3.5">
            <img
              src="/logo.png"
              alt="Guansa Ma'ed Logo"
              className="w-12 h-12 rounded-[10px] bg-white/15 p-1 object-contain border border-white/25"
            />
            <div>
              <h1 className="text-xl font-bold tracking-tight">{companyName}</h1>
              <p className="text-xs text-white/90 mt-0.5">Enterprise Stock Management System</p>
            </div>
          </div>
        </div>

        <div className="p-7 sm:p-8">
          {!otpState ? (
            <>
              <div className="mb-6">
                <h2 className="text-[20px] font-semibold text-slate-900 dark:text-white">
                  Sign in to Workspace
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Enter your username or email address to access the ERP platform.
                </p>
              </div>

              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Username or Email
                  </label>
                  <div className="relative flex items-center">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Username or Email"
                      className="w-full pl-9 pr-3 py-2.5 text-sm rounded-[10px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Password
                  </label>
                  <div className="relative flex items-center">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                    <input
                      type={showPw ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-9 pr-14 py-2.5 text-sm rounded-[10px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((s) => !s)}
                      className="absolute right-3 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center gap-1"
                    >
                      {showPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end text-xs">
                  <button
                    type="button"
                    onClick={() => setForgotModal(true)}
                    className="font-medium hover:underline"
                    style={{color: 'var(--brand-primary)'}}
                  >
                    Forgot password?
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  style={{backgroundColor: 'var(--brand-btn)'}}
                  className="w-full py-2.5 px-4 rounded-[10px] text-sm font-semibold text-white flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-50 shadow-sm"
                >
                  <span>{loading ? 'Signing in...' : 'Sign in'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5" style={{color: 'var(--brand-primary)'}} />
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  OTP Verification
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Enter the 6-digit verification code sent simultaneously to your Email and Ethiopian phone number. Expires in{' '}
                <strong className="text-slate-900 dark:text-white">
                  {otpState.expiresInMinutes} minutes
                </strong>
                .
              </p>

              <div className="p-3.5 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 space-y-1.5 text-xs">
                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <Mail className="w-3.5 h-3.5 shrink-0" style={{color: 'var(--brand-primary)'}} />
                  <span>
                    Email: <span className="font-mono font-semibold">{otpState.emailDestination}</span>
                  </span>
                </div>
                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <Smartphone className="w-3.5 h-3.5 shrink-0" style={{color: 'var(--brand-primary)'}} />
                  <span>
                    SMS: <span className="font-mono font-semibold">{otpState.phoneDestination}</span>
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  6-Digit OTP Code
                </label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full px-4 py-2.5 text-center tracking-[0.4em] font-mono text-lg rounded-[10px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20"
                />
              </div>

              <div className="flex items-center justify-end text-xs">
                <button
                  type="button"
                  disabled={resending}
                  onClick={() => void handleResendOtp()}
                  className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 hover:underline disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                  {resending ? 'Sending...' : 'Resend OTP (Email & SMS)'}
                </button>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setOtpState(null);
                    setOtpCode('');
                  }}
                  className="px-4 py-2.5 text-sm font-medium rounded-[10px] border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={loading || otpCode.length < 6}
                  style={{backgroundColor: 'var(--brand-btn)'}}
                  className="flex-1 py-2.5 px-4 rounded-[10px] text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50"
                >
                  {loading ? 'Verifying...' : 'Verify & Sign In'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="px-7 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex items-center justify-center text-[11px] text-slate-500 dark:text-slate-400">
          <span>© {new Date().getFullYear()} {companyName}</span>
        </div>
      </div>

      <Modal
        open={forgotModal}
        onClose={() => setForgotModal(false)}
        title="Password Recovery Policy"
        size="sm"
      >
        <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
          For enterprise audit compliance, password resets are issued by a{' '}
          <strong>Super Admin</strong> or <strong>Admin</strong> from User Management.
          Once reset, you will receive a temporary password and be prompted to set a
          personal password upon your next sign-in.
        </p>
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={() => setForgotModal(false)}
            style={{backgroundColor: 'var(--brand-btn)'}}
            className="px-4 py-2 text-sm font-semibold text-white rounded-[10px]"
          >
            Understood
          </button>
        </div>
      </Modal>
    </div>
  );
};
