import { requireOptionalNativeModule } from "expo";
import { type ComponentType, type Ref, useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  StyleSheet,
  TurboModuleRegistry,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { WebViewProps } from "react-native-webview";

import { Button } from "@/components/ui/Button";
import { Text } from "@/components/ui/Text";
import { useToast } from "@/components/ui/Toast";
import { isInlineUrl, isPosUrl, parseShellMessage, POS_URL, SHELL_SCRIPT, withPosBase } from "@/lib/pos-shell";
import { useThemeColors } from "@/lib/theme";

// Both are native parts: an older install without them must say so instead of closing at launch.
const webViewModule = TurboModuleRegistry.get("RNCWebViewModule")
  ? (require("react-native-webview") as typeof import("react-native-webview"))
  : null;
const printModule = requireOptionalNativeModule("ExpoPrint")
  ? (require("expo-print") as typeof import("expo-print"))
  : null;

type Status = "loading" | "ready" | "error";
type WebHandle = { goBack(): void; reload(): void };
// The package types its class with a generic that JSX cannot infer, so the props are named here.
type WebViewPart = ComponentType<WebViewProps & { ref?: Ref<WebHandle> }>;

/** The published POS, full screen, with the phone's back button, printers, camera and other apps wired in. */
export function PosShell() {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const toast = useToast();
  const webRef = useRef<WebHandle>(null);
  const canGoBack = useRef(false);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!canGoBack.current) return false;
      webRef.current?.goBack();
      return true;
    });
    return () => sub.remove();
  }, []);

  const openOutside = useCallback(
    (url: string) => {
      Linking.openURL(url).catch(() => {
        toast.show({
          message: url.startsWith("whatsapp:") ? "WhatsApp is not installed on this phone" : "This link could not be opened",
        });
      });
    },
    [toast],
  );

  const print = useCallback(
    (html: string) => {
      if (!printModule) {
        toast.show({ message: "Printing needs the latest HB POS app" });
        return;
      }
      printModule.printAsync({ html: withPosBase(html) }).catch(() => {
        toast.show({ message: "Printing could not start" });
      });
    },
    [toast],
  );

  const retry = useCallback(() => {
    setStatus("loading");
    webRef.current?.reload();
  }, []);

  if (!webViewModule) {
    return (
      <View className="flex-1 items-center justify-center bg-background px-margin" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
        <Wordmark />
        <Text className="mt-item text-center text-muted-foreground">
          This copy of the app cannot open the POS. Install the latest HB POS app.
        </Text>
      </View>
    );
  }

  const WebView = webViewModule.WebView as unknown as WebViewPart;

  return (
    <KeyboardAvoidingView
      className="bg-background"
      style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <WebView
        ref={webRef}
        source={{ uri: POS_URL }}
        style={{ flex: 1, backgroundColor: colors.background }}
        originWhitelist={["https://*", "about:*", "blob:*", "data:*"]}
        injectedJavaScriptBeforeContentLoaded={SHELL_SCRIPT}
        applicationNameForUserAgent="HBPOSApp/1.0"
        domStorageEnabled
        sharedCookiesEnabled
        thirdPartyCookiesEnabled={false}
        setSupportMultipleWindows={false}
        allowsBackForwardNavigationGestures
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
        allowFileAccess={false}
        mixedContentMode="never"
        pullToRefreshEnabled={false}
        overScrollMode="never"
        onShouldStartLoadWithRequest={(request) => {
          if (isPosUrl(request.url) || isInlineUrl(request.url)) return true;
          // iOS reports frames inside the POS page here too; they are not a visit.
          if (request.isTopFrame === false) return true;
          openOutside(request.url);
          return false;
        }}
        onNavigationStateChange={(state) => {
          canGoBack.current = state.canGoBack;
        }}
        onMessage={(event) => {
          const message = parseShellMessage(event.nativeEvent.data, event.nativeEvent.url);
          if (message?.type === "print") print(message.html);
        }}
        onLoadEnd={() => setStatus((current) => (current === "error" ? current : "ready"))}
        onError={() => setStatus("error")}
        onHttpError={(event) => {
          if (event.nativeEvent.statusCode >= 500 && isPosUrl(event.nativeEvent.url)) setStatus("error");
        }}
        onRenderProcessGone={() => webRef.current?.reload()}
        onContentProcessDidTerminate={() => webRef.current?.reload()}
      />
      {status === "loading" ? (
        <View className="items-center justify-center bg-background" style={StyleSheet.absoluteFill} accessibilityLabel="Opening HB POS">
          <Wordmark />
          <ActivityIndicator className="mt-group" color={colors.primary} />
          <Text variant="caption" className="mt-item">Opening your POS</Text>
        </View>
      ) : null}
      {status === "error" ? (
        <View className="items-center justify-center bg-background px-margin" style={StyleSheet.absoluteFill}>
          <Wordmark />
          <Text className="mt-item text-center text-muted-foreground">
            The POS could not open. Check the internet on this phone and try again.
          </Text>
          <Button className="mt-group min-h-[52px] self-stretch" onPress={retry}>
            Try again
          </Button>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

function Wordmark() {
  return (
    <View className="flex-row items-baseline" accessibilityRole="header" accessibilityLabel="HB POS">
      <Text className="text-[44px] font-extrabold leading-[52px] tracking-tight text-primary">HB</Text>
      <Text className="ml-stack text-[44px] font-light leading-[52px] tracking-tight text-foreground">POS</Text>
    </View>
  );
}
