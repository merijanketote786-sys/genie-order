import { Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { POS_URL } from "@/lib/pos-shell";

/** In a browser the POS is already a page, so this opens it instead of embedding it. */
export function PosShell() {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="flex-1 justify-between bg-background px-margin"
      style={{ paddingTop: insets.top + 96, paddingBottom: insets.bottom + 32 }}
    >
      <View>
        <View className="flex-row items-baseline" accessibilityRole="header" accessibilityLabel="HB POS">
          <Text className="text-[64px] font-extrabold leading-[74px] tracking-tight text-primary">HB</Text>
          <Text className="ml-stack text-[64px] font-light leading-[74px] tracking-tight text-foreground">POS</Text>
        </View>
        <Text className="mt-item text-[17px] leading-[22px] text-muted-foreground">
          On the phone this opens straight into your POS, with the same login, bills and stock.
        </Text>
      </View>
      <Button className="min-h-[52px]" onPress={() => void Linking.openURL(POS_URL)}>
        Open HB POS
      </Button>
    </View>
  );
}
