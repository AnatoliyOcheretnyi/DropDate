import type { Details } from "../../../shared/lib/release";
import { copy } from "../../../shared/lib/strings";

const STATUS_LABELS: Record<string, string> = {
  released: "Вийшов",
  "returning series": "Виходить",
  ended: "Завершено",
  canceled: "Скасовано",
  cancelled: "Скасовано",
  "in production": "У виробництві",
  "post production": "Постпродакшн",
  planned: "Заплановано",
  pilot: "Пілот",
  rumored: "За чутками",
};

const COUNTRY_OVERRIDES: Record<string, string> = {
  US: "США",
  GB: "Велика Британія",
  UK: "Велика Британія",
};

const CYRILLIC_RE = /[\u0400-\u04FF]/;
const ISO_REGION_RE = /^[A-Z]{2}$/;

let regionDisplayNames: Intl.DisplayNames | null | undefined;

function getRegionDisplayNames(): Intl.DisplayNames | null {
  if (regionDisplayNames !== undefined) {
    return regionDisplayNames;
  }
  try {
    regionDisplayNames = new Intl.DisplayNames(["uk-UA"], { type: "region" });
  } catch {
    regionDisplayNames = null;
  }
  return regionDisplayNames;
}

export function formatTitleStatus(status?: string): string | null {
  const trimmed = status?.trim();
  if (!trimmed) {
    return null;
  }
  const mapped = STATUS_LABELS[trimmed.toLowerCase()];
  if (mapped) {
    return mapped;
  }
  if (CYRILLIC_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function formatCountryName(code?: string): string | null {
  const trimmed = code?.trim();
  if (!trimmed) {
    return null;
  }
  if (CYRILLIC_RE.test(trimmed)) {
    return trimmed;
  }
  const upper = trimmed.toUpperCase();
  if (COUNTRY_OVERRIDES[upper]) {
    return COUNTRY_OVERRIDES[upper];
  }
  if (!ISO_REGION_RE.test(upper) || upper === "ZZ") {
    return null;
  }
  const formatter = getRegionDisplayNames();
  if (!formatter) {
    return null;
  }
  try {
    const localized = formatter.of(upper);
    if (
      !localized ||
      localized.toUpperCase() === upper ||
      localized.toLowerCase() === "невідомий регіон"
    ) {
      return null;
    }
    return localized;
  } catch {
    return null;
  }
}

export function formatCountries(codes?: string[]): string | null {
  if (!codes?.length) {
    return null;
  }
  const unique = new Set<string>();
  for (const code of codes) {
    const name = formatCountryName(code);
    if (name) {
      unique.add(name);
    }
  }
  if (unique.size === 0) {
    return null;
  }
  return Array.from(unique).join(", ");
}

export type TitleMetaRow = {
  label: string;
  value: string;
};

export function buildTitleMetaRows(details: Details): TitleMetaRow[] {
  const rows: TitleMetaRow[] = [];

  const status = formatTitleStatus(details.status);
  if (status) {
    rows.push({
      label: copy.details.labels.status,
      value: status,
    });
  }

  const countries = formatCountries(details.originCountry);
  if (countries) {
    rows.push({
      label: copy.details.labels.country,
      value: countries,
    });
  }

  if (details.mediaType === "tv" && (details.seasonCount || details.episodeCount)) {
    const parts: string[] = [];
    if (details.seasonCount) {
      parts.push(`${details.seasonCount} ${copy.details.facts.seasonsSuffix}`);
    }
    if (details.episodeCount) {
      parts.push(`${details.episodeCount} ${copy.details.facts.episodesSuffix}`);
    }
    rows.push({
      label: copy.details.labels.seasonsEpisodes,
      value: parts.join(" · "),
    });
  }

  return rows;
}
