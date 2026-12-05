// App entry. Installs a startup error reporter BEFORE any app code loads, so a
// fatal JavaScript error during launch shows its message on screen instead of
// the phone silently closing the app ("keeps stopping"). Then hands over to
// Expo Router exactly as before.
import { Alert, Platform } from 'react-native';

if (Platform.OS !== 'web' && global.ErrorUtils?.setGlobalHandler) {
  const previous = global.ErrorUtils.getGlobalHandler?.();
  let shown = false;
  global.ErrorUtils.setGlobalHandler((error, isFatal) => {
    if (!isFatal) { previous?.(error, isFatal); return; }
    if (shown) return;
    shown = true;
    const name = (error && error.name) || 'Error';
    const message = String((error && error.message) || error).slice(0, 400);
    // Stack traces only in development builds; production users see name and message only.
    const stack = typeof __DEV__ !== 'undefined' && __DEV__ ? String((error && error.stack) || '').split('\n').slice(0, 6).join('\n') : '';
    try {
      Alert.alert('DHARA could not start', `${name}: ${message}${stack ? "\n\n" + stack : ""}\n\nPlease screenshot this and send it to support.`);
    } catch {
      previous?.(error, isFatal);
    }
  });
}

require('expo-router/entry');
