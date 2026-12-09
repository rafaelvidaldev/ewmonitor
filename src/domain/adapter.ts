import type {
  NormalizedDailyEnergy,
  NormalizedReading,
  PlantRef,
  ProviderKind,
} from "./types.js";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface ProviderAdapter {
  readonly provider: ProviderKind;
  listPlants(): Promise<PlantRef[]>;
  fetchReadings(plants: PlantRef[]): Promise<NormalizedReading[]>;
  fetchDailyEnergy(
    plants: PlantRef[],
    day: string
  ): Promise<NormalizedDailyEnergy[]>;
}
