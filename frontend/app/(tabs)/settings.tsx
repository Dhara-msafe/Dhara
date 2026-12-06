import React, { useEffect, useState, useRef, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, Modal, Platform, Switch, Animated, Linking, TextInput, ActivityIndicator } from 'react-native';
import { PageTitleRow } from '@/src/ui/PageTitleRow';
import { crossAlert } from '@/src/utils/crossAlert';
import Slider from '@react-native-community/slider';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { tabBackTarget } from '@/src/tabBackTarget';
import { useAndroidBack } from '@/src/useAndroidBack';
import { useAuth, API_BASE, Language, TtsVoiceMode } from '@/src/auth';
import { clearAccountLocalData } from '@/src/accountStorage';
import { theme } from '@/src/theme';
import { SOSButton } from '@/src/components/SOSButton';
import { getPushPermissionState, enablePushNotifications, PushPermissionState } from '@/src/push';
import { t } from '@/src/i18n';
import { formatDateDMY } from '@/src/dateFormat';
import { UI_V22_P6 } from '@/src/uiV22Flags';
import { VOICE_COMPANION_ENABLED, isVoiceReadAloudOn, setVoiceReadAloud } from '@/src/voice/speechGate';

// Batch FREE-V1-001: Pro upgrade / Stripe / Razorpay payment UI gated off for v1.
const PRO_UPGRADE_ENABLED = process.env.EXPO_PUBLIC_PRO_UPGRADE_ENABLED === 'true';

