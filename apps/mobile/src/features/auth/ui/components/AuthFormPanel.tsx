import { useMemo } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useTheme } from "../../../../shared/theme/ThemeProvider";
import type { Palette } from "../../../../shared/theme/palette";
import { copy } from "../../../../shared/strings";

type Props = {
  mode: "login" | "register";
  email: string;
  password: string;
  confirm: string;
  message: string | null;
  isLoading: boolean;
  canSubmit: boolean;
  busy: boolean;
  resetBusy: boolean;
  onChangeEmail: (value: string) => void;
  onChangePassword: (value: string) => void;
  onChangeConfirm: (value: string) => void;
  onSubmit: () => void;
  onForgotPassword: () => void;
  onToggleMode: () => void;
};

export function AuthFormPanel({
  mode,
  email,
  password,
  confirm,
  message,
  isLoading,
  canSubmit,
  busy,
  resetBusy,
  onChangeEmail,
  onChangePassword,
  onChangeConfirm,
  onSubmit,
  onForgotPassword,
  onToggleMode,
}: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const submitDisabled = !canSubmit || busy || resetBusy || isLoading;
  const forgotDisabled = busy || resetBusy || isLoading;
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>
        {mode === "login" ? copy.auth.signIn : copy.auth.submitRegister}
      </Text>
      <Text style={styles.panelLead}>{copy.auth.helperText}</Text>
      <View style={styles.form}>
        <TextInput
          style={styles.input}
          accessibilityLabel="Електронна пошта"
          autoComplete="email"
          autoCorrect={false}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder={copy.auth.emailPlaceholder}
          placeholderTextColor={colors.textMuted}
          value={email}
          onChangeText={onChangeEmail}
        />
        <TextInput
          style={styles.input}
          secureTextEntry
          accessibilityLabel="Пароль"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          autoCapitalize="none"
          placeholder={copy.auth.passwordPlaceholder}
          placeholderTextColor={colors.textMuted}
          value={password}
          onChangeText={onChangePassword}
        />
        {mode === "register" ? (
          <TextInput
            style={styles.input}
            secureTextEntry
            accessibilityLabel="Повтори пароль"
            autoComplete="new-password"
            placeholder={copy.auth.confirmPasswordPlaceholder}
            placeholderTextColor={colors.textMuted}
            value={confirm}
            onChangeText={onChangeConfirm}
          />
        ) : null}
        {message ? (
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            {message}
          </Text>
        ) : null}
      </View>
      <Pressable
        style={[
          styles.primary,
          !canSubmit || busy || resetBusy ? styles.primaryDisabled : null,
        ]}
        disabled={submitDisabled}
        accessibilityRole="button"
        accessibilityState={{ disabled: submitDisabled, busy }}
        onPress={onSubmit}
      >
        {busy || isLoading ? (
          <ActivityIndicator color="#04140f" />
        ) : (
          <Text style={styles.primaryText}>
            {mode === "login"
              ? copy.auth.submitLogin
              : copy.auth.submitRegister}
          </Text>
        )}
      </Pressable>
      {mode === "login" ? (
        <Pressable
          style={[
            styles.forgot,
            forgotDisabled ? styles.primaryDisabled : null,
          ]}
          disabled={forgotDisabled}
          accessibilityRole="button"
          accessibilityLabel={copy.auth.forgotLink}
          accessibilityState={{ disabled: forgotDisabled, busy: resetBusy }}
          onPress={onForgotPassword}
        >
          {resetBusy ? (
            <ActivityIndicator color={colors.textMuted} />
          ) : (
            <Text style={styles.switchText}>{copy.auth.forgotLink}</Text>
          )}
        </Pressable>
      ) : null}
      <Pressable style={styles.switch} onPress={onToggleMode}>
        <Text style={styles.switchText}>
          {mode === "login"
            ? copy.auth.switchToRegister
            : copy.auth.switchToLogin}
        </Text>
      </Pressable>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    panel: {
      width: "100%",
      padding: 20,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.card,
      gap: 10,
    },
    panelTitle: {
      color: colors.text,
      fontSize: 18,
      fontWeight: "700",
    },
    panelLead: {
      color: colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
    },
    form: {
      gap: 10,
    },
    input: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      minHeight: 52,
      paddingVertical: 14,
      paddingHorizontal: 14,
      color: colors.text,
      fontSize: 15,
    },
    message: {
      color: colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
    },
    primary: {
      backgroundColor: colors.accent,
      borderRadius: 16,
      minHeight: 52,
      paddingVertical: 16,
      alignItems: "center",
    },
    primaryDisabled: {
      opacity: 0.6,
    },
    primaryText: {
      color: colors.isDark ? "#10281c" : "#ffffff",
      fontWeight: "700",
      fontSize: 16,
    },
    switch: {
      alignItems: "center",
      paddingVertical: 8,
    },
    forgot: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      paddingVertical: 8,
    },
    switchText: {
      color: colors.textMuted,
      fontSize: 13,
    },
  });
