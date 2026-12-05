import { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { API_BASE, useAuth } from '@/src/auth';
import { clearAccountLocalData } from '@/src/accountStorage';
import { theme } from '@/src/theme';
import { SosPill112 } from '@/src/ui/kit';

/**
 * Public, unauthenticated account-deletion page — reachable without signing
 * in, for anyone who has already uninstalled the app but still wants their
 * data erased (Google Play "Account deletion" requirement).
 *
 * Two steps, mirroring /forgot-password's OTP pattern:
 *   1. Enter the account email  → backend emails a 6-digit code
 *   2. Enter the code + confirm → backend verifies and permanently deletes
 *      the account and every row linked to it. No recovery window.
 */
// B-30 / W1-J11 (12 Nov 2026): every call on this public page goes through
// postJson so a slow network times out (20 s) with a clear message, and an
// error page that is not JSON (e.g. a 502/503 gateway page) no longer shows a
// raw parse error.
const NETWORK_MSG = 'Could not reach DHARA. Check your internet connection and try again.';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function postJson(path: string, body: unknown): Promise<{ res: Response; data: any }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch {
    throw new Error(NETWORK_MSG);
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => null);
  return { res, data };
}

function errorText(res: Response, data: any, fallback: string): string {
  if (typeof data?.detail === 'string' && data.detail) return data.detail;
  if (typeof data?.detail?.message === 'string' && data.detail.message) return data.detail.message;
  if (res.status >= 500) return `DHARA's server had a problem (error ${res.status}). Please try again in a moment.`;
  return fallback;
}

const PHONE_RE = /^\+?\d{10,15}$/;

function DeletionInfoAndRequest() {
  const [contact, setContact] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    const value = contact.trim();
    if (!EMAIL_RE.test(value) && !PHONE_RE.test(value.replace(/[\s\-()]/g, ''))) {
      setError('Please enter the email address or phone number on your account.');
      return;
    }
    setLoading(true);
    try {
      const { res, data } = await postJson('/api/account/deletion-request', { contact: value, reason: reason.trim() });
      if (!res.ok) {
        setError(errorText(res, data, 'Could not send the request. Please try again.'));
        return;
      }
      setSent(data?.message || 'Thanks. Your request has been received.');
    } catch (e: any) {
      setError(e?.message || NETWORK_MSG);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <View style={styles.card} testID="deletion-info">
        <Text style={styles.heading}>How to delete your account</Text>
        <Text style={styles.sub}>In the DHARA app: open Me, then Settings, then tap Delete account.</Text>
        <Text style={styles.heading2}>What is deleted, and when</Text>
        <Text style={styles.sub}>
          Your account, profile, chat history, bookmarks, saved places, trusted contacts, journeys, scans,
          evidence backups and usage data. Deleting in the app, or with the emailed code above, removes these
          straight away. FIR drafts and complaint sessions are unlinked from you at once and removed 30 days later.
          A request sent with the form below is handled by our team within 30 days.
        </Text>
      </View>

      <View style={styles.card} testID="deletion-request-card">
        <Text style={styles.heading}>Can’t open the app? Send a request</Text>
        {sent ? (
          <Text style={styles.sub} testID="deletion-request-done">{sent}</Text>
        ) : (
          <>
            <Text style={styles.label}>Registered email or phone</Text>
            <TextInput
              testID="dr-contact-input"
              style={styles.input}
              value={contact}
              onChangeText={setContact}
              placeholder="you@example.com or +91…"
              placeholderTextColor={theme.colors.onSurfaceTertiary}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Text style={styles.label}>Reason (optional)</Text>
            <TextInput
              testID="dr-reason-input"
              style={[styles.input, { minHeight: 72, textAlignVertical: 'top' }]}
              value={reason}
              onChangeText={(t) => setReason(t.slice(0, 500))}
              multiline
              maxLength={500}
            />
            {error && <Text style={styles.error} testID="dr-error">{error}</Text>}
            <Pressable
              testID="dr-submit-button"
              style={[styles.btn, loading && { opacity: 0.6 }]}
              disabled={loading}
              onPress={submit}
              accessibilityRole="button"
            >
              {loading ? <ActivityIndicator color={theme.colors.onBrandPrimary} /> : <Text style={styles.btnText}>Send deletion request</Text>}
            </Pressable>
          </>
        )}
      </View>
    </>
  );
}

