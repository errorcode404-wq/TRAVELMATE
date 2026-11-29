import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Eye, EyeOff, Lock, Mail, Plane, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import Button from '../components/common/Button';
import Input from '../components/common/Input';
import GoogleSignInButton from '../components/auth/GoogleSignInButton';

const PENDING_REGISTRATION_KEY = 'pendingRegistrationSignup';

const readPendingRegistration = () => {
  try {
    sessionStorage.removeItem('pendingEmailVerification');
    const saved = sessionStorage.getItem(PENDING_REGISTRATION_KEY);
    if (!saved) return null;

    const pending = JSON.parse(saved);
    const hasSharedFields = typeof pending.name === 'string'
      && typeof pending.email === 'string'
      && Number.isFinite(pending.serverOffsetMs);
    const hasCodeStage = pending.phase === 'code'
      && Number.isFinite(Date.parse(pending.expiresAt))
      && Number.isFinite(Date.parse(pending.resendAvailableAt));
    const hasPasswordStage = pending.phase === 'password'
      && typeof pending.registrationToken === 'string'
      && Number.isFinite(Date.parse(pending.registrationTokenExpiresAt));

    if (hasSharedFields && (hasCodeStage || hasPasswordStage)) return pending;
    sessionStorage.removeItem(PENDING_REGISTRATION_KEY);
  } catch {
    return null;
  }
  return null;
};

const savePendingRegistration = (pending) => {
  try {
    sessionStorage.setItem(PENDING_REGISTRATION_KEY, JSON.stringify(pending));
    return true;
  } catch {
    return false;
  }
};

const clearPendingRegistration = () => {
  try {
    sessionStorage.removeItem(PENDING_REGISTRATION_KEY);
  } catch {
    return false;
  }
  return true;
};

const formatCountdown = (seconds) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

const remainingSeconds = (timestamp, serverOffsetMs, now) => {
  const expiry = Date.parse(timestamp);
  if (!Number.isFinite(expiry)) return 0;
  return Math.max(0, Math.ceil((expiry - (now + serverOffsetMs)) / 1000));
};