export default function Settings() {
  const { user, token, logout, language, setLanguage, autoSpeak, setAutoSpeak, ttsVolume, setTtsVolume, ttsVoiceMode, setTtsVoiceMode, refreshUser, forceLogout, clearSessionExpired, logoutAfterAccountDeletion } = useAuth();
  // Voice gate switch (22 Nov): the control "Voice is off" points to. Reads
  // the gate on focus so a Listen tap elsewhere (which records consent) shows.
  const [voiceOn, setVoiceOn] = useState(isVoiceReadAloudOn());
  useFocusEffect(useCallback(() => { setVoiceOn(isVoiceReadAloudOn()); }, []));
  const router = useRouter();
  // Back goes to the screen that opened Settings (Me by default, Ask with ?from=ask).
  const { from } = useLocalSearchParams<{ from?: string }>();
  // Android's Back goes where the on-screen arrow goes (not Home).
  useAndroidBack(() => router.navigate(tabBackTarget(from) as any));
  const [langs, setLangs] = useState<Language[]>([]);
  const [showLang, setShowLang] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [termsText, setTermsText] = useState('');
  const [pushState, setPushState] = useState<PushPermissionState>('undetermined');
  const [pushTestBusy, setPushTestBusy] = useState(false);
  // Brief visual confirmation when language changes
  const [langConfirm, setLangConfirm] = useState<string | null>(null);
  const langFadeAnim = useRef(new Animated.Value(0)).current;

  // Account deletion — irreversible, so it requires re-entering the account
  // password before we call the backend (see handle_permissions/auth-bug
  // pattern of never dead-ending, but this action is intentionally final).
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const flashLangConfirm = (name: string) => {
    setLangConfirm(name);
    Animated.sequence([
      Animated.timing(langFadeAnim, { toValue: 1, duration: 200, useNativeDriver: true }),
      Animated.delay(1800),
      Animated.timing(langFadeAnim, { toValue: 0, duration: 400, useNativeDriver: true }),
    ]).start(() => setLangConfirm(null));
  };

  useEffect(() => {
    fetch(`${API_BASE}/api/reference/languages`).then(r => r.json()).then(setLangs);
    fetch(`${API_BASE}/api/legal/terms`).then(r => r.json()).then(d => setTermsText(d.text)).catch(() => {});
    refreshUser();
    if (Platform.OS !== 'web') {
      getPushPermissionState().then(setPushState);
    } else {
      setPushState('unsupported');
    }
  }, [refreshUser]);

  const onTogglePush = async (value: boolean) => {
    if (!value) {
      // The OS doesn't let an app silently revoke its own notification
      // permission — send the user to the one place that actually can.
      crossAlert(
        'Turn off notifications',
        'To stop notifications from Dhara, turn them off in your phone\'s Settings app.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]
      );
      return;
    }
    if (!token || !user) return;
    const result = await enablePushNotifications(token, user.id);
    if (result.granted) {
      setPushState('granted');
      return;
    }
    setPushState('denied');
    if (!result.canAskAgain) {
      crossAlert(
        'Notifications are blocked',
        'You previously denied notification permission for Dhara. Open Settings to turn it on.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => Linking.openSettings() },
        ]
      );
    }
  };

  // "Send test notification" — round-trips the SuprSend relay so the user (or
  // an operator on a device build) can verify their token was registered and
  // the backend can reach them. Rate-limited server-side to 1/min per user.
  const onSendTestPush = async () => {
    if (!token || pushTestBusy) return;
    setPushTestBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/push/self-test`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) {
        crossAlert('Slow down', j?.detail || 'Please wait a minute and try again.');
      } else if (j?.status === 'sent') {
        crossAlert(
          'Test notification sent',
          'You should see a Dhara notification within a few seconds. If nothing arrives, verify permissions are on and that this is a real device build (Expo Go cannot receive push).',
        );
      } else {
        crossAlert(
          'Could not send test',
          j?.reason || 'The push relay is not reachable from this environment. This is expected in the dev pod; try again after deploying to a real Android build.',
        );
      }
    } catch (e: any) {
      crossAlert('Network error', e?.message || 'Please try again.');
    } finally {
      setPushTestBusy(false);
    }
  };

  const openDeleteModal = () => {
    setDeletePassword('');
    setDeleteError(null);
    setShowDeleteModal(true);
  };

  // B-29: this used to call fetch() directly with no timeout, so a dropped
  // connection surfaced the raw thrown error (e.g. "Network request failed" /
  // "TypeError: Failed to fetch") straight to the user instead of a readable
  // message. Now aborts after 20s and always shows a friendly message, same
  // pattern as auth.tsx's _fetchAuth / forgot-password.tsx's postJson.
  const DELETE_NETWORK_MSG = 'Could not reach DHARA. Check your internet connection and try again.';
  const submitDeleteAccount = async () => {
    if (user?.has_password === false && !user?.is_guest) {
      setShowDeleteModal(false);
      router.push({ pathname: '/delete-account', params: { email: user.email } } as any);
      return;
    }
    if (!deletePassword) {
      setDeleteError('Enter your password to confirm.');
      return;
    }
    setDeleteError(null);
    setDeleteLoading(true);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      let res: Response;
      try {
        res = await fetch(`${API_BASE}/api/account/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ password: deletePassword }),
          signal: ctrl.signal,
        });
      } catch {
        setDeleteError(DELETE_NETWORK_MSG);
        setDeleteLoading(false);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // W1-J10 (12 Nov 2026): the server can answer with an object, e.g.
        // { code: 'use_email_code', message } for a Google-only account, which
        // used to be passed straight to <Text> and crash the screen.
        const detail = data?.detail;
        if (detail?.code === 'use_email_code') {
          setShowDeleteModal(false);
          setDeleteLoading(false);
          router.push({ pathname: '/delete-account', params: { email: user?.email ?? '' } } as any);
          return;
        }
        if (res.status === 401 && detail !== 'Incorrect password.') {
          setDeleteLoading(false);
          setShowDeleteModal(false);
          await forceLogout();
          return;
        }
        setDeleteError(
          typeof detail === 'string' && detail ? detail
          : typeof detail?.message === 'string' ? detail.message
          : res.status >= 500 ? `DHARA's server had a problem (error ${res.status}). Please try again in a moment.`
          : 'Could not delete your account. Please try again.'
        );
        setDeleteLoading(false);
        return;
      }
      setShowDeleteModal(false);
      // D-09 / B-17: the account is gone, so remove its copies on this phone
      // too (saved answers, draft history, fraud checklist, interests).
      await clearAccountLocalData(user?.id);
      await logoutAfterAccountDeletion();
      // B-91: deleting the account invalidates this session's token, and any
      // other screen's in-flight call with that same token can race in with
      // a 401 right around now and flag sessionExpired — which then shows
      // "Your session has expired" on the login screen, even though nothing
      // expired: the user chose to delete their account. That is a different,
      // expected outcome, not an auth error, so clear the flag and tell the
      // login screen why we're here via the query param instead.
      clearSessionExpired();
      router.replace({ pathname: '/login', params: { accountDeleted: '1' } } as any);
    } catch (e: any) {
      setDeleteError(e?.message || DELETE_NETWORK_MSG);
      setDeleteLoading(false);
    } finally {
      clearTimeout(timer);
    }
  };

  const confirmLogout = () => {
    crossAlert('Sign out?', 'You will need to sign in again to continue.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => logout() },
    ]);
  };

  // B-20: the server previously had no way to end a session it had already
  // issued, so a signed-in token kept working on a lost or stolen phone for
  // the rest of its 30-day life no matter what. This calls the new
  // /auth/logout-everywhere endpoint, which invalidates every token ever
  // issued for this account (including this device's own) the moment it
  // runs -- so the request is followed by the SAME local logout() as the
  // ordinary sign-out button, never a bare "done" with the old session
  // left looking active on this phone.
  const [logoutAllBusy, setLogoutAllBusy] = useState(false);
  const signOutEverywhere = async () => {
    setLogoutAllBusy(true);
    try {
      await fetch(`${API_BASE}/api/auth/logout-everywhere`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // Best-effort: even if the request fails to reach the server, still log
      // this device out locally so the user isn't left believing it worked.
    } finally {
      await logout();
      router.replace('/login');
    }
  };
  const confirmLogoutAll = () => {
    crossAlert(
      'Sign out of all devices?',
      'This ends every signed-in session for your account, including this one. You will need to sign in again everywhere.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out everywhere', style: 'destructive', onPress: () => signOutEverywhere() },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={[]} testID="settings-screen">
      <PageTitleRow title={t('settings.title', language.code)} subtitle={t('settings.subtitle', language.code)} onBack={() => router.navigate(tabBackTarget(from) as any)} backTestID="settings-back" testID="settings-title" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.profile}>
          <View style={styles.avatar}><Text style={styles.avatarTxt}>{user?.name?.[0]?.toUpperCase() || 'G'}</Text></View>
          <View style={{ marginLeft: theme.spacing.md, flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.name}>{user?.name}</Text>
              {user?.is_pro && (
                <View testID="profile-pro-badge" style={styles.proBadge}>
                  <Ionicons name="star" size={10} color={theme.colors.onBrandSecondary} />
                  <Text style={styles.proBadgeText}>PRO</Text>
                </View>
              )}
            </View>
            <Text style={styles.email}>{user?.email}</Text>
            {!!user?.phone && <Text style={styles.email} testID="profile-phone">{user.phone}</Text>}
          </View>
        </View>

        {PRO_UPGRADE_ENABLED && (
          <Pressable
            testID="pro-upsell-card"
            style={[styles.upsell, user?.is_pro && { backgroundColor: theme.colors.brandTertiary }]}
            onPress={() => router.push('/upgrade')}
          >
            <Ionicons name="star" size={22} color={theme.colors.onBrandPrimary} />
            <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
              <Text style={styles.upsellTitle}>{user?.is_pro ? 'Dhara Pro · Active' : 'Upgrade to Dhara Pro'}</Text>
              <Text style={styles.upsellSub}>{user?.is_pro ? 'Lawyer-consultation-style answers unlocked' : 'Lawyer-style depth · Drafts · Escalation paths'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={theme.colors.onBrandPrimary} />
          </Pressable>
        )}

        <Text style={styles.section}>{t('settings.section.preferences', language.code)}</Text>

        <Pressable testID="pick-language" style={styles.row} onPress={() => setShowLang(true)}>
          <Ionicons name="language" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>{t('settings.language', language.code)}</Text>
            <Text style={styles.rowValue}>{language.native} · {language.name}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        <Pressable testID="pick-state" style={styles.row} onPress={() => router.push('/state')}>
          <Ionicons name="location-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>{t('settings.state', language.code)}</Text>
            <Text style={styles.rowValue}>
              {user?.state_name
                ? `${user.state_name} · local rent, liquor and fine rules added`
                : 'Not set · tap to get rules that apply where you live'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        {VOICE_COMPANION_ENABLED && (
          <View style={styles.row} testID="row-voice-read-aloud">
            <Ionicons name={voiceOn ? 'mic-outline' : 'mic-off-outline'} size={22} color={theme.colors.brand} />
            <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
              <Text style={styles.rowTitle}>Voice: read answers aloud</Text>
              <Text style={styles.rowValue}>
                {voiceOn
                  ? 'On · DHARA can speak answers (never on Women\u2019s Shield screens)'
                  : 'Off · answers show as text only'}
              </Text>
            </View>
            <Switch
              testID="voice-read-aloud-switch"
              accessibilityLabel="Voice: read answers aloud"
              accessibilityRole="switch"
              accessibilityState={{ checked: voiceOn }}
              value={voiceOn}
              onValueChange={(v) => { setVoiceOn(v); void setVoiceReadAloud(v); }}
              trackColor={{ true: theme.colors.brandSecondary, false: theme.colors.borderStrong }}
              thumbColor={theme.colors.surface}
            />
          </View>
        )}

        <View style={styles.row} testID="row-auto-speak">
          <Ionicons name="volume-high-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Answers spoken aloud automatically</Text>
            <Text style={styles.rowValue}>
              {autoSpeak ? 'On · replies read aloud after they finish' : 'Off · tap the speaker to hear a reply'}
            </Text>
          </View>
          <Switch
            testID="auto-speak-switch"
            accessibilityLabel="Answers spoken aloud automatically"
            value={autoSpeak}
            onValueChange={setAutoSpeak}
            trackColor={{ true: theme.colors.brandSecondary, false: theme.colors.borderStrong }}
            thumbColor={theme.colors.surface}
          />
        </View>

        {pushState !== 'unsupported' && (
          <>
          <View style={styles.row} testID="row-push-notifications">
            <Ionicons name="notifications-outline" size={22} color={theme.colors.brand} />
            <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
              <Text style={styles.rowTitle}>Push notifications</Text>
              <Text style={styles.rowValue}>
                {pushState === 'granted'
                  ? 'On · reminders about free questions and law updates'
                  : pushState === 'denied'
                  ? 'Off · blocked in phone Settings'
                  : 'Off · get reminders about free questions and law updates'}
              </Text>
            </View>
            <Switch
              testID="push-notifications-switch"
              accessibilityLabel="Push notifications"
              value={pushState === 'granted'}
              onValueChange={onTogglePush}
              trackColor={{ true: theme.colors.brandSecondary, false: theme.colors.borderStrong }}
              thumbColor={theme.colors.surface}
            />
          </View>
          {pushState === 'granted' && (
            <Pressable
              testID="row-push-selftest"
              style={styles.row}
              onPress={onSendTestPush}
              disabled={pushTestBusy}
            >
              <Ionicons name="paper-plane-outline" size={22} color={theme.colors.brand} />
              <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
                <Text style={styles.rowTitle}>Send test notification</Text>
                <Text style={styles.rowValue}>
                  Round-trip check via the push relay. Works only on real Android/iOS builds — not Expo Go or web.
                </Text>
              </View>
              {pushTestBusy
                ? <ActivityIndicator color={theme.colors.brand} />
                : <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceSecondary} />}
            </Pressable>
          )}
          </>
        )}

        <View style={styles.volumeCard} testID="row-tts-volume">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md }}>
            <Ionicons
              name={ttsVolume === 0 ? 'volume-mute-outline' : ttsVolume < 0.5 ? 'volume-low-outline' : 'volume-high-outline'}
              size={22}
              color={theme.colors.brand}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>Speaker volume</Text>
              <Text style={styles.rowValue}>How loud spoken answers play — {Math.round(ttsVolume * 100)}%</Text>
            </View>
          </View>
          <Slider
            testID="tts-volume-slider"
            style={{ alignSelf: 'stretch', height: 36, marginTop: theme.spacing.sm, marginHorizontal: 4 }}
            minimumValue={0}
            maximumValue={1}
            step={0.05}
            value={ttsVolume}
            onSlidingComplete={setTtsVolume}
            minimumTrackTintColor={theme.colors.brandSecondary}
            maximumTrackTintColor={theme.colors.borderStrong}
            thumbTintColor={theme.colors.brand}
          />
        </View>

        {/* ── Voice accent ────────────────────────────────────────────── */}
        <View style={styles.volumeCard} testID="row-voice-mode">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md, marginBottom: theme.spacing.md }}>
            <Ionicons name="mic-outline" size={22} color={theme.colors.brand} />
            <View style={{ flex: 1 }}>
              <Text style={styles.rowTitle}>Voice accent</Text>
              <Text style={styles.rowValue}>Choose the accent used for spoken answers</Text>
            </View>
          </View>
          {(
            [
              { key: 'cloud',         label: 'Cloud TTS',      sub: 'High quality · uses credits', icon: 'cloud-outline' },
              { key: 'device-female', label: 'Device · Female', sub: 'Device Indian voice, or female cloud voice', icon: 'woman-outline' },
              { key: 'device-male',   label: 'Device · Male',   sub: 'Device Indian voice, or male cloud voice', icon: 'man-outline'   },
            ] as { key: TtsVoiceMode; label: string; sub: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[]
          ).map(({ key, label, sub, icon }) => (
            <Pressable
              key={key}
              testID={`voice-mode-${key}`}
              style={[styles.voiceModeRow, ttsVoiceMode === key && styles.voiceModeRowActive]}
              onPress={() => setTtsVoiceMode(key)}
            >
              <Ionicons
                name={icon}
                size={18}
                color={ttsVoiceMode === key ? theme.colors.onBrandPrimary : theme.colors.brand}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.voiceModeLabel, ttsVoiceMode === key && styles.voiceModeLabelActive]}>{label}</Text>
                <Text style={[styles.voiceModeSub, ttsVoiceMode === key && styles.voiceModeSubActive]}>{sub}</Text>
              </View>
              {ttsVoiceMode === key && (
                <Ionicons name="checkmark-circle" size={18} color={theme.colors.onBrandPrimary} />
              )}
            </Pressable>
          ))}
        </View>

        <Text style={styles.section}>Today&apos;s free usage</Text>
        <View style={styles.helpCard} testID="usage-card">
          {user?.is_pro ? (
            <View style={[styles.helpRow, { borderBottomWidth: 0 }]}>
              <Text style={styles.helpLabel}>Daily questions</Text>
              <View style={[styles.helpNumBadge, { backgroundColor: theme.colors.brandTertiary }]}>
                <Text style={[styles.helpNum, { color: theme.colors.onBrandPrimary }]}>Unlimited · Pro</Text>
              </View>
            </View>
          ) : (
            <View style={[styles.helpRow, { borderBottomWidth: 0 }]}>
              <Text style={styles.helpLabel}>Questions left today (voice + text)</Text>
              <View style={styles.helpNumBadge}>
                <Text style={styles.helpNum}>
                  {user?.daily_queries_left ?? user?.daily_questions_left ?? '—'} / {user?.daily_queries_cap ?? user?.daily_questions_cap ?? 30}
                </Text>
              </View>
            </View>
          )}
        </View>

        <Text style={styles.section}>Tools</Text>

        <Pressable testID="profile-saved-answers" style={styles.row} onPress={() => router.push('/(tabs)/saved?from=settings' as any)}>
          <Ionicons name="bookmark-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1 }}><Text style={styles.rowTitle}>Saved answers</Text><Text style={styles.rowSub}>Read your bookmarked legal information</Text></View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.onSurfaceSecondary} />
        </Pressable>
        <Pressable testID="profile-complaints" style={styles.row} onPress={() => router.push('/(tabs)/complaints')}>
          <Ionicons name="document-text-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1 }}><Text style={styles.rowTitle}>Your complaints</Text><Text style={styles.rowSub}>Continue reports and view completed drafts</Text></View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.onSurfaceSecondary} />
        </Pressable>
        <Pressable testID="profile-legal-lookup" style={styles.row} onPress={() => router.push('/(tabs)/discover')}>
          <Ionicons name="search-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1 }}><Text style={styles.rowTitle}>Legal lookup</Text><Text style={styles.rowSub}>Search sections and official sources</Text></View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.onSurfaceSecondary} />
        </Pressable>
        <Pressable testID="profile-chat-history" style={styles.row} onPress={() => router.push('/(tabs)/history?from=settings' as any)}>
          <Ionicons name="time-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1 }}><Text style={styles.rowTitle}>Chat history</Text><Text style={styles.rowSub}>Revisit your conversations</Text></View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.onSurfaceSecondary} />
        </Pressable>
        <Pressable testID="open-drafts" style={styles.row} onPress={() => router.push('/drafts')}>
          <Ionicons name="document-text-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Ready notices</Text>
            <Text style={styles.rowValue}>
              Cheque bounce · deposit refund · unpaid salary
              {user?.is_pro ? ' · unlimited' : ` · ${user?.drafts_remaining ?? 1} free left`}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        <Pressable testID="open-fraud-checklist" style={styles.row} onPress={() => router.push('/fraud-checklist')}>
          <Ionicons name="shield-half-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Cyber fraud golden hour</Text>
            <Text style={styles.rowValue}>Timed checklist · call 1930 · free for everyone</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        <Text style={styles.section}>Emergency Helplines</Text>

        {/* The red SOS button lives here on the Settings tab. It opens the
            one-tap dialer sheet for every national helpline. */}
        <View style={styles.sosRow} testID="sos-row">
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle}>Emergency SOS</Text>
            <Text style={styles.rowValue}>{UI_V22_P6 ? 'Open your dialler for 112, police, women or child helpline' : 'One tap to call 112, police, women or child helpline'}</Text>
          </View>
          <SOSButton variant="floating" inline />
        </View>
        <View style={styles.helpCard}>
          <HelpRow label="Police" number="112" />
          <HelpRow label="Cyber Fraud (report fast)" number="1930" />
          <HelpRow label="Women's Helpline" number="181" />
          <HelpRow label="Legal Aid (NALSA)" number="15100" />
          <HelpRow label="Child Helpline" number="1098" />
          <HelpRow label="Human Rights Commission" number="14433" />
        </View>

        <Text style={styles.section}>Legal</Text>

        {/* Data & Privacy — DPDP compliance notice (below Account, above About) */}
        <Pressable
          testID="data-privacy-btn"
          style={styles.row}
          onPress={() => router.push('/settings/data-privacy' as any)}
        >
          <Ionicons name="shield-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Data &amp; Privacy</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        <Pressable testID="view-terms" style={styles.row} onPress={() => setShowTerms(true)}>
          <Ionicons name="document-text-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Terms & Conditions</Text>
            <Text style={styles.rowValue}>Accepted v{user?.terms_version || '1.0'}{user?.terms_accepted_at ? ' · ' + formatDateDMY(user.terms_accepted_at) : ''}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        {/* P0-Fix4: Privacy choices row */}
        <Pressable style={styles.row} onPress={() => router.push('/consent?mode=update' as any)}>
          <Ionicons name="shield-checkmark-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Privacy Choices</Text>
            <Text style={styles.rowValue}>Manage analytics & update preferences</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        {/* Phase 2: My Data portal — DPDP §17 / T&C v2.0 clause 10.3 */}
        <Pressable testID="my-data-button" style={styles.row} onPress={() => router.push('/my-data' as any)}>
          <Ionicons name="person-circle-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>My Data</Text>
            <Text style={styles.rowValue}>View, export, or delete your stored data</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        {/* Phase 2: Privacy Concern / Grievance — DPDP Ch. IV */}
        <Pressable testID="grievance-button" style={styles.row} onPress={() => router.push('/grievance' as any)}>
          <Ionicons name="flag-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Privacy Concern</Text>
            <Text style={styles.rowValue}>Raise a data access, correction, or deletion request</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        {/* Play account-deletion policy: the public deletion page (also on the web at /delete-account) */}
        <Pressable testID="deletion-page-button" style={styles.row} onPress={() => router.push('/delete-account' as any)}>
          <Ionicons name="trash-outline" size={22} color={theme.colors.brand} />
          <View style={{ flex: 1, marginLeft: theme.spacing.md }}>
            <Text style={styles.rowTitle}>Account deletion page</Text>
            <Text style={styles.rowValue}>How deletion works, or send a deletion request</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={theme.colors.onSurfaceTertiary} />
        </Pressable>

        <Text style={styles.section}>About</Text>
        <View style={styles.aboutCard}>
          <Text style={styles.aboutText}>
            {'Dhara is a free civic empowerment tool. \u201CDhara\u201D (धारा) means a section of law in Hindi — for every Indian citizen to know the exact section of the Bharatiya Nyaya Sanhita (BNS), the Constitution of India, and other laws that protects them.'}
            {'\n\n'}सत्य • अहिंसा • अधिकार{'\n\n'}
            Note: Dhara provides legal information — not legal advice. For serious matters, consult a lawyer or contact NALSA (15100) for free legal aid.
          </Text>
        </View>

        <View testID="copyright-block" style={styles.copyBlock}>
          <Text style={styles.copyLine}>© {new Date().getFullYear()} MSafe Solutions Inc.</Text>
          <Text style={styles.copySub}>Calviltech Digital Solutions Pvt Ltd · All rights reserved</Text>
        </View>

        <Pressable testID="logout-button" style={styles.logoutBtn} onPress={confirmLogout}>
          <Ionicons name="log-out-outline" size={20} color={theme.colors.error} />
          <Text style={styles.logoutText}>Sign out</Text>
        </Pressable>

        {!user?.is_guest && (
          <Pressable
            testID="logout-everywhere-button"
            style={styles.logoutBtn}
            onPress={confirmLogoutAll}
            disabled={logoutAllBusy}
            accessibilityLabel="Sign out of all devices"
          >
            {logoutAllBusy
              ? <ActivityIndicator color={theme.colors.error} size={20} />
              : <Ionicons name="phone-portrait-outline" size={20} color={theme.colors.error} />}
            <Text style={styles.logoutText}>Sign out of all devices</Text>
          </Pressable>
        )}

        <Text style={styles.section}>Danger Zone</Text>
        <Pressable testID="delete-account-button" style={styles.deleteBtn} onPress={openDeleteModal}>
          <Ionicons name="trash-outline" size={20} color={theme.colors.error} />
          <Text style={styles.logoutText}>Delete my account</Text>
        </Pressable>
        <Text style={styles.deleteHint}>
          Permanently erases your account, chat history, bookmarks and drafts. This cannot be undone.
        </Text>
      </ScrollView>

      <PickerModal
        testID="lang-modal"
        visible={showLang}
        title="Choose language"
        onClose={() => setShowLang(false)}
        items={langs.map(l => ({ id: l.code, label: `${l.native} · ${l.name}`, data: l }))}
        selectedId={language.code}
        onSelect={(item: any) => {
          setLanguage(item.data);
          setShowLang(false);
          flashLangConfirm(item.data.native);
        }}
      />

      {/* Language-change confirmation toast */}
      {langConfirm !== null && (
        <Animated.View style={[styles.langToast, { opacity: langFadeAnim }]} pointerEvents="none">
          <Ionicons name="checkmark-circle" size={16} color={theme.colors.onBrandPrimary} />
          <Text style={styles.langToastText}>Language set to {langConfirm}</Text>
        </Animated.View>
      )}

      <Modal visible={showTerms} animationType="slide" onRequestClose={() => setShowTerms(false)} testID="settings-terms-modal">
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.surface }} edges={['top', 'bottom']}>
          <View style={styles.termsHeader}>
            <Text style={styles.termsHeaderTitle}>Terms & Conditions</Text>
            <Pressable testID="close-settings-terms" onPress={() => setShowTerms(false)} hitSlop={10}>
              <Ionicons name="close" size={28} color={theme.colors.onBrandPrimary} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: theme.spacing.lg }}>
            <Text style={styles.termsBody}>{termsText}</Text>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <Modal
        visible={showDeleteModal}
        transparent
        animationType="slide"
        onRequestClose={() => { if (!deleteLoading) setShowDeleteModal(false); }}
        testID="delete-account-modal"
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => (deleteLoading ? null : setShowDeleteModal(false))}
        >
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.sheetHandle} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="warning" size={20} color={theme.colors.error} />
              <Text style={[styles.sheetTitle, { color: theme.colors.error, marginBottom: 0 }]}>Delete account</Text>
            </View>
            <Text style={styles.deleteModalBody}>
              This permanently deletes your account, chat history, bookmarks, drafts and usage
              data. This cannot be undone. Enter your password to confirm.
            </Text>
            <TextInput
              testID="delete-password-input"
              style={styles.deletePasswordInput}
              value={deletePassword}
              onChangeText={setDeletePassword}
              placeholder="Your password"
              placeholderTextColor={theme.colors.onSurfaceTertiary}
              secureTextEntry
              editable={!deleteLoading}
            />
            {!!deleteError && (
              <Text style={styles.error} testID="delete-account-error">{deleteError}</Text>
            )}
            <Pressable
              testID="confirm-delete-account-button"
              style={[styles.dangerConfirmBtn, deleteLoading && { opacity: 0.6 }]}
              disabled={deleteLoading}
              onPress={submitDeleteAccount}
            >
              {deleteLoading ? (
                <ActivityIndicator color={theme.colors.onBrandPrimary} />
              ) : (
                <Text style={styles.btnText}>Permanently delete my account</Text>
              )}
            </Pressable>
            <Pressable
              testID="cancel-delete-account-button"
              style={styles.cancelDeleteBtn}
              disabled={deleteLoading}
              onPress={() => setShowDeleteModal(false)}
            >
              <Text style={styles.link}>Cancel</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

