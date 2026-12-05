import { Stack, useRouter, useSegments, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import React, { Component, ErrorInfo, ReactNode, useCallback, useEffect, useRef } from "react";
import { LogBox, Pressable, Text, View, useWindowDimensions, Platform, Modal, AppState } from "react-native";
import { activateCover, isCoverActive, subscribeCover, syncCoverFromStorage, deactivateCover, setGuestSessionId } from "@/src/women/coverState";
import { PrivacyCover } from "@/src/women/PrivacyCover";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { StatusBar } from "expo-status-bar";
import { KeyboardProvider } from "react-native-keyboard-controller";
import AsyncStorage from "@react-native-async-storage/async-storage";


import { useIconFonts } from "@/src/hooks/use-icon-fonts";
import { useAppFonts } from "@/src/hooks/use-app-fonts";
import { DesktopFrame } from "@/src/components/dhara/DesktopFrame";
import { GlobalHelpButton } from "@/src/components/dhara/GlobalHelpButton";
import { QaModeBanner } from "@/src/components/dhara/QaModeBanner";
import { QaInsetFrame } from "@/src/components/dhara/QaModeBanner";
import { AutoHeaderFrame } from "@/src/ui/AutoHeader";
import { IssueReporterButton } from "@/src/components/IssueReporterButton";
import { DockedStack } from "@/src/components/dhara/FloatingDock";
import { UI_V22_DOCK } from "@/src/uiV22Flags";
import { LanguageOnboardModal } from "@/src/components/LanguageOnboardModal";
import { AuthProvider, useAuth } from "@/src/auth";
import { consentVersionKey, isCurrentConsent } from "@/src/consentStorage";
// GC DISABLED (user instruction, Jun 2026): import removed — runDeferredGuestGC
// must NOT be called automatically. Guest evidence persists until an explicit
// user-initiated deletion action is implemented and reviewed.
// import { runDeferredGuestGC } from "@/src/women/evidenceGC";
import { GuestRecoveryModal } from "@/src/women/GuestRecoveryModal";
import { theme } from "@/src/theme";
import { EvidenceRecorderProvider } from "@/src/women/EvidenceRecorderProvider";
import { initSpeechGate, enterWomensShield, leaveWomensShield, isWomensShieldRoute } from "@/src/voice/speechGate";
// D-42: registers the Head Out background-location task at app start, so
// fixes delivered to a cold, headless process still reach the handler.
// A no-op while EXPO_PUBLIC_HEADOUT_BG_TRACKING is off.
import "@/src/women/headOutBgTracking";
import { usePreventScreenCapture } from "expo-screen-capture";
import { useShakeDetector } from "@/src/women/shakeActivation";
import {

  identifyUser,
  resetAnalyticsIdentity,
  trackEvent,
  loadAnalyticsConsent,
} from "@/src/analytics";

LogBox.ignoreAllLogs(true);
SplashScreen.preventAutoHideAsync();

type BoundaryProps = { children: ReactNode };
type BoundaryState = { hasError: boolean };

/**
 * Keeps a recoverable JavaScript rendering error from terminating the app.
 * Native build configuration errors still require a rebuilt APK, but ordinary
 * provider or screen failures now present a safe recovery action instead of a
 * blank startup screen.
 */
class RootErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  private previousHandler?: (error: Error, isFatal?: boolean) => void;

  componentDidMount(): void {
    // Errors thrown outside rendering (timers, promises, event handlers) would
    // otherwise close the app in a release build. Fatal ones show this screen.
    const utils = (globalThis as any).ErrorUtils;
    if (!utils?.setGlobalHandler) return;
    this.previousHandler = utils.getGlobalHandler?.();
    utils.setGlobalHandler((error: Error, isFatal?: boolean) => {
      console.warn("Uncaught error", error?.name, error?.message);
      if (isFatal) this.setState({ hasError: true });
      else this.previousHandler?.(error, isFatal);
    });
  }

  componentWillUnmount(): void {
    if (this.previousHandler) (globalThis as any).ErrorUtils?.setGlobalHandler(this.previousHandler);
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn("Root render error", error.name, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <View testID="root-error-boundary" style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 28, backgroundColor: theme.colors.surface }}>
          <Text testID="root-error-title" style={{ color: theme.colors.primary, fontSize: 21, fontWeight: "700", textAlign: "center" }}>Something went wrong</Text>
          <Text testID="root-error-message" style={{ color: theme.colors.onSurfaceSecondary, fontFamily: 'Inter', fontSize: 14, lineHeight: 21, marginTop: 12, textAlign: "center" }}>Please try again. Your saved information is safe. In an emergency, call 112.</Text>
          <Pressable testID="root-error-retry" accessibilityRole="button" onPress={() => this.setState({ hasError: false })} style={{ backgroundColor: theme.colors.primary, borderRadius: 12, marginTop: 18, minHeight: 48, justifyContent: "center", paddingHorizontal: 18 }}>
            <Text style={{ color: theme.colors.onBrandPrimary, fontSize: 14, fontWeight: "700" }}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

/** Redirects to /consent if the user hasn't accepted the current notice version. */
function ConsentGuard() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const segments = useSegments();

  useEffect(() => {
    // 'guardian' handles its own auth state (shows sign-in prompt if unauthenticated)
    // so it must not be redirected to /consent, especially for deep-linked recipients.
    // 'pay-upi' and 'admin-upi-review' are standalone pages reached only by a
    // direct link shared outside the app (Batch: DHARA Pro UPI payment page) —
    // they must open immediately for any visitor, with or without an account.
    // 'how-it-helps' added v2.2.1 Stage 4 Group D: new pre-login onboarding
    // screen shown right after /language, same exemption reason as 'language'.
    if (loading || !segments.length || segments[0] === 'language' || segments[0] === 'how-it-helps' || segments[0] === 'consent' || segments[0] === 'ui-kit' /* redesign v3 parts gallery: static, test builds only */ || segments[0] === 'emergency' || segments[0] === 'guardian' || segments[0] === 'pay-upi' || segments[0] === 'admin-upi-review' || segments[0] === 'admin-issues' || segments[0] === 'delete-account' /* Play: public deletion page, no sign-in or consent */) return;
    // 22 Nov (Vivek): signing in to an existing account, or resetting its
    // password, needs no new notice. Whoever creates something new on this
    // device is asked: "Create an account" lands on /signup (redirected below
    // with next=signup), "Continue as guest" asks in login.tsx, and a signed-in
    // account that has never consented (e.g. a new Google account) is asked
    // right after sign-in. First install reaches /consent from How it helps.
    if (!user && (segments[0] === 'login' || segments[0] === 'forgot-password')) return;
    let active = true;
    void (async () => {
      const stored = await AsyncStorage.getItem(consentVersionKey(user?.id)).catch(() => null);
      if (active && !isCurrentConsent(stored, user?.terms_version)) {
        // The full notice, never mode=update: update mode (B-81) only shows the
        // two optional switches and does not record consent, so an account that
        // never consented went round in circles without seeing the notice.
        router.replace(!user?.id && segments[0] === 'signup'
          ? { pathname: '/consent', params: { next: 'signup' } }
          : '/consent');
      }
    })();
    return () => { active = false; };
  }, [loading, user?.id, user?.terms_version, segments, router]);

  return null;
}



