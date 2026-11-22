export interface AssetPreset {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  types: string[];
}

export const ASSET_PRESETS: AssetPreset[] = [
  {
    id: "two_wheeler",
    label: "🏍️ Two-Wheeler / Bike Finance (Default)",
    shortLabel: "🏍️ 2-Wheeler",
    description: "Motorcycles, scooters, electric bikes (Standard)",
    types: ["2 Wheeler", "Electric Scooter", "3 Wheeler", "Other"],
  },
  {
    id: "four_wheeler",
    label: "🚗 Four-Wheeler / Car / SUV Finance",
    shortLabel: "🚗 4-Wheeler",
    description: "Cars, SUVs, Jeeps, passenger vehicles",
    types: ["Car", "SUV / Jeep", "Commercial Vehicle", "Other"],
  },
  {
    id: "tractor_agri",
    label: "🚜 Tractor & Agri Machinery Finance",
    shortLabel: "🚜 Tractor / Agri",
    description: "Tractors, harvesters, farm equipment, trolleys",
    types: ["Tractor", "Harvester", "Farm Equipment", "Trolley", "Other"],
  },
  {
    id: "commercial",
    label: "🚚 Commercial & Heavy Vehicle Finance",
    shortLabel: "🚚 Commercial",
    description: "Trucks, pickups, loaders, buses, JCB/heavy equipment",
    types: ["Truck / Lorry", "Pickup / Loader", "Bus", "JCB / Crane", "Other"],
  },
  {
    id: "multi_vehicle",
    label: "📋 Multi-Vehicle All-in-One Finance",
    shortLabel: "📋 Multi-Vehicle",
    description: "All vehicle categories in a single company",
    types: ["2 Wheeler", "Car", "Tractor", "Commercial", "Other"],
  },
];

export function getAssetPreset(id?: string): AssetPreset {
  const match = ASSET_PRESETS.find((p) => p.id === id);
  return match ?? ASSET_PRESETS[0];
}

export function parseLoanTypesInput(input: unknown): string[] {
  if (Array.isArray(input)) {
    return Array.from(
      new Set(
        input
          .map((s) => String(s ?? "").trim())
          .filter((s) => s.length > 0)
      )
    );
  }
  if (typeof input === "string") {
    return Array.from(
      new Set(
        input
          .split(/[,;\n]/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0)
      )
    );
  }
  return [];
}
