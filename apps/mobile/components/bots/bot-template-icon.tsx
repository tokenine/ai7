import type Ionicons from "@react-native-vector-icons/ionicons";
import type { ComponentProps } from "react";
import { View } from "react-native";
import { native } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

type TemplateSymbol = { ios: string; android: ComponentProps<typeof Ionicons>["name"] };

const SYMBOLS: Record<string, TemplateSymbol> = {
  "morning-briefing": { ios: "sun.max", android: "sunny-outline" },
  "inbox-triage": { ios: "tray", android: "file-tray-outline" },
  "topic-watch": { ios: "binoculars", android: "telescope-outline" },
  "ads-market-scout": { ios: "magnifyingglass", android: "search" },
  "ads-content-writer": { ios: "text.bubble", android: "chatbubble-ellipses-outline" },
  "ads-creative": { ios: "paintpalette", android: "color-palette-outline" },
  "ads-launcher": { ios: "megaphone", android: "megaphone-outline" },
  domecloud: { ios: "desktopcomputer", android: "server-outline" },
  "meeting-notes": { ios: "doc.text", android: "document-text-outline" },
  "task-chaser": { ios: "bell.badge", android: "notifications-outline" },
  "doc-reader": { ios: "doc.text.magnifyingglass", android: "document-attach-outline" },
  "excel-report": { ios: "tablecells", android: "grid-outline" },
  "email-drafter": { ios: "envelope", android: "mail-outline" },
  "quotation-maker": { ios: "doc.plaintext", android: "receipt-outline" },
  "hr-buddy": { ios: "graduationcap", android: "school-outline" },
  "deck-builder": { ios: "play.rectangle", android: "easel-outline" },
  "morning-markets": { ios: "chart.line.uptrend.xyaxis", android: "trending-up-outline" },
  "company-wiki": { ios: "books.vertical", android: "library-outline" },
  "tiktok-cat": { ios: "pawprint", android: "paw-outline" },
};

/** The mark for bot templates as a whole. */
export const BOT_TEMPLATES_SYMBOL: TemplateSymbol = {
  ios: "square.grid.2x2",
  android: "grid-outline",
};

/** A template's mark in a rounded tile; unknown templates share the templates mark. */
export function BotTemplateIcon({ id, size = 32 }: { id?: string; size?: number }) {
  const symbol = (id && SYMBOLS[id]) || BOT_TEMPLATES_SYMBOL;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.3,
        borderCurve: "continuous",
        backgroundColor: native.fillPressed,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <NativeSymbol {...symbol} size={Math.round(size * 0.5)} color={native.label} />
    </View>
  );
}