/**
 * Fires screen_view to PostHog + GA4 whenever the active route changes.
 * Language code is attached as a property for regional engagement reporting.
 * DPDP: no path parameters that could contain PII are forwarded — only the
 * static route template (e.g. "/(tabs)/home", "/fir-draft") is sent.
 */
function AnalyticsScreenTracker() {
  const pathname = usePathname();
  const { language } = useAuth();
  const prevRef = useRef<string>('');

  useEffect(() => {
    // Strip dynamic segments that might carry IDs (e.g. /session/abc123 → /session)
    const screen = pathname.replace(/\/[0-9a-f-]{8,}$/i, '').replace(/\/[0-9]+$/i, '') || '/';
    if (screen === prevRef.current) return;
    prevRef.current = screen;
    trackEvent('screen_view', { screen_name: screen, language: language.code });
  }, [pathname, language.code]);

  return null;
}

/**
 * Identifies the signed-in user in PostHog and GA4 using a SHA-256 hashed
 * user ID (DPDP Act 2023 compliance — no raw PII leaves the device).
 * Calls reset() when the user signs out so subsequent events are anonymous.
 */
function AnalyticsIdentitySync() {
  const { user } = useAuth();
  const prevIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (user?.id && user.id !== prevIdRef.current) {
      prevIdRef.current = user.id;
      // P0 containment (T08): resolve consent FIRST. identifyUser() itself
      // checks consent before transmitting, but loading it first (instead
      // of firing both in parallel) avoids a same-tick race where a
      // returning user's already-true consent hasn't been read from
      // storage yet when identify() runs.
      loadAnalyticsConsent(user.id)
        .catch(() => {})
        .then(() => identifyUser(user.id, { is_pro: user.is_pro ?? false }).catch(() => {}));
    } else if (!user && prevIdRef.current) {
      prevIdRef.current = null;
      resetAnalyticsIdentity();
    }
  }, [user?.id, user?.is_pro]);

  return null;
}