const Register = () => {
  const {
    user,
    register,
    verifyEmail,
    completeRegistration,
    resendVerificationCode,
    googleLogin,
  } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(readPendingRegistration);
  const [phase, setPhase] = useState(() => pending?.phase || 'details');
  const [name, setName] = useState(() => pending?.name || '');
  const [email, setEmail] = useState(() => pending?.email || '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  const submittingRef = useRef(false);

  const secondsLeft = pending?.expiresAt
    ? remainingSeconds(pending.expiresAt, pending.serverOffsetMs, now)
    : 0;
  const resendSecondsLeft = pending?.resendAvailableAt
    ? remainingSeconds(pending.resendAvailableAt, pending.serverOffsetMs, now)
    : 0;
  const registrationExpired = Boolean(
    pending
    && phase === 'password'
    && remainingSeconds(pending.registrationTokenExpiresAt, pending.serverOffsetMs, now) === 0
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (user) navigate('/dashboard');
  }, [user, navigate]);

  const persistPending = (nextPending) => {
    setPending(nextPending);
    setPhase(nextPending.phase);
    return savePendingRegistration(nextPending);
  };

  const handleSendVerification = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    setErrorMsg('');
    setNotice('');

    try {
      const result = await register(name.trim(), email.trim());
      if (!result.success) {
        setErrorMsg(result.error || 'Unable to send a verification code. Please try again.');
        return;
      }

      const serverData = result.verification;
      const nextPending = {
        phase: 'code',
        name: name.trim(),
        email: email.trim().toLowerCase(),
        expiresAt: serverData.expiresAt,
        resendAvailableAt: serverData.resendAvailableAt,
        serverOffsetMs: Date.parse(serverData.serverNow) - Date.now(),
      };
      const saved = persistPending(nextPending);
      if (!saved) setNotice('Keep this tab open to finish signup on this device.');
      setCode('');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleVerifyCode = async () => {
    if (submittingRef.current || !pending || secondsLeft === 0 || code.length !== 6) return;
    submittingRef.current = true;
    setLoading(true);
    setErrorMsg('');
    setNotice('');

    try {
      const result = await verifyEmail(pending.email, code);
      if (!result.success) {
        setErrorMsg(result.error || 'Unable to verify this code. Please try again.');
        return;
      }

      const serverData = result.registration;
      const nextPending = {
        ...pending,
        phase: 'password',
        registrationToken: serverData.registrationToken,
        registrationTokenExpiresAt: serverData.registrationTokenExpiresAt,
        serverOffsetMs: Date.parse(serverData.serverNow) - Date.now(),
      };
      const saved = persistPending(nextPending);
      setNotice(saved
        ? 'Email verified. Set a password to finish creating your account.'
        : 'Email verified. Keep this tab open to finish creating your account.');
      setCode('');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleCompleteRegistration = async () => {
    if (submittingRef.current || !pending?.registrationToken) return;
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    setErrorMsg('');
    setNotice('');

    try {
      const result = await completeRegistration(pending.registrationToken, password);
      if (!result.success) {
        setErrorMsg(result.error || 'Unable to create your account. Please try again.');
        return;
      }

      clearPendingRegistration();
      setPending(null);
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (
      submittingRef.current
      || resending
      || !pending
      || (secondsLeft > 0 && resendSecondsLeft > 0)
    ) return;
    setResending(true);
    setErrorMsg('');
    setNotice('');

    try {
      const result = secondsLeft === 0
        ? await register(pending.name, pending.email)
        : await resendVerificationCode(pending.email);
      if (!result.success) {
        setErrorMsg(result.error || 'Unable to send a new code. Please try again.');
        return;
      }

      const serverData = result.verification;
      const nextPending = {
        ...pending,
        expiresAt: serverData.expiresAt,
        resendAvailableAt: serverData.resendAvailableAt,
        serverOffsetMs: Date.parse(serverData.serverNow) - Date.now(),
      };
      const saved = persistPending(nextPending);
      setCode('');
      setNotice(saved
        ? 'If this email is eligible, a new verification code will be sent.'
        : 'Keep this tab open while the new verification code is active.');
    } finally {
      setResending(false);
    }
  };

  const handleStartOver = (clearEmail = false) => {
    clearPendingRegistration();
    setPending(null);
    setPhase('details');
    setCode('');
    setPassword('');
    setConfirmPassword('');
    setErrorMsg('');
    setNotice('');
    if (clearEmail) setEmail('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (phase === 'details') {
      await handleSendVerification();
    } else if (phase === 'code') {
      await handleVerifyCode();
    } else {
      await handleCompleteRegistration();
    }
  };

  const handleGoogleSuccess = async (credential) => {
    setErrorMsg('');
    const result = await googleLogin(credential);
    if (result.success) {
      navigate('/dashboard');
    } else {
      setErrorMsg(result.error || 'Google sign-in failed. Please try again.');
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#0B0D13] via-[#0E1118] to-[#0B0D13] text-white flex items-center justify-center p-4 relative overflow-hidden">
      <motion.div
        initial={{ opacity: 0, y: 25 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="w-full max-w-md relative z-10"
      >
        <div className="text-center mb-8">
          <Link to="/" className="inline-flex items-center gap-3 mb-3">
            <div className="w-11 h-11 bg-white/[0.08] border border-white/10 rounded-2xl flex items-center justify-center shadow-md">
              <Plane className="text-white" size={20} />
            </div>
            <span className="text-2xl font-bold text-white tracking-tight">
              Travel<span className="text-neutral-400">Mate</span>
            </span>
          </Link>
          <p className="text-neutral-400 text-sm">Join the expedition planning platform</p>
        </div>

        <div className="rounded-2xl bg-[#13161F] p-8 border border-white/10 shadow-2xl">
          <h2 className="text-2xl font-black text-white mb-2">Create Account</h2>
          <p className="text-xs text-neutral-400 mb-6">Start planning your dream itineraries today</p>

          {errorMsg && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="mb-5 p-3.5 bg-red-500/10 border border-red-500/30 rounded-xl text-xs text-red-400 font-medium"
              role="alert"
            >
              {errorMsg}
            </motion.div>
          )}

          {notice && (
            <div
              className="mb-5 p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-300 font-medium"
              role="status"
            >
              {notice}
            </div>
          )}

          {pending && phase === 'code' && (
            <p className="mb-5 text-xs leading-5 text-white/55">
              Enter the six-digit code sent to <span className="font-semibold text-white/80">{pending.email}</span>.
            </p>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Full Name"
              type="text"
              placeholder="Alex Rivera"
              icon={User}
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              readOnly={phase !== 'details'}
            />

            <Input
              label="Email Address"
              type="email"
              placeholder="alex@example.com"
              icon={Mail}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              readOnly={phase !== 'details'}
            />

            {phase === 'code' && (
              <>
                <Input
                  label="Verification Code"
                  type="text"
                  placeholder="000000"
                  icon={ShieldCheck}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                    setErrorMsg('');
                  }}
                  required
                  aria-invalid={Boolean(errorMsg)}
                  disabled={loading || resending}
                />
                <div className="flex items-center justify-between text-xs text-white/50">
                  <span>Code expires in</span>
                  <span className={secondsLeft === 0 ? 'font-bold text-red-400' : 'font-mono font-bold text-amber-400'}>
                    {formatCountdown(secondsLeft)}
                  </span>
                </div>
                {secondsLeft === 0 && (
                  <p className="text-xs text-amber-300/80">
                    This code has expired. Request a new code to continue.
                  </p>
                )}
                <Button
                  type="submit"
                  variant="gradient"
                  size="lg"
                  fullWidth
                  loading={loading}
                  disabled={code.length !== 6 || secondsLeft === 0}
                  icon={ShieldCheck}
                >
                  Verify Code
                </Button>
                <div className="flex flex-col items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleResend}
                    disabled={loading || resending || (secondsLeft > 0 && resendSecondsLeft > 0)}
                    className="text-sm font-semibold text-electric-cyan transition hover:underline disabled:cursor-not-allowed disabled:text-white/35 disabled:no-underline"
                  >
                    {resending
                      ? 'Sending code...'
                      : secondsLeft > 0 && resendSecondsLeft > 0
                          ? `Resend code in ${formatCountdown(resendSecondsLeft)}`
                          : 'Resend code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartOver(true)}
                    disabled={loading || resending}
                    className="text-xs text-white/45 transition hover:text-white/75"
                  >
                    Use another email
                  </button>
                </div>
              </>
            )}

            {phase === 'password' && (
              <>
                {registrationExpired && (
                  <div className="space-y-3">
                    <p className="text-xs text-amber-300/80">
                      This verification has expired. Start signup again to request a new code.
                    </p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="md"
                      fullWidth
                      onClick={() => handleStartOver()}
                    >
                      Start signup again
                    </Button>
                  </div>
                )}
                <Input
                  label="Password (min 8 chars, 1 uppercase, 1 number)"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  icon={Lock}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  rightElement={
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-white/40 hover:text-white transition-colors"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  }
                />

                <Input
                  label="Confirm Password"
                  type={showPassword ? 'text' : 'password'}
                  placeholder="••••••••"
                  icon={Lock}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  required
                />
              </>
            )}

            {phase !== 'code' && (
              <div className="pt-2">
                <Button
                  type="submit"
                  variant="gradient"
                  size="lg"
                  loading={loading}
                  disabled={registrationExpired}
                  fullWidth
                >
                  {phase === 'password' ? 'Create Account' : 'Send Verification'}
                </Button>
              </div>
            )}
          </form>

          {phase === 'details' && (
            <>
              <div className="my-5 flex items-center gap-3 text-xs text-white/40">
                <span className="h-px flex-1 bg-white/10" />
                or
                <span className="h-px flex-1 bg-white/10" />
              </div>
              <GoogleSignInButton
                onSuccess={handleGoogleSuccess}
                onError={setErrorMsg}
              />
            </>
          )}

          <div className="mt-6 pt-6 border-t border-white/10 text-center text-xs text-white/50">
            Already have an account?{' '}
            <Link to="/login" className="text-electric-cyan font-bold hover:underline">
              Sign in
            </Link>
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export default Register;
