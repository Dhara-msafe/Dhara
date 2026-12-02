/**
 * "Coming soon" — features testers can see but not use yet.
 *
 * With EXPO_PUBLIC_COMING_SOON_V1 on, Home shows a "Coming soon" section
 * listing every feature below whose own switch is still off. Tapping one
 * opens app/coming-soon.tsx (a friendly "We're building this" screen)
 * instead of a half-finished or empty screen.
 *
 * A feature leaves this list by itself the moment its own switch is turned
 * on, so nobody has to remember to edit Home when something ships.
 *
 * Pure module (no React Native imports) so it can be unit-tested with
 * node --test.
 */

export type ComingSoonKey =
  | 'consumer' | 'family' | 'voice' | 'lawyer' | 'pro'
  | 'campus' | 'land' | 'rti' | 'savefiles' | 'livemap';

export type ComingSoonFeature = {
  key: ComingSoonKey;
  /** Name shown on the tile and the building screen. */
  name: string;
  /** Hindi sub-label, matching the Help journeys tiles. */
  hi: string;
  /** One plain sentence on what the feature will do. */
  what: string;
  /** Ionicons name. */
  icon: string;
};

export const COMING_SOON_FEATURES: readonly ComingSoonFeature[] = [
  { key: 'consumer',  name: 'Consumer help',       hi: 'उपभोक्ता',          icon: 'cart-outline',          what: 'Step-by-step help for faulty products, refunds and complaints to the consumer commission.' },
  { key: 'family',    name: 'Family Journey',      hi: 'परिवार',            icon: 'people-circle-outline', what: 'Plan a trip for someone you care for and send them updates as they travel.' },
  { key: 'voice',     name: 'Talk to DHARA',       hi: 'बात करें',           icon: 'mic-circle-outline',    what: 'Have a spoken conversation with DHARA, hands-free, in your own language.' },
  { key: 'lawyer',    name: 'Lawyer mode',         hi: 'वकील मोड',          icon: 'briefcase-outline',     what: 'Tools for advocates: clients, consultation notes and secure client forms.' },
  { key: 'pro',       name: 'DHARA Pro',           hi: 'प्रो',               icon: 'diamond-outline',       what: 'More drafts, priority help and extra features for people who need more.' },
  { key: 'campus',    name: 'Campus safety',       hi: 'कैंपस सुरक्षा',      icon: 'school-outline',        what: 'Anti-ragging help, campus contacts and safe ways to report on campus.' },
  { key: 'land',      name: 'Land records',        hi: 'भूमि रिकॉर्ड',        icon: 'map-outline',           what: 'Look up land records and understand what they mean for you.' },
  { key: 'rti',       name: 'RTI request',         hi: 'सूचना का अधिकार',    icon: 'document-text-outline', what: 'Write a Right to Information request to any government office.' },
  { key: 'savefiles', name: 'Save files to phone', hi: 'फ़ाइलें सहेजें',       icon: 'download-outline',      what: 'Download your drafts and documents to keep or share.' },
  { key: 'livemap',   name: 'Live trip map',       hi: 'लाइव मैप',           icon: 'navigate-circle-outline', what: 'Watch your route and arrival time on a live map while you travel.' },
];

/** Which features are live. A feature with no switch yet is never live. */
export type LiveSwitches = {
  familySend: boolean;   // EXPO_PUBLIC_FAMILY_JOURNEY_SEND_V1
  voice: boolean;        // EXPO_PUBLIC_VOICE_COMPANION_ENABLED
  lawyer: boolean;       // EXPO_PUBLIC_ADVOCATE_MODE_V2
  pro: boolean;          // EXPO_PUBLIC_PRO_UPGRADE_ENABLED
  campus: boolean;       // EXPO_PUBLIC_CAMPUS_LAYER
  liveMap: boolean;      // EXPO_PUBLIC_UI_V22_JOURNEY
};

const LIVE: Record<ComingSoonKey, (s: LiveSwitches) => boolean> = {
  consumer:  () => false,          // no consumer screen exists yet
  family:    (s) => s.familySend,
  voice:     (s) => s.voice,
  lawyer:    (s) => s.lawyer,
  pro:       (s) => s.pro,
  campus:    (s) => s.campus,
  land:      () => false,          // "Coming soon" in All help
  rti:       () => false,          // "Coming soon" in All help
  savefiles: () => false,          // My files export says "Coming soon"
  livemap:   (s) => s.liveMap,
};

/** The features still being built, in display order. */
export function comingSoonFeatures(s: LiveSwitches): ComingSoonFeature[] {
  return COMING_SOON_FEATURES.filter((f) => !LIVE[f.key](s));
}

export function isComingSoon(key: ComingSoonKey, s: LiveSwitches): boolean {
  return !LIVE[key](s);
}

export function findComingSoon(key: string | undefined | null): ComingSoonFeature | undefined {
  return COMING_SOON_FEATURES.find((f) => f.key === key);
}

// Expo inlines EXPO_PUBLIC_* only when written out literally, so each switch
// is read by name here rather than in a loop.
export const COMING_SOON_ENABLED = process.env.EXPO_PUBLIC_COMING_SOON_V1 === 'true';

export const LIVE_SWITCHES: LiveSwitches = {
  familySend: process.env.EXPO_PUBLIC_FAMILY_JOURNEY_SEND_V1 === 'true',
  voice:      process.env.EXPO_PUBLIC_VOICE_COMPANION_ENABLED === 'true',
  lawyer:     process.env.EXPO_PUBLIC_ADVOCATE_MODE_V2 === 'true',
  pro:        process.env.EXPO_PUBLIC_PRO_UPGRADE_ENABLED === 'true',
  campus:     process.env.EXPO_PUBLIC_CAMPUS_LAYER === 'true',
  liveMap:    process.env.EXPO_PUBLIC_UI_V22_JOURNEY === 'true',
};
