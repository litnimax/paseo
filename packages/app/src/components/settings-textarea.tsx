import type { StyleProp, TextStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { FormTextInput } from "@/components/ui/form-field";
import { SettingsCard } from "@/components/settings";

interface SettingsTextAreaProps {
  accessibilityLabel: string;
  value: string;
  onChangeText: (text: string) => void;
  onBlur?: () => void;
  maxLength?: number;
  placeholder?: string;
  testID?: string;
  style?: StyleProp<TextStyle>;
}

export function SettingsTextArea({
  accessibilityLabel,
  value,
  onChangeText,
  onBlur,
  maxLength,
  placeholder,
  testID,
  style,
}: SettingsTextAreaProps) {
  return (
    <FormTextInput
      appearance="flush"
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      multiline
      numberOfLines={4}
      initialValue={value}
      onChangeText={onChangeText}
      onBlur={onBlur}
      maxLength={maxLength}
      placeholder={placeholder}
      frameStyle={styles.inputFrame}
      inputStyle={style}
    />
  );
}

export function SettingsTextAreaCard(props: SettingsTextAreaProps) {
  return (
    <SettingsCard>
      <SettingsTextArea {...props} />
    </SettingsCard>
  );
}

const styles = StyleSheet.create(() => ({
  inputFrame: {
    minHeight: 96,
  },
}));
