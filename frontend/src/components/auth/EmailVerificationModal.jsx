import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { CheckCircle2, Mail, ShieldCheck } from 'lucide-react';
import Button from '../common/Button';

const formatCountdown = (seconds) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

const remainingSeconds = (timestamp, serverOffsetMs) =>
  Math.max(0, Math.ceil((Date.parse(timestamp) - (Date.now() + serverOffsetMs)) / 1000));

const EmailVerificationModal = ({
  email,
  expiresAt: initialExpiresAt,
  resendAvailableAt: initialResendAvailableAt,
  serverOffsetMs: initialServerOffsetMs,
  onVerify,
  onResend,
  onDismiss,
  onVerified,
}) => {
  const [code, setCode] = useState('');
  const [expiresAt, setExpiresAt] = useState(initialExpiresAt);
  const [resendAvailableAt, setResendAvailableAt] = useState(initialResendAvailableAt);
  const [serverOffsetMs, setServerOffsetMs] = useState(initialServerOffsetMs);
  const [secondsLeft, setSecondsLeft] = useState(() =>
    remainingSeconds(initialExpiresAt, initialServerOffsetMs)
  );
  const [resendSecondsLeft, setResendSecondsLeft] = useState(() =>
    remainingSeconds(initialResendAvailableAt, initialServerOffsetMs)
  );
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [verified, setVerified] = useState(false);
  const submittingRef = useRef(false);
  const successTimeoutRef = useRef(null);

  useEffect(() => {
    const updateCountdowns = () => {
      setSecondsLeft(remainingSeconds(expiresAt, serverOffsetMs));
      setResendSecondsLeft(remainingSeconds(resendAvailableAt, serverOffsetMs));
    };

    updateCountdowns();
    const timer = window.setInterval(updateCountdowns, 250);
    return () => window.clearInterval(timer);
  }, [expiresAt, resendAvailableAt, serverOffsetMs]);

  useEffect(() => () => window.clearTimeout(successTimeoutRef.current), []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submittingRef.current || code.length !== 6 || secondsLeft === 0) return;

    submittingRef.current = true;
    setLoading(true);
    setError('');
    const result = await onVerify(email, code);
    submittingRef.current = false;
    setLoading(false);

    if (!result.success) {
      setError(result.error || 'Unable to verify this code. Please try again.');
      return;
    }

    setVerified(true);
    successTimeoutRef.current = window.setTimeout(onVerified, 900);
  };

  const handleResend = async () => {
    if (resending || resendSecondsLeft > 0) return;
    setResending(true);
    setError('');
    setNotice('');
    const result = await onResend(email);
    setResending(false);

    if (!result.success) {
      setError(result.error || 'Unable to send a new code. Please try again.');
      return;
    }

    const next = result.verification;
    const offset = Date.parse(next.serverNow) - Date.now();
    const pending = {
      email,
      expiresAt: next.expiresAt,
      resendAvailableAt: next.resendAvailableAt,
      serverOffsetMs: offset,
    };
    sessionStorage.setItem('pendingEmailVerification', JSON.stringify(pending));
    setExpiresAt(next.expiresAt);
    setResendAvailableAt(next.resendAvailableAt);
    setServerOffsetMs(offset);
    setCode('');
    setNotice('If this account is eligible, a new verification code will be sent.');
  };

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="presentation"
    >
      <motion.section
          role="dialog"
          aria-modal="true"
          aria-labelledby="email-verification-title"
          aria-describedby="email-verification-description"
          initial={{ opacity: 0, scale: 0.96, y: 18 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 18 }}
          transition={{ duration: 0.2 }}
          className="w-full max-w-md rounded-2xl border border-white/10 bg-[#13161F] p-6 shadow-2xl sm:p-8"
        >
          <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-electric-cyan/20 bg-electric-cyan/10 text-electric-cyan">
            {verified ? <CheckCircle2 size={22} /> : <Mail size={22} />}
          </div>
          <h2 id="email-verification-title" className="text-xl font-black text-white">
            {verified ? 'Email verified' : 'Verify your email'}
          </h2>
          <p id="email-verification-description" className="mt-2 text-sm leading-6 text-white/55">
            {verified
              ? 'Your account is ready. Taking you to your travel workspace...'
              : <>We sent a six-digit code to <span className="font-semibold text-white/80">{email}</span>. Enter it below to finish creating your account.</>}
          </p>

          {!verified && (
            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <label htmlFor="verification-code" className="block text-xs font-semibold uppercase tracking-wider text-white/70">
                Verification code
              </label>
              <input
                id="verification-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                  setError('');
                }}
                placeholder="000000"
                aria-describedby="verification-countdown"
                aria-invalid={Boolean(error)}
                className="w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-center text-xl font-bold tracking-[0.5em] text-white placeholder-white/20 transition focus:border-electric-blue focus:outline-none focus:ring-1 focus:ring-electric-blue/40"
                disabled={loading}
                autoFocus
              />
              <div id="verification-countdown" className="flex items-center justify-between text-xs text-white/50">
                <span>Code expires in</span>
                <span className={secondsLeft === 0 ? 'font-bold text-red-400' : 'font-mono font-bold text-electric-cyan'}>
                  {formatCountdown(secondsLeft)}
                </span>
              </div>
              {secondsLeft === 0 && (
                <p className="text-xs text-amber-300/80">
                  This code has expired. Request a new one or restart signup.
                </p>
              )}

              {error && (
                <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
                  {error}
                </div>
              )}
              {notice && (
                <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
                  {notice}
                </div>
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
                Verify Email
              </Button>

              <div className="flex flex-col items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resending || resendSecondsLeft > 0}
                  className="text-sm font-semibold text-electric-cyan transition hover:underline disabled:cursor-not-allowed disabled:text-white/35 disabled:no-underline"
                >
                  {resending
                    ? 'Sending code...'
                    : resendSecondsLeft > 0
                      ? `Resend code in ${formatCountdown(resendSecondsLeft)}`
                      : 'Resend code'}
                </button>
                <button
                  type="button"
                  onClick={onDismiss}
                  disabled={loading || resending}
                  className="text-xs text-white/45 transition hover:text-white/75"
                >
                  Verify later
                </button>
              </div>
            </form>
          )}
      </motion.section>
    </motion.div>
  );
};

export default EmailVerificationModal;