export default function DeleteAccount() {
  const router = useRouter();
  const [step, setStep] = useState<'request' | 'verify' | 'done'>('request');
  const params = useLocalSearchParams<{ email?: string }>();
  const { token, user, logoutAfterAccountDeletion, clearSessionExpired } = useAuth();
  const [email, setEmail] = useState(typeof params.email === 'string' ? params.email : '');
  const [code, setCode] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const requestCode = async () => {
    setError(null);
    if (!EMAIL_RE.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    setLoading(true);
    try {
      const { res, data } = await postJson('/api/account-deletion/request-otp', { email: email.trim().toLowerCase() });
      if (!res.ok) {
        setError(errorText(res, data, 'Could not send the code. Please try again.'));
        return;
      }
      setNotice(data?.message || 'Check your email for a 6-digit code.');
      setStep('verify');
    } catch (e: any) {
      setError(e?.message || NETWORK_MSG);
    } finally {
      setLoading(false);
    }
  };

  const confirmDelete = async () => {
    setError(null);
    if (code.trim().length < 4) {
      setError('Enter the 6-digit code from your email.');
      return;
    }
    if (!confirmChecked) {
      setError('Please confirm you understand this cannot be undone.');
      return;
    }
    setLoading(true);
    try {
      const { res, data } = await postJson('/api/account-deletion/verify', { email: email.trim().toLowerCase(), code: code.trim() });
      if (!res.ok) {
        setError(errorText(res, data, 'Deletion failed. Please try again.'));
        return;
      }
      setStep('done');
      // B-91: this screen stays open after deletion (no redirect to /login),
      // but if the user does navigate there afterwards, any other screen's
      // in-flight call on this now-invalid token can race in a 401 and flag
      // sessionExpired, showing "Your session has expired" -- misleading,
      // since the user chose to delete their account. Clear it here too.
      if (token) {
        // D-09 / B-17: if the account just deleted is the one signed in on this
        // phone, remove its on-device copies too.
        if (user && user.email?.toLowerCase() === email.trim().toLowerCase()) {
          await clearAccountLocalData(user.id);
        }
        await logoutAfterAccountDeletion().catch(() => {});
        clearSessionExpired();
      }
    } catch (e: any) {
      setError(e?.message || NETWORK_MSG);
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} testID="delete-account-screen">
      <KeyboardAwareScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
      >
        {/* 27 Nov: SOS 112 at the top, like every other screen (was the floating SOS). */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 }}>
          {/* 27 Nov: a way back at the top (there was only a link at the bottom). */}
          <Pressable testID="delete-account-back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 }} accessibilityRole="button" accessibilityLabel="Go back">
            <Ionicons name="chevron-back" size={22} color={theme.colors.onBrandPrimary} />
            <Text style={{ color: theme.colors.onBrandPrimary, fontSize: 13, fontFamily: 'InterSemiBold' }}>Back</Text>
          </Pressable>
          <SosPill112 testID="delete-account-sos" />
        </View>
        <Text style={styles.brand}>DHARA</Text>
        <Text style={styles.tag}>Delete your account</Text>

        <View style={styles.card}>
          {step === 'request' && (
            <>
              <Text style={styles.heading}>Delete your Dhara account</Text>
              <Text style={styles.sub}>
                This permanently deletes your account, chat history, bookmarks, drafts and
                usage data. This cannot be undone. Enter the email on your account and we
                will send you a 6-digit code to confirm it is really you.
              </Text>

              <Text style={styles.label}>Email</Text>
              <TextInput
                testID="da-email-input"
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={theme.colors.onSurfaceTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
              />

              {error && (
                <Text style={styles.error} testID="da-error">
                  {error}
                </Text>
              )}

              <Pressable
                testID="da-send-code-button"
                style={[styles.btn, loading && { opacity: 0.6 }]}
                disabled={loading}
                onPress={requestCode}
              >
                {loading ? (
                  <ActivityIndicator color={theme.colors.onBrandPrimary} />
                ) : (
                  <Text style={styles.btnText}>Send me a code</Text>
                )}
              </Pressable>
            </>
          )}

          {step === 'verify' && (
            <>
              <Text style={styles.heading}>Confirm deletion</Text>
              <Text style={styles.sub}>
                {notice || 'Check your email for a 6-digit code.'}
              </Text>
              <Text style={styles.sub}>
                Sent to {email.trim().toLowerCase()} · expires in 10 minutes.
              </Text>

              <Text style={styles.label}>6-digit code</Text>
              <TextInput
                testID="da-code-input"
                style={[styles.input, styles.codeInput]}
                value={code}
                onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                placeholderTextColor={theme.colors.onSurfaceTertiary}
                keyboardType="number-pad"
                maxLength={6}
              />

              <Pressable
                testID="da-confirm-checkbox"
                style={styles.checkRow}
                onPress={() => setConfirmChecked(!confirmChecked)}
              >
                <View style={[styles.checkbox, confirmChecked && styles.checkboxChecked]}>
                  {confirmChecked && <Ionicons name="checkmark" size={14} color={theme.colors.onBrandPrimary} />}
                </View>
                <Text style={styles.checkLabel}>
                  I understand this permanently deletes my account and all my data, and
                  cannot be undone.
                </Text>
              </Pressable>

              {error && (
                <Text style={styles.error} testID="da-error">
                  {error}
                </Text>
              )}

              <Pressable
                testID="da-delete-button"
                style={[styles.dangerBtn, loading && { opacity: 0.6 }]}
                disabled={loading}
                onPress={confirmDelete}
              >
                {loading ? (
                  <ActivityIndicator color={theme.colors.onBrandPrimary} />
                ) : (
                  <Text style={styles.btnText}>Permanently delete my account</Text>
                )}
              </Pressable>

              <Pressable
                testID="da-resend-button"
                style={styles.secondaryBtn}
                disabled={loading}
                onPress={requestCode}
              >
                <Text style={styles.link}>{'Didn\u2019t get it? Send again'}</Text>
              </Pressable>
            </>
          )}

          {step === 'done' && (
            <>
              <View style={styles.doneIcon}>
                <Ionicons name="checkmark-circle" size={44} color={theme.colors.brand} />
              </View>
              <Text style={styles.heading}>Account deleted</Text>
              <Text style={styles.sub}>
                Your Dhara account and all associated data have been permanently deleted.
                You can close this page.
              </Text>
            </>
          )}

          {step !== 'done' && (
            <View style={styles.row}>
              <Text style={styles.sub}>Changed your mind? </Text>
              <Link href="/login" asChild>
                <Pressable testID="go-to-login" accessibilityRole="link" style={{ minHeight: 44, justifyContent: "center" }}>
                  <Text style={styles.link}>Back to sign in</Text>
                </Pressable>
              </Link>
            </View>
          )}
        </View>

        {/* Play account-deletion policy (5 Dec): how deletion works + a request
            form for people who cannot open the app. */}
        <DeletionInfoAndRequest />

        <Text style={styles.footer}>सत्य • अहिंसा • अधिकार</Text>
        <Text style={styles.copyright}>
          © {new Date().getFullYear()} Callistus Moses · An Msafe product
        </Text>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.brand },
  scroll: { flexGrow: 1, padding: theme.spacing.xl, paddingTop: theme.spacing.xxl },
  brand: {
    fontFamily: theme.fonts.brand, letterSpacing: 1.5,
    fontSize: 28,
    color: theme.colors.onBrandPrimary,
    textAlign: 'center',
    marginTop: theme.spacing.lg,
  },
  tag: { color: theme.colors.headerTagline, textAlign: 'center', marginTop: 4, fontFamily: 'Inter', fontSize: 13 },
  card: {
    backgroundColor: theme.colors.surface,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.xl,
    marginTop: theme.spacing.xl,
  },
  heading: {
    fontFamily: theme.fonts.display,
    fontSize: 19,
    color: theme.colors.onSurface,
    fontWeight: '700',
  },
  sub: { color: theme.colors.onSurfaceSecondary, marginTop: 6, lineHeight: 18 },
  heading2: { fontFamily: 'InterBold', fontSize: 15, color: theme.colors.onSurface, marginTop: theme.spacing.lg },
  label: {
    color: theme.colors.onSurfaceSecondary,
    marginTop: theme.spacing.lg,
    marginBottom: theme.spacing.sm,
    fontFamily: 'InterSemiBold',
  },
  input: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    fontFamily: 'Inter', fontSize: 14,
    color: theme.colors.onSurface,
    backgroundColor: theme.colors.paper,
  },
  codeInput: { fontSize: 21, letterSpacing: 8, textAlign: 'center', fontFamily: 'InterBold'},
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: theme.spacing.lg },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxChecked: { backgroundColor: theme.colors.error, borderColor: theme.colors.error },
  checkLabel: { flex: 1, color: theme.colors.onSurfaceSecondary, fontFamily: 'Inter', fontSize: 12, lineHeight: 16 },
  btn: {
    backgroundColor: theme.colors.brand,
    padding: theme.spacing.lg,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    marginTop: theme.spacing.xl,
    minHeight: 52,
  },
  dangerBtn: {
    backgroundColor: theme.colors.error,
    padding: theme.spacing.lg,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    marginTop: theme.spacing.xl,
    minHeight: 52,
  },
  btnText: { color: theme.colors.onBrandPrimary, fontFamily: 'InterBold', fontSize: 13 },
  secondaryBtn: { alignItems: 'center', paddingVertical: theme.spacing.md, minHeight: 44 },
  row: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', marginTop: theme.spacing.lg },
  link: { color: theme.colors.brandSecondary, fontFamily: 'InterBold'},
  error: { color: theme.colors.error, marginTop: theme.spacing.md, fontFamily: 'Inter', fontSize: 12 },
  doneIcon: { alignItems: 'center', marginBottom: theme.spacing.md },
  footer: {
    textAlign: 'center',
    color: theme.colors.brandSecondary,
    marginTop: theme.spacing.xxl,
    letterSpacing: 2,
  },
  copyright: {
    textAlign: 'center',
    color: '#64788A',
    marginTop: theme.spacing.md,
    fontFamily: 'Inter', fontSize: 12,
    letterSpacing: 0.5,
  },
});