const TRUSTED_CIRCLE_RECIPIENT = process.env.EXPO_PUBLIC_TRUSTED_CIRCLE_RECIPIENT === 'true';

/** Prevents the OS from capturing a screenshot or showing DHARA content as a
 *  thumbnail in the app-switcher.  Uses FLAG_SECURE on Android and the iOS
 *  secure-display equivalent.  Has no visible effect in Expo Go — requires a
 *  native build to validate.  Safe to call unconditionally on web (no-op). */
function ScreenCaptureLock() {
  // expo-screen-capture throws UnavailabilityError on web — only render the
  // native lock on a native platform.
  if (Platform.OS === 'web') return null;
  return <NativeCaptureLock />;
}
/** Inner component so the hook runs only when rendered (i.e. on native). */
function NativeCaptureLock() {
  // usePreventScreenCapture(); // disabled — screenshots allowed
  // TODO: re-enable + add expo-screen-capture plugin before public Play release
  return null;
}

const PRIVACY_COVER_ENABLED = process.env.EXPO_PUBLIC_PRIVACY_COVER_V1 === 'true';

/** Detects a physical shake gesture and activates the privacy cover.
 *  Shake is opt-in: enabled via Safety phrases screen (ws_shake_opt_in_<uid>).
 *  Only active when EXPO_PUBLIC_PRIVACY_COVER_V1 === 'true'.
 *  NOTE: shake behaviour is UNVERIFIED — not tested on a real Android device. */
function ShakeGuard() {
  const { user } = useAuth();
  const [shakeOptIn, setShakeOptIn] = React.useState(false);

  React.useEffect(() => {
    if (!PRIVACY_COVER_ENABLED) return;
    const key = `ws_shake_opt_in_${user?.id ?? 'device'}`;
    AsyncStorage.getItem(key).then(v => setShakeOptIn(v === 'true')).catch(() => {});
  }, [user?.id]);

  const onShake = useCallback(async () => {
    if (!PRIVACY_COVER_ENABLED) return;
    const scope = user?.id || 'device';
    if (user?.id) {
      try { await AsyncStorage.setItem(`ws_discreet_${user.id}`, '1'); } catch {}
    }
    await activateCover(scope);
    // router.push removed — PrivacyCoverGate handles the visual overlay.
  }, [user?.id]);

  useShakeDetector({
    onShake,
    enabled: PRIVACY_COVER_ENABLED && shakeOptIn && Platform.OS !== 'web',
  });
  return null;
}

/** Part P4 — routes a tapped push notification's `action_url`
 * (e.g. /alerts/{id} or /invite/{id}) into the app. Inert while the
 * Trusted Circle Recipient flag is off — no behavior change otherwise. */
function NotificationTapBridge() {
  const router = useRouter();
  useEffect(() => {
    if (!TRUSTED_CIRCLE_RECIPIENT) return;
    let sub: { remove: () => void } | undefined;
    import("@/src/push").then(({ addNotificationTapListener }) => {
      sub = addNotificationTapListener((actionUrl) => {
        if (actionUrl) router.push(actionUrl as any);
      });
    }).catch(() => {});
    return () => sub?.remove();
  }, [router]);
  return null;
}

/**
 * PrivacyCoverGate — full-screen opaque Modal overlay managed inside AuthProvider
 * so useAuth() is available for the account-scoped AsyncStorage key.
 * Stacks above all other Modals (last-visible-on-top order in React Native).
 * Amendment 2: Modal starts visible (cold-start-pending) so no app content is
 * briefly exposed during the async AsyncStorage read.
 * NOTE: app-switcher background→foreground behaviour is UNVERIFIED on real device.
 */
function PrivacyCoverGate() {
  if (!PRIVACY_COVER_ENABLED) return null;
  return <PrivacyCoverGateInner />;
}

