import type { ExpoConfig } from "expo/config";

const BRAND_NAME = process.env.EXPO_PUBLIC_BRAND_NAME ?? "EnergieWende";
const PRIMARY_COLOR = process.env.EXPO_PUBLIC_PRIMARY_COLOR ?? "#10B981";
const BACKGROUND_COLOR = process.env.EXPO_PUBLIC_BG_COLOR ?? "#0B1220";
const WHATSAPP_NUMBER =
  process.env.EXPO_PUBLIC_WHATSAPP_NUMBER ?? "5549999281878";

const config: ExpoConfig = {
  name: BRAND_NAME,
  slug: "energiewende-monitor",
  scheme: "energiewende",
  version: "1.0.0",
  orientation: "portrait",
  userInterfaceStyle: "dark",
  android: {
    package: "br.dev.apexcode.energiewende",
    adaptiveIcon: {
      backgroundColor: BACKGROUND_COLOR,
    },
  },
  ios: {
    bundleIdentifier: "br.dev.apexcode.energiewende",
    supportsTablet: false,
  },
  plugins: ["expo-router", "expo-notifications", "expo-secure-store", "expo-font"],
  extra: {
    eas: {
      projectId: "f2179906-300f-45d2-a59c-076b47dc2984",
    },
    apiUrl:
      process.env.EXPO_PUBLIC_API_URL ?? "https://ewmonitor-nu.vercel.app",
    brand: {
      name: BRAND_NAME,
      primaryColor: PRIMARY_COLOR,
      backgroundColor: BACKGROUND_COLOR,
      whatsappNumber: WHATSAPP_NUMBER,
      developerName: "ApexCode",
      developerSite: "https://www.apexcode.dev.br/",
      developerWhatsapp: "https://wa.me/5549999281878",
      developerEmail: "contato@apexcode.dev.br",
    },
  },
};

export default config;
