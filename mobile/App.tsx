import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import * as Sharing from "expo-sharing";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Platform, StyleSheet } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";

/** The site this app shows. A local build can point it at a dev server. */
const HARPER_ORIGIN = (process.env.EXPO_PUBLIC_HARPER_URL ?? "https://matchharper.com").replace(/\/$/, "");
const HARPER_HOST = new URL(HARPER_ORIGIN).host;
const START_PATH = "/career";
/** The page recognizes the app by this (src/lib/harperApp.ts). */
const USER_AGENT_NAME = `HarperApp/${Constants.expoConfig?.version ?? "1"}`;
/** Sign-in pages hand their return URL back as harper://open?url=… */
const HANDOFF_URL = Linking.createURL("open", { scheme: "harper" });
const BACKGROUND = "#F5F6F8";

// The server sends a notification only while the app is closed; one that still
// arrives while it is open is not shown over the conversation.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: false,
    shouldShowList: false,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

type PageRequest =
  | { type: "open_auth"; url: string }
  | { type: "save_file"; name: string; mimeType: string; base64: string }
  | { type: "push_token" };

function isHarperUrl(url: string) {
  try {
    return new URL(url).host === HARPER_HOST;
  } catch {
    return false;
  }
}

/** A Harper path or URL from a notification or a handoff, as an address to load. */
function harperAddress(target: string | null | undefined) {
  if (!target) return null;
  const url = target.startsWith("/") ? `${HARPER_ORIGIN}${target}` : target;
  return isHarperUrl(url) ? url : null;
}

/** harper://open?url=… → the Harper page to load. Other links that reach the app are Harper pages themselves. */
function addressFromAppLink(link: string | null) {
  if (!link) return null;
  if (isHarperUrl(link)) return link;
  const { queryParams } = Linking.parse(link);
  const url = queryParams?.url;
  return harperAddress(typeof url === "string" ? url : null);
}

function notificationAddress(response: Notifications.NotificationResponse | null) {
  const url = response?.notification.request.content.data?.url;
  return harperAddress(typeof url === "string" ? url : null);
}

async function readPushToken(): Promise<string | null> {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "Harper",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== "granted") return null;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  // Without an EAS project there is no Expo push token; the app works without notifications.
  if (!projectId) return null;
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

export default function App() {
  const webView = useRef<WebView<object>>(null);
  const canGoBack = useRef(false);
  const [initialAddress] = useState(
    () => notificationAddress(Notifications.getLastNotificationResponse()) ?? `${HARPER_ORIGIN}${START_PATH}`
  );

  const sendToPage = useCallback((detail: Record<string, unknown>) => {
    webView.current?.injectJavaScript(
      `window.dispatchEvent(new CustomEvent("harper-app", { detail: ${JSON.stringify(detail)} })); true;`
    );
  }, []);

  const load = useCallback((address: string) => {
    webView.current?.injectJavaScript(`window.location.assign(${JSON.stringify(address)}); true;`);
  }, []);

  /** Anything off Harper opens in the in-app browser, so Harper stays where it was. */
  const openOutside = useCallback((url: string) => {
    if (/^https?:/i.test(url)) void WebBrowser.openBrowserAsync(url).catch(() => undefined);
    else void Linking.openURL(url).catch(() => undefined);
  }, []);

  const onShouldStartLoadWithRequest = useCallback(
    (request: ShouldStartLoadRequest) => {
      const { url } = request;
      // Frames inside a Harper page (the application browser preview) and page-made URLs stay.
      if (!request.isTopFrame || /^(about|blob|data|javascript):/i.test(url)) return true;
      if (isHarperUrl(url)) return true;
      openOutside(url);
      return false;
    },
    [openOutside]
  );

  const onMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      let request: PageRequest;
      try {
        request = JSON.parse(event.nativeEvent.data) as PageRequest;
      } catch {
        return;
      }
      if (request.type === "open_auth") {
        const result = await WebBrowser.openAuthSessionAsync(request.url, HANDOFF_URL);
        const address = result.type === "success" ? addressFromAppLink(result.url) : null;
        if (address) load(address);
        return;
      }
      if (request.type === "save_file") {
        try {
          const file = new File(Paths.cache, request.name.replace(/[\\/]/g, "_") || "harper-file");
          if (file.exists) file.delete();
          await file.write(request.base64, { encoding: "base64" });
          await Sharing.shareAsync(file.uri, { mimeType: request.mimeType, dialogTitle: request.name });
        } catch {
          // Closing the share sheet without saving is not an error to show.
        }
        return;
      }
      if (request.type === "push_token") {
        const token = await readPushToken().catch(() => null);
        sendToPage({ type: "push_token", token, platform: Platform.OS });
      }
    },
    [load, sendToPage]
  );

  // Open or closed: the page reports it so Harper's messages are pushed only while the app is closed.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") sendToPage({ type: "app_state", state: "active" });
      if (state === "background") sendToPage({ type: "app_state", state: "background" });
    });
    return () => subscription.remove();
  }, [sendToPage]);

  // A tapped notification opens its page.
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const address = notificationAddress(response);
      if (address) load(address);
    });
    return () => subscription.remove();
  }, [load]);

  // A Harper link or a sign-in handoff that reaches the app while it runs.
  useEffect(() => {
    const subscription = Linking.addEventListener("url", ({ url }) => {
      const address = addressFromAppLink(url);
      if (address) load(address);
    });
    void Linking.getInitialURL().then((url) => {
      const address = addressFromAppLink(url);
      if (address) load(address);
    });
    return () => subscription.remove();
  }, [load]);

  // Android's back button goes back in Harper before it leaves the app.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!canGoBack.current) return false;
      webView.current?.goBack();
      return true;
    });
    return () => subscription.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.screen} edges={["top"]}>
        <StatusBar style="dark" />
        {/* <object>: with its default type argument the package's typings resolve props to never. */}
        <WebView<object>
          ref={webView}
          style={styles.screen}
          source={{ uri: initialAddress }}
          applicationNameForUserAgent={USER_AGENT_NAME}
          // The default list (http/https only) blocks about:srcdoc frames such as the resume
          // preview before onShouldStartLoadWithRequest sees them; that handler decides every URL.
          originWhitelist={["*"]}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          onOpenWindow={(event) => {
            const { targetUrl } = event.nativeEvent;
            if (isHarperUrl(targetUrl)) load(targetUrl);
            else openOutside(targetUrl);
          }}
          onNavigationStateChange={(state) => {
            canGoBack.current = state.canGoBack;
          }}
          onMessage={onMessage}
          javaScriptCanOpenWindowsAutomatically
          allowsBackForwardNavigationGestures
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
          contentInsetAdjustmentBehavior="never"
          // The page was dropped by the system (memory); show it again instead of a blank screen.
          onContentProcessDidTerminate={() => webView.current?.reload()}
          onRenderProcessGone={() => webView.current?.reload()}
          webviewDebuggingEnabled={__DEV__}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BACKGROUND },
});
