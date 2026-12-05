/**
 * ReportAnswerSheet — Play "AI-generated content" policy: let the user flag
 * one AI answer. The question is sent ONLY if "Include my question" is ticked
 * (unticked by default).
 */
import { useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, Modal, StyleSheet, ActivityIndicator, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { API_BASE, useAuth } from '@/src/auth';
import { theme } from '@/src/theme';

const REASONS = [
  { id: 'wrong_legal_info', label: 'Wrong legal information' },
  { id: 'harmful_or_unsafe', label: 'Harmful or unsafe' },
  { id: 'offensive', label: 'Offensive' },
  { id: 'other', label: 'Other' },
] as const;

type Props = {
  target: { messageId: string; answer: string; question?: string } | null;
  onClose: () => void;
};

export function ReportAnswerSheet({ target, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { token } = useAuth();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [includeQuestion, setIncludeQuestion] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!target) return;
    setReason(null); setNote(''); setIncludeQuestion(false); setError(null); setDone(false);
  }, [target]);

  const send = async () => {
    if (!target || !reason || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/chat/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          message_id: target.messageId,
          answer: target.answer,
          reason,
          note: note.trim(),
          include_question: includeQuestion,
          ...(includeQuestion && target.question ? { question: target.question } : {}),
          app_version: Constants.expoConfig?.version || '',
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(typeof data?.detail === 'string' ? data.detail
          : res.status === 401 ? 'Please sign in to report an answer.'
          : 'Could not send the report. Please try again.');
        return;
      }
      setDone(true);
    } catch {
      setError('Could not reach DHARA. Check your internet connection and try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible={!!target} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close report" testID="report-backdrop" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + 16 }]} testID="report-sheet">
        <View style={styles.header}>
          <Text style={styles.title}>Report this answer</Text>
          <Pressable onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel="Close" testID="report-close">
            <Ionicons name="close" size={22} color={theme.colors.onSurface} />
          </Pressable>
        </View>
        {done ? (
          <View style={styles.doneBox}>
            <Ionicons name="checkmark-circle" size={40} color={theme.colors.brand} />
            <Text style={styles.doneText} testID="report-done">Thanks - our team will review this answer.</Text>
            <Pressable style={[styles.sendBtn, { alignSelf: 'stretch' }]} onPress={onClose} accessibilityRole="button" testID="report-done-close">
              <Text style={styles.sendText}>Close</Text>
            </Pressable>
          </View>
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled">
            {REASONS.map((r) => (
              <Pressable
                key={r.id}
                testID={`report-reason-${r.id}`}
                style={styles.option}
                onPress={() => setReason(r.id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: reason === r.id }}
              >
                <Ionicons name={reason === r.id ? 'radio-button-on' : 'radio-button-off'} size={22} color={theme.colors.brand} />
                <Text style={styles.optionText}>{r.label}</Text>
              </Pressable>
            ))}
            <TextInput
              testID="report-note"
              style={styles.note}
              value={note}
              onChangeText={(t) => setNote(t.slice(0, 500))}
              placeholder="Add a note (optional)"
              placeholderTextColor={theme.colors.onSurfaceTertiary}
              multiline
              maxLength={500}
            />
            <Text style={styles.count}>{note.length}/500</Text>
            {!!target?.question && (
              <Pressable
                testID="report-include-question"
                style={styles.option}
                onPress={() => setIncludeQuestion((v) => !v)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: includeQuestion }}
              >
                <Ionicons name={includeQuestion ? 'checkbox' : 'square-outline'} size={22} color={theme.colors.brand} />
                <Text style={styles.optionText}>Include my question</Text>
              </Pressable>
            )}
            {error && <Text style={styles.error} testID="report-error">{error}</Text>}
            <Pressable
              testID="report-send"
              style={[styles.sendBtn, (!reason || sending) && { opacity: 0.5 }]}
              disabled={!reason || sending}
              onPress={send}
              accessibilityRole="button"
              accessibilityState={{ disabled: !reason || sending }}
            >
              {sending ? <ActivityIndicator color={theme.colors.onBrandPrimary} /> : <Text style={styles.sendText}>Send</Text>}
            </Pressable>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: theme.colors.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, maxHeight: '85%' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  title: { fontFamily: 'InterBold', fontSize: 17, color: theme.colors.onSurface },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  optionText: { fontFamily: 'Inter', fontSize: 15, color: theme.colors.onSurface, flex: 1 },
  note: {
    borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 12, minHeight: 80,
    textAlignVertical: 'top', fontFamily: 'Inter', fontSize: 14, color: theme.colors.onSurface, marginTop: 8,
  },
  count: { alignSelf: 'flex-end', fontSize: 12, color: theme.colors.onSurfaceTertiary, marginTop: 4 },
  error: { color: theme.colors.error, fontFamily: 'Inter', fontSize: 13, marginTop: 8 },
  sendBtn: { backgroundColor: theme.colors.brand, minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  sendText: { color: theme.colors.onBrandPrimary, fontFamily: 'InterBold', fontSize: 15 },
  doneBox: { alignItems: 'center', paddingVertical: 16, gap: 12 },
  doneText: { fontFamily: 'Inter', fontSize: 15, color: theme.colors.onSurface, textAlign: 'center' },
});