function PrivacyCoverGateInner() {
  const { user } = useAuth();
  const scope = user?.id || 'device';

  const [coldPending, setColdPending] = React.useState(true);
  const [showCover,   setShowCover]   = React.useState(isCoverActive());

  React.useEffect(() => {
    let alive = true;
    syncCoverFromStorage(scope)
      .then(active => { if (alive) setShowCover(active); })
      .catch(() => { /* keep cover on read failure (privacy-first) */ })
      .finally(() => { if (alive) setColdPending(false); });
    return () => { alive = false; };
  }, [scope]);

  React.useEffect(() => subscribeCover(active => setShowCover(active)), []);

  React.useEffect(() => {
    const sub = AppState.addEventListener('change', async appState => {
      if (appState === 'background' || appState === 'inactive') {
        if (isCoverActive()) setShowCover(true);
      } else if (appState === 'active' && !coldPending) {
        const active = await syncCoverFromStorage(scope);
        setShowCover(active);
      }
    });
    return () => sub.remove();
  }, [scope, coldPending]);

  const handleReveal = useCallback(async () => {
    await deactivateCover(scope);
    setShowCover(false);
  }, [scope]);

  return (
    <Modal
      visible={coldPending || showCover}
      animationType="none"
      statusBarTranslucent
      hardwareAccelerated
      onRequestClose={() => { /* back button must not dismiss */ }}
      transparent={false}
    >
      {coldPending
        ? <View style={{ flex: 1, backgroundColor: '#F8F7F4' }} />
        : <PrivacyCover onReveal={handleReveal} />
      }
    </Modal>
  );
}

/**
 * GuestRecoveryGate — shows the Guest Recovery Modal once per new guest
 * session if the device holds encrypted recordings from prior guest sessions.
 *
 * Trigger: runs whenever user.id changes AND user.is_guest is true.
 * Shows at most once per mount of this component (tracked via checkedScopeRef).
 * The modal auto-closes when all prior sessions have been handled.
 *
 * NOT triggered by: session expiry, logout, app restart, registered users.
 */
function GuestRecoveryGate() {
  const { user } = useAuth();
  const [showRecovery, setShowRecovery] = React.useState(false);
  const checkedScopeRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!user?.is_guest || !user?.id) return;
    if (checkedScopeRef.current === user.id) return; // already checked for this session
    checkedScopeRef.current = user.id;

    // Small delay so the main app screen is visible before the modal appears.
    const t = setTimeout(async () => {
      try {
        const { listAllGuestScopes } = await import('@/src/women/guestScopeRegistry');
        const { loadVisibleRecordings } = await import('@/src/women/evidenceStore');
        const all    = await listAllGuestScopes();
        const prior  = all.filter(e => e.scope !== user.id);
        for (const e of prior) {
          try {
            const recs = await loadVisibleRecordings(e.scope);
            if (recs.length > 0) {
              setShowRecovery(true);
              return; // show modal — it will load full details itself
            }
          } catch { /* skip unreadable scope */ }
        }
      } catch { /* registry unreadable — skip silently */ }
    }, 1500);

    return () => clearTimeout(t);
  }, [user?.id, user?.is_guest]);

  if (!user?.is_guest || !user?.id || !showRecovery) return null;

  return (
    <GuestRecoveryModal
      visible={showRecovery}
      currentScope={user.id}
      onClose={() => setShowRecovery(false)}
    />
  );
}

