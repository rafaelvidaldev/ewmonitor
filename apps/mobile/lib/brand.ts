import Constants from "expo-constants";

export interface BrandConfig {
  name: string;
  primaryColor: string;
  backgroundColor: string;
  whatsappNumber: string;
  developerName: string;
  developerSite: string;
  developerWhatsapp: string;
  developerEmail: string;
}

const extra = (Constants.expoConfig?.extra ?? {}) as {
  apiUrl?: string;
  brand?: Partial<BrandConfig>;
};

export const API_URL = extra.apiUrl ?? "http://127.0.0.1:3000";

export const BRAND: BrandConfig = {
  name: extra.brand?.name ?? "EnergieWende",
  primaryColor: extra.brand?.primaryColor ?? "#10B981",
  backgroundColor: extra.brand?.backgroundColor ?? "#0B1220",
  whatsappNumber: extra.brand?.whatsappNumber ?? "5549999281878",
  developerName: extra.brand?.developerName ?? "ApexCode",
  developerSite: extra.brand?.developerSite ?? "https://www.apexcode.dev.br/",
  developerWhatsapp:
    extra.brand?.developerWhatsapp ?? "https://wa.me/5549999281878",
  developerEmail: extra.brand?.developerEmail ?? "contato@apexcode.dev.br",
};
