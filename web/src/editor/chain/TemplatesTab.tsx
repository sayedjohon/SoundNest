import React, { useMemo, useState } from "react";
import { BookmarkPlus, Search, Sparkles, X } from "lucide-react";
import type { ChainDoc, ChainModule } from "./model";
import type { ModuleDef } from "./registry";
import {
  buildTemplateModules,
  loadAllTemplatesAndCategories,
  loadCustomTemplates,
  saveCustomTemplates,
  searchTemplates,
  type StudioTemplate,
} from "./templates";

interface TemplatesTabProps {
  defs: readonly ModuleDef[] | null;
  doc: ChainDoc;
  onApply: (modules: ChainModule[]) => void;
}

export const TemplatesTab: React.FC<TemplatesTabProps> = ({ defs, doc, onApply }) => {
  const { categories, templates: builtinTemplates } = useMemo(
    () => loadAllTemplatesAndCategories(),
    []
  );
  const [customTemplates, setCustomTemplates] = useState<StudioTemplate[]>(loadCustomTemplates);
  const [category, setCategory] = useState<string>("all");
  const [query, setQuery] = useState<string>("");
  const [difficulty, setDifficulty] = useState<"all" | "beginner" | "pro">("all");
  const [saving, setSaving] = useState<boolean>(false);
  const [draftName, setDraftName] = useState<string>("");

  const allTemplates = useMemo(
    () => [...builtinTemplates, ...customTemplates],
    [builtinTemplates, customTemplates]
  );

  const catNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      map.set(c.id, c.display_name);
    }
    map.set("custom", "Saved by You");
    return map;
  }, [categories]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    map.set("all", allTemplates.length);
    for (const t of allTemplates) {
      map.set(t.category, (map.get(t.category) ?? 0) + 1);
    }
    return map;
  }, [allTemplates]);

  const filtered = useMemo(
    () => searchTemplates(allTemplates, query, category, difficulty),
    [allTemplates, query, category, difficulty]
  );

  const commitSave = () => {
    const name = draftName.trim();
    if (!name || doc.modules.length === 0) {
      setSaving(false);
      setDraftName("");
      return;
    }
    const tpl: StudioTemplate = {
      id: `custom-${Date.now()}`,
      name,
      description: `Custom chain with ${doc.modules.length} module${doc.modules.length === 1 ? "" : "s"}.`,
      category: "custom",
      tags: doc.modules.map((m) => m.type.replace(/_/g, "-")),
      difficulty: "beginner",
      steps: doc.modules.map((m) => ({
        type: m.type,
        params: structuredClone(m.params),
      })),
    };
    const next = [...customTemplates, tpl];
    setCustomTemplates(next);
    saveCustomTemplates(next);
    setSaving(false);
    setDraftName("");
    setCategory("custom");
  };

  const removeCustom = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = customTemplates.filter((t) => t.id !== id);
    setCustomTemplates(next);
    saveCustomTemplates(next);
  };

  const applyOne = (tpl: StudioTemplate) => {
    if (!defs) return;
    const built = buildTemplateModules(tpl, defs, doc);
    if (built.length > 0) {
      onApply(built);
    }
  };

  return (
    <div className="sfx-tpl-browser">
      <aside className="sfx-tpl-cats" aria-label="Template categories">
        <button
          type="button"
          className={`sfx-tpl-cat-btn ${category === "all" ? "active" : ""}`}
          onClick={() => setCategory("all")}
        >
          <span>All Templates</span>
          <span className="sfx-tpl-count">{counts.get("all") ?? 0}</span>
        </button>
        {categories.map((c) => {
          const n = counts.get(c.id) ?? 0;
          if (n === 0) return null;
          return (
            <button
              key={c.id}
              type="button"
              className={`sfx-tpl-cat-btn ${category === c.id ? "active" : ""}`}
              onClick={() => setCategory(c.id)}
              title={c.description}
            >
              <span>{c.display_name}</span>
              <span className="sfx-tpl-count">{n}</span>
            </button>
          );
        })}
        {customTemplates.length > 0 && (
          <button
            type="button"
            className={`sfx-tpl-cat-btn ${category === "custom" ? "active" : ""}`}
            onClick={() => setCategory("custom")}
          >
            <span>Saved by You</span>
            <span className="sfx-tpl-count">{customTemplates.length}</span>
          </button>
        )}
      </aside>

      <div className="sfx-tpl-main">
        <div className="sfx-tpl-toolbar">
          <div className="sfx-tpl-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="text"
              placeholder="Search templates (e.g. reverb, phone, echo, podcast, fade)…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search templates"
            />
            {query && (
              <button
                type="button"
                className="sfx-tpl-clear"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X size={12} />
              </button>
            )}
          </div>

          <div className="sfx-reverb-seg" role="group" aria-label="Difficulty filter">
            {(["all", "beginner", "pro"] as const).map((d) => (
              <button
                key={d}
                type="button"
                className={difficulty === d ? "active" : ""}
                onClick={() => setDifficulty(d)}
              >
                {d === "all" ? "All" : d === "beginner" ? "Easy" : "Pro"}
              </button>
            ))}
          </div>

          {doc.modules.length > 0 && (
            saving ? (
              <form
                className="sfx-tpl-save-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  commitSave();
                }}
              >
                <input
                  autoFocus
                  type="text"
                  className="sfx-template-save-input"
                  placeholder="Template name…"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setSaving(false);
                      setDraftName("");
                    }
                  }}
                />
                <button type="submit" className="sfx-template-chip active">
                  Save
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="sfx-reverb-btn"
                title="Save your active Edit chain as a reusable one-click template"
                onClick={() => setSaving(true)}
              >
                <BookmarkPlus size={13} />
                Save Chain
              </button>
            )
          )}
        </div>

        <div className="sfx-tpl-grid ds-scroll">
          {filtered.length === 0 ? (
            <div className="sfx-tpl-empty">
              No templates match &ldquo;{query}&rdquo;. Try another keyword like reverb, voice, fade, or punchy.
            </div>
          ) : (
            filtered.map((tpl) => (
              <article
                key={tpl.id}
                className="sfx-tpl-card"
                onClick={() => applyOne(tpl)}
              >
                <div className="sfx-tpl-card-head">
                  <div className="sfx-tpl-card-title">
                    <Sparkles size={13} className="sfx-tpl-icon" aria-hidden="true" />
                    <span>{tpl.name}</span>
                  </div>
                  <div className="sfx-tpl-card-meta">
                    <span className="sfx-tpl-cat-pill">
                      {catNames.get(tpl.category) ?? tpl.category.replace(/_/g, " ")}
                    </span>
                    {!tpl.builtin && (
                      <button
                        type="button"
                        className="sfx-template-del"
                        aria-label={`Delete ${tpl.name}`}
                        onClick={(e) => removeCustom(tpl.id, e)}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>
                <p className="sfx-tpl-card-desc">{tpl.description}</p>
                <div className="sfx-tpl-card-foot">
                  <div className="sfx-tpl-tags">
                    {(tpl.tags ?? []).slice(0, 4).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="sfx-tpl-tag"
                        onClick={(e) => {
                          e.stopPropagation();
                          setQuery(tag);
                        }}
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="sfx-tpl-apply-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      applyOne(tpl);
                    }}
                  >
                    Apply
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
