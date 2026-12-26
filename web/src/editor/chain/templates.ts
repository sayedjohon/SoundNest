import { newModuleId, type ChainDoc, type ChainModule } from "./model";
import { defaultParams, type ModuleDef } from "./registry";

const STORAGE_KEY = "soundnest.studio.templates.v1";

export interface TemplateStep {
  type: string;
  preset?: string;
  params?: Record<string, unknown>;
}

export interface TemplateQuickControl {
  module_index: number;
  param: string;
  label: string;
}

export interface StudioTemplate {
  id: string;
  name: string;
  description: string;
  category: string;
  tags?: string[];
  keywords?: string[];
  use_cases?: string[];
  difficulty?: "beginner" | "pro";
  quick_controls?: TemplateQuickControl[];
  builtin?: boolean;
  steps: TemplateStep[];
}

export interface TemplateCategoryInfo {
  id: string;
  display_name: string;
  description: string;
}

interface TemplatePackFile {
  schema_version?: number;
  category: string;
  display_name: string;
  description?: string;
  templates: StudioTemplate[];
}

export const BUILTIN_CATEGORIES: TemplateCategoryInfo[] = [
  {
    id: "reverb_and_space",
    display_name: "Reverb & Space",
    description: "Echo tails, rooms, halls, and smooth endings that never cut off abruptly.",
  },
  {
    id: "voice_and_dialogue",
    display_name: "Voice & Dialogue",
    description: "Clear, warm, natural voice chains for YouTube, podcasts, and films.",
  },
  {
    id: "dynamics_and_punch",
    display_name: "Dynamics & Punch",
    description: "Punchy SFX, tight control, and clean loudness without clipping.",
  },
  {
    id: "fades_and_endings",
    display_name: "Fades & Endings",
    description: "Smooth fade ins, fade outs, and click-free transitions.",
  },
];

export const BUILTIN_TEMPLATES: StudioTemplate[] = [
  {
    id: "builtin-reverb-tail",
    name: "Reverb Tail",
    description: "End-clip echo tail that adds silent runway so sounds ring out smoothly instead of cutting off.",
    category: "reverb_and_space",
    tags: ["reverb", "reverb-tail", "echo", "ending"],
    keywords: ["davinci", "premiere", "compound", "tail", "ring out", "smooth ending"],
    use_cases: ["Song endings", "SFX tails", "Scene cuts"],
    difficulty: "beginner",
    builtin: true,
    steps: [{ type: "reverb_tail", preset: "End-Clip Smooth Tail" }],
  },
  {
    id: "builtin-cinema-echo",
    name: "Cinema Echo",
    description: "Large hall echo-out tail for dramatic hits, trailers, intros, and music endings.",
    category: "reverb_and_space",
    tags: ["reverb", "cinema", "hall", "echo", "trailer"],
    keywords: ["big", "epic", "movie", "dramatic", "5s", "long tail"],
    use_cases: ["Trailer hits", "Music outro", "Dramatic reveal"],
    difficulty: "beginner",
    builtin: true,
    steps: [{ type: "reverb_tail", preset: "Big Cinema Echo Out" }],
  },
  {
    id: "builtin-dialogue-ring",
    name: "Dialogue Ring",
    description: "Subtle warm room release so spoken lines and voiceovers never chop off abruptly.",
    category: "reverb_and_space",
    tags: ["reverb", "dialogue", "voice", "room"],
    keywords: ["speech", "talk", "short tail", "natural", "vocal"],
    use_cases: ["Dialogue endings", "Podcast transitions"],
    difficulty: "beginner",
    builtin: true,
    steps: [{ type: "reverb_tail", preset: "Short Dialogue Ring" }],
  },
  {
    id: "builtin-full-reverb",
    name: "Full Reverb",
    description: "Smooth room ambience across the entire clip plus a clean echo tail past the end.",
    category: "reverb_and_space",
    tags: ["reverb", "space", "ambience", "room"],
    keywords: ["whole clip", "wet", "atmospheric", "wash", "spacious"],
    use_cases: ["Ambience layers", "Dreamy flashbacks", "Atmosphere"],
    difficulty: "beginner",
    builtin: true,
    steps: [{ type: "reverb_tail", preset: "Full Clip Reverb" }],
  },
  {
    id: "builtin-smooth-fade",
    name: "Smooth Fade",
    description: "Clean click-free fade in and smooth fade out paired with -1 dB peak normalization.",
    category: "fades_and_endings",
    tags: ["fade", "normalized", "smooth", "clean"],
    keywords: ["fade out", "fade in", "ending", "gentle", "level"],
    use_cases: ["Music beds", "SFX cleanup", "YouTube clips"],
    difficulty: "beginner",
    builtin: true,
    steps: [
      { type: "fades", params: { fade_in_ms: 40, fade_out_ms: 450, curve: "cosine" } },
      { type: "normalize", params: { peak_dbfs: -1.0 } },
    ],
  },
  {
    id: "builtin-punchy-sfx",
    name: "Punchy SFX",
    description: "Tight compressor and brick-wall limiter for impactful, louder sound effects without clipping.",
    category: "dynamics_and_punch",
    tags: ["compressed", "limited", "punchy", "sfx", "loud"],
    keywords: ["impact", "hit", "whoosh", "power", "tight", "youtube"],
    use_cases: ["Whooshes", "Hits & booms", "UI effects"],
    difficulty: "beginner",
    builtin: true,
    steps: [{ type: "compressor" }, { type: "limiter" }],
  },
  {
    id: "builtin-clean-voice",
    name: "Clean Voice",
    description: "Warm EQ, gentle compression, and de-esser for crisp, easy-to-understand speech.",
    category: "voice_and_dialogue",
    tags: ["voice", "eq", "compressed", "de-essed", "podcast"],
    keywords: ["narration", "youtube", "clarity", "warm", "dialogue", "speech", "radio"],
    use_cases: ["YouTube voiceovers", "Podcasts", "Interviews"],
    difficulty: "beginner",
    builtin: true,
    steps: [{ type: "eq" }, { type: "compressor" }, { type: "de_esser" }],
  },
];