export default function RootLayout() {
  const [iconsLoaded, iconError] = useIconFonts();
  const [brandLoaded, brandError] = useAppFonts();
  const loaded = iconsLoaded && brandLoaded;
  const error = iconError || brandError;
  const { width } = useWindowDimensions();
  const pathname = usePathname();
  // C9 adaptive web: on a wide browser, center the app in a phone-width column
  // instead of stretching the mobile layout edge-to-edge (which looked broken).
  // 1200px threshold ensures tablets and phones (even in landscape or desktop
  // mode) always get the single-column mobile layout. The 3-column desktop
  // shell only appears on actual laptop/desktop screens.
  // B-65: the desktop shell's sidebar links straight into the full app
  // (Women's Shield, FIR draft, Dhara Engine, …), which has no business
  // showing next to a standalone, pre-app screen -- most importantly the
  // required consent screen, where a sidebar invited the user to navigate
  // away before finishing a compliance step, but the same is true of
  // sign-in/sign-up and the account-deletion flows. These screens get the
  // plain, full-bleed layout even on a wide browser.
  const STANDALONE_ROUTES = ['/consent', '/permissions-setup', '/login', '/signup', '/forgot-password', '/delete-account'];
  const isStandaloneScreen = STANDALONE_ROUTES.some(
    (r) => pathname === r || pathname?.startsWith(`${r}/`),
  );
  const isWideWeb = Platform.OS === 'web' && width >= 1200 && !isStandaloneScreen;
  // Safety net: never block app boot forever on a font fetch. If icons
  // haven't resolved within 4s (e.g. a stalled network request), render the
  // app anyway — icons repaint themselves the instant the font does arrive,
  // which is a far better failure mode than an indefinite blank splash.
  const [timedOut, setTimedOut] = React.useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTimedOut(true), 4000);
    return () => clearTimeout(t);
  }, []);

  // Talk to DHARA — load persisted Quiet + attach lifecycle listeners. Inert
  // (canSpeakNow() returns true) while the voice-companion flag is OFF.
  useEffect(() => { void initSpeechGate(); }, []);

  // Voice (22 Nov, owner GO): no DHARA speech WHILE the user is on a Women's
  // Shield screen — the hub and every /women/* screen. Driven by the route
  // because /women/* has no shared layout. In memory only: leaving restores
  // the previous voice state; nothing is saved.
  const inWomensShieldRoute = isWomensShieldRoute(pathname);
  useEffect(() => {
    if (!inWomensShieldRoute) return;
    void enterWomensShield();
    return () => leaveWomensShield();
  }, [inWomensShieldRoute]);

  // GC DISABLED (user instruction, Jun 2026):
  // The automatic 30-day guest evidence cleanup has been permanently disabled.
  // Guest recordings (.enc files) and their AES-256 keys persist on-device
  // until the user explicitly chooses to delete them through a future
  // user-initiated deletion flow (design pending review).
  //
  // Original code (DO NOT re-enable without explicit user approval):
  //   useEffect(() => {
  //     const t = setTimeout(() => { runDeferredGuestGC().catch(() => {}); }, 5000);
  //     return () => clearTimeout(t);
  //   }, []);

  // B002-C Option 3: generate an ephemeral session ID on this cold start.
  // Scopes the guest privacy-cover flag to this specific app launch so that
  // a force-close and restart begins without inheriting the previous session's
  // cover.  Authenticated users use scope=user.id in all coverState calls, so
  // this has zero effect on their settings.
  // EXPO_PUBLIC_PRIVACY_COVER_V1 is currently OFF; safe to call unconditionally.
  useEffect(() => {
    const guestSid = Math.random().toString(36).slice(2) + Date.now().toString(36);
    setGuestSessionId(guestSid);
  }, []);

  useEffect(() => {
    if (loaded || error || timedOut) SplashScreen.hideAsync();
  }, [loaded, error, timedOut]);

  if (!loaded && !error && !timedOut) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <RootErrorBoundary>
        <SafeAreaProvider>
        <KeyboardProvider preserveEdgeToEdge>
          {/* W1-J01 / B-61 (12 Nov 2026): no PostHogProvider here. Creating the
              PostHog client contacts PostHog (remote config + flags) even when
              opted out, so src/analytics creates it only after analytics consent. */}
          <View style={{ flex: 1 }}>
            <AuthProvider>
              <EvidenceRecorderProvider>

              <AnalyticsIdentitySync />
              <AnalyticsScreenTracker />
              <ConsentGuard />
              <ShakeGuard />
              <PrivacyCoverGate />
              <ScreenCaptureLock />
              <NotificationTapBridge />
              <LanguageOnboardModal />
              <QaModeBanner />
              <GuestRecoveryGate />
              <StatusBar style="dark" />
              {isWideWeb ? (
                <DesktopFrame>
                  <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.surface } }} />
                </DesktopFrame>
              ) : (
                UI_V22_DOCK ? (
                  // UI_V22_DOCK: Help + bug-report live in a bottom dock that
                  // takes real space, so they can never cover a screen's content.
                  <DockedStack>
                    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.surface } }} />
                  </DockedStack>
                ) : (
                <View style={{ flex: 1 }}>
                  <QaInsetFrame>
                    <AutoHeaderFrame>
                    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.surface } }} />
                    </AutoHeaderFrame>
                  </QaInsetFrame>
                  <GlobalHelpButton />
                  <IssueReporterButton />
                </View>
                )
              )}
              {/* UI_V22_DOCK on desktop: no floating Help pill — the sidebar
                  "SOS · Emergency" is the one emergency entry. The bug button
                  stays (test builds only). */}
              {isWideWeb && !UI_V22_DOCK && <GlobalHelpButton />}
              {isWideWeb && <IssueReporterButton />}
              </EvidenceRecorderProvider>
            </AuthProvider>
          </View>
        </KeyboardProvider>
      </SafeAreaProvider>
    </RootErrorBoundary>
    </GestureHandlerRootView>
  );
}