function HelpRow({ label, number }: { label: string; number: string }) {
  return (
    <View style={styles.helpRow} testID={`help-${number}`}>
      <Text style={styles.helpLabel}>{label}</Text>
      <View style={styles.helpNumBadge}><Text style={styles.helpNum}>{number}</Text></View>
    </View>
  );
}

function PickerModal({ visible, title, onClose, items, selectedId, onSelect, testID }: any) {
  const [query, setQuery] = React.useState('');
  const normalise = (s: string) => s.toLowerCase().normalize('NFC');
  const q = normalise(query.trim());
  const filtered = q.length === 0
    ? items
    : items.filter((it: any) => normalise(it.label).includes(q));

  // Reset search when modal opens/closes
  React.useEffect(() => {
    if (!visible) setQuery('');
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} testID={testID}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.sheetHandle} />
          <Text style={styles.sheetTitle}>{title}</Text>

          {/* ── Search field ── */}
          <View style={styles.pickerSearch}>
            <Ionicons name="search-outline" size={16} color={theme.colors.muted} />
            <TextInput
              testID="lang-modal-search"
              style={styles.pickerSearchInput}
              placeholder="Search…"
              placeholderTextColor={theme.colors.muted}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              accessibilityLabel="Search languages"
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear">
                <Ionicons name="close-circle" size={16} color={theme.colors.muted} />
              </Pressable>
            )}
          </View>

          <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
            {filtered.length === 0 ? (
              <View style={styles.pickerEmpty} testID="lang-modal-no-results">
                <Text style={styles.pickerEmptyText}>{`No results for "${query}"`}</Text>
              </View>
            ) : (
              filtered.map((it: any) => (
                <Pressable
                  key={it.id}
                  testID={`opt-${it.id}`}
                  style={[styles.opt, selectedId === it.id && styles.optSel]}
                  onPress={() => onSelect(it)}
                >
                  <Text style={[styles.optText, selectedId === it.id && styles.optTextSel]}>{it.label}</Text>
                  {selectedId === it.id && <Ionicons name="checkmark-circle" size={22} color={theme.colors.brand} />}
                </Pressable>
              ))
            )}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.background },
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  h1: { fontFamily: theme.fonts.display, fontSize: 24, color: theme.colors.brand, fontWeight: '700' },
  h2: { color: theme.colors.onSurfaceSecondary, marginTop: 4 },
  scroll: { padding: theme.spacing.lg, paddingBottom: theme.spacing.xxxl },
  profile: { flexDirection: 'row', alignItems: 'center', padding: theme.spacing.lg, backgroundColor: theme.colors.brand, borderRadius: theme.radius.lg },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: theme.colors.brandSecondary, alignItems: 'center', justifyContent: 'center' },
  avatarTxt: { color: theme.colors.onBrandSecondary, fontFamily: 'InterBold', fontSize: 19 },
  name: { color: theme.colors.onBrandPrimary, fontSize: 15, fontFamily: 'InterBold'},
  email: { color: '#E6DFD1', marginTop: 2, fontFamily: 'Inter', fontSize: 12 },
  section: { fontFamily: theme.fonts.display, fontSize: 14, color: theme.colors.brand, marginTop: theme.spacing.xl, marginBottom: theme.spacing.sm, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', padding: theme.spacing.lg, backgroundColor: theme.colors.paper, borderRadius: theme.radius.md, marginBottom: theme.spacing.sm, borderWidth: 1, borderColor: theme.colors.border },
  volumeCard: { overflow: 'hidden', padding: theme.spacing.lg, backgroundColor: theme.colors.paper, borderRadius: theme.radius.md, marginBottom: theme.spacing.sm, borderWidth: 1, borderColor: theme.colors.border },
  voiceModeRow: {
    flexDirection: 'row', alignItems: 'center', gap: theme.spacing.md,
    paddingVertical: theme.spacing.sm, paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface, marginBottom: 6,
  },
  voiceModeRowActive: {
    backgroundColor: theme.colors.brand, borderColor: theme.colors.brand,
  },
  voiceModeLabel: { fontSize: 13, fontFamily: 'InterSemiBold', color: theme.colors.onSurface },
  voiceModeLabelActive: { color: theme.colors.onBrandPrimary },
  voiceModeSub: { fontFamily: 'Inter', fontSize: 12, color: theme.colors.onSurfaceSecondary, marginTop: 2 },
  voiceModeSubActive: { color: 'rgba(255,255,255,0.75)' },
  rowTitle: { color: theme.colors.onSurface, fontFamily: 'InterSemiBold'},
  rowSub: { color: theme.colors.onSurfaceSecondary, fontFamily: 'Inter', fontSize: 12, lineHeight: 17, marginTop: 2 },
  rowValue: { color: theme.colors.onSurfaceSecondary, fontFamily: 'Inter', fontSize: 12, marginTop: 2 },
  sosRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: theme.colors.paper,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.md,
    minHeight: 54,
  },
  helpCard: { backgroundColor: theme.colors.paper, borderRadius: theme.radius.md, padding: theme.spacing.md, borderWidth: 1, borderColor: theme.colors.border },
  helpRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: theme.spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider },
  helpLabel: { color: theme.colors.onSurface, fontFamily: 'Inter', fontSize: 13 },
  helpNumBadge: { backgroundColor: theme.colors.brandSecondary, paddingHorizontal: theme.spacing.md, paddingVertical: theme.spacing.xs, borderRadius: theme.radius.pill },
  helpNum: { color: theme.colors.onBrandSecondary, fontFamily: 'InterBold'},
  aboutCard: { backgroundColor: theme.colors.paper, borderRadius: theme.radius.md, padding: theme.spacing.lg, borderWidth: 1, borderColor: theme.colors.border },
  aboutText: { color: theme.colors.onSurfaceSecondary, lineHeight: 19, fontFamily: 'Inter', fontSize: 12 },
  logoutBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: theme.spacing.lg, marginTop: theme.spacing.xl, borderWidth: 1, borderColor: theme.colors.error, borderRadius: theme.radius.md },
  logoutText: { color: theme.colors.error, fontFamily: 'InterBold'},
  deleteBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: theme.spacing.lg, marginTop: theme.spacing.sm, borderRadius: theme.radius.md, backgroundColor: theme.colors.paper, borderWidth: 1, borderColor: theme.colors.border },
  deleteHint: { color: theme.colors.onSurfaceTertiary, fontFamily: 'Inter', fontSize: 12, marginTop: theme.spacing.sm, textAlign: 'center', paddingHorizontal: theme.spacing.md },
  deleteModalBody: { color: theme.colors.onSurfaceSecondary, fontFamily: 'Inter', fontSize: 12, lineHeight: 17, marginTop: theme.spacing.md, marginBottom: theme.spacing.lg },
  deletePasswordInput: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    fontFamily: 'Inter', fontSize: 14,
    color: theme.colors.onSurface,
    backgroundColor: theme.colors.paper,
  },
  dangerConfirmBtn: {
    backgroundColor: theme.colors.error,
    padding: theme.spacing.lg,
    borderRadius: theme.radius.md,
    alignItems: 'center',
    marginTop: theme.spacing.lg,
    minHeight: 52,
  },
  cancelDeleteBtn: { alignItems: 'center', paddingVertical: theme.spacing.md, minHeight: 44 },
  link: { color: theme.colors.onSurfaceSecondary, fontSize: 13, fontFamily: 'InterSemiBold'},
  copyBlock: { alignItems: 'center', marginTop: theme.spacing.xl, paddingVertical: theme.spacing.lg },
  copyLine: { color: theme.colors.onSurfaceSecondary, fontSize: 12, fontFamily: 'InterBold'},
  copySub: { color: theme.colors.onSurfaceTertiary, fontFamily: 'Inter', fontSize: 12, marginTop: 2, letterSpacing: 0.5 },
  proBadge: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: theme.colors.brandSecondary, paddingHorizontal: 6, paddingVertical: 2, borderRadius: theme.radius.pill },
  proBadgeText: { color: theme.colors.onBrandSecondary, fontSize: 9, fontFamily: 'InterExtraBold'},
  upsell: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.brandSecondary, borderRadius: theme.radius.lg, padding: theme.spacing.lg, marginTop: theme.spacing.md },
  upsellTitle: { color: theme.colors.onBrandPrimary, fontFamily: 'InterExtraBold', fontSize: 13 },
  upsellSub: { color: '#FDE8DA', fontFamily: 'Inter', fontSize: 12, marginTop: 2 },
  termsHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: theme.spacing.lg, backgroundColor: theme.colors.brand },
  termsHeaderTitle: { color: theme.colors.onBrandPrimary, fontFamily: theme.fonts.display, fontSize: 17, fontWeight: '700' },
  termsBody: { color: theme.colors.onSurface, fontFamily: 'Inter', fontSize: 12, lineHeight: 18 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: theme.colors.surface, borderTopLeftRadius: theme.radius.lg, borderTopRightRadius: theme.radius.lg, padding: theme.spacing.lg, paddingBottom: theme.spacing.xxl },
  sheetHandle: { width: 40, height: 4, borderRadius: 2, backgroundColor: theme.colors.border, alignSelf: 'center', marginBottom: theme.spacing.md },
  sheetTitle: { fontFamily: theme.fonts.display, fontSize: 17, color: theme.colors.brand, marginBottom: theme.spacing.md, fontWeight: '700' },
  opt: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: theme.spacing.md, paddingHorizontal: theme.spacing.md, borderRadius: theme.radius.md, marginBottom: 4 },
  optSel: { backgroundColor: theme.colors.paper },
  optText: { color: theme.colors.onSurface, fontFamily: 'Inter', fontSize: 13 },
  optTextSel: { color: theme.colors.brand, fontFamily: 'InterBold'},
  pickerSearch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: theme.colors.paper,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing.md,
    minHeight: 44,
    marginBottom: theme.spacing.md,
  },
  pickerSearchInput: {
    flex: 1,
    fontFamily: 'Inter', fontSize: 13,
    color: theme.colors.onSurface,
    paddingVertical: theme.spacing.sm,
  },
  pickerEmpty: {
    paddingVertical: theme.spacing.xxl,
    alignItems: 'center',
  },
  pickerEmptyText: {
    fontFamily: 'Inter', fontSize: 13,
    color: theme.colors.onSurfaceSecondary,
    textAlign: 'center',
  },
  langToast: {
    position: 'absolute',
    bottom: 40,
    left: 24,
    right: 24,
    backgroundColor: theme.colors.brand,
    borderRadius: theme.radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 18,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    elevation: 6,
  },
  langToastText: { color: theme.colors.onBrandPrimary, fontSize: 12, fontFamily: 'InterSemiBold'},
  error: { color: theme.colors.error, marginTop: theme.spacing.md, fontSize: 12, fontFamily: 'InterSemiBold'},
  btnText: { color: theme.colors.onBrandPrimary, fontFamily: 'InterBold', fontSize: 13 },
});