// External JSON category packs placed inside ./template_packs/*.json auto-load here.
const packModules = import.meta.glob<{ default: TemplatePackFile }>(
  "./template_packs/*.json",
  { eager: true }
);

export function loadAllTemplatesAndCategories(): {
  categories: TemplateCategoryInfo[];
  templates: StudioTemplate[];
} {
  const catMap = new Map<string, TemplateCategoryInfo>();
  for (const c of BUILTIN_CATEGORIES) {
    catMap.set(c.id, c);
  }
  const byId = new Map<string, StudioTemplate>();
  for (const t of BUILTIN_TEMPLATES) {
    byId.set(t.id, t);
  }

  for (const mod of Object.values(packModules)) {
    const pack = mod.default;
    if (!pack || !Array.isArray(pack.templates)) continue;
    const catId = pack.category || "general";
    if (!catMap.has(catId)) {
      catMap.set(catId, {
        id: catId,
        display_name: pack.display_name || catId.replace(/_/g, " "),
        description: pack.description || "",
      });
    }
    for (const tpl of pack.templates) {
      if (!tpl?.id || !Array.isArray(tpl.steps) || tpl.steps.length === 0) continue;
      byId.set(tpl.id, {
        ...tpl,
        category: tpl.category || catId,
        builtin: true,
      });
    }
  }

  return {
    categories: Array.from(catMap.values()),
    templates: Array.from(byId.values()),
  };
}

export function loadCustomTemplates(): StudioTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((t) => ({
      ...t,
      category: t.category || "custom",
    }));
  } catch {
    return [];
  }
}

export function saveCustomTemplates(list: StudioTemplate[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function searchTemplates(
  templates: readonly StudioTemplate[],
  query: string,
  category: string,
  difficulty: "all" | "beginner" | "pro"
): StudioTemplate[] {
  const q = query.trim().toLowerCase();
  return templates.filter((t) => {
    if (category !== "all" && t.category !== category) {
      return false;
    }
    if (difficulty !== "all" && (t.difficulty ?? "beginner") !== difficulty) {
      return false;
    }
    if (!q) {
      return true;
    }
    const haystack = [
      t.name,
      t.description,
      t.category.replace(/_/g, " "),
      ...(t.tags ?? []),
      ...(t.keywords ?? []),
      ...(t.use_cases ?? []),
    ]
      .join(" ")
      .toLowerCase();
    return q.split(/\s+/).every((word) => haystack.includes(word));
  });
}

export function buildTemplateModules(
  tpl: StudioTemplate,
  defs: readonly ModuleDef[],
  doc: ChainDoc
): ChainModule[] {
  const byType = new Map<string, ModuleDef>();
  for (const d of defs) {
    byType.set(d.type, d);
  }
  let draft: ChainDoc = { ...doc, modules: [] };
  const built: ChainModule[] = [];
  for (const step of tpl.steps) {
    const def = byType.get(step.type);
    if (!def) continue;
    let params = defaultParams(def);
    if (step.preset) {
      const found = def.presets.find((p) => p.name === step.preset);
      if (found) {
        params = structuredClone(found.params);
      }
    }
    if (step.params) {
      params = { ...params, ...structuredClone(step.params) };
    }
    const id = newModuleId(draft, def.type);
    const mod: ChainModule = {
      id,
      type: def.type,
      version: def.version,
      enabled: true,
      params,
    };
    built.push(mod);
    draft = { ...draft, modules: built };
  }
  return built;
}

const MODULE_TAGS: Record<string, string[]> = {
  reverb_tail: ["reverb"],
  eq: ["eq"],
  compressor: ["compressed"],
  limiter: ["limited"],
  clipper: ["clipped"],
  de_esser: ["de-essed"],
  gate: ["gated"],
  fades: ["fade"],
  reverse: ["reversed"],
  pitch: ["pitched"],
  normalize: ["normalized"],
  gain: ["gain"],
  utility: ["utility"],
};

/** Generate clean, deduplicated library tags from the enabled Studio modules. */
export function autoTagsForModules(modules: readonly ChainModule[]): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const k = t.trim().toLowerCase();
    if (k && !seen.has(k)) {
      seen.add(k);
      tags.push(k);
    }
  };
  for (const m of modules) {
    if (!m.enabled) continue;
    if (m.type === "reverb_tail") {
      add("reverb");
      if (m.params.mode !== "full_clip") {
        add("reverb-tail");
      }
      continue;
    }
    for (const t of MODULE_TAGS[m.type] ?? [m.type.replace(/_/g, "-")]) {
      add(t);
    }
  }
  return tags;
}
