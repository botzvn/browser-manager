import React from "react";
import { useEffect, useRef, useState } from "react";

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { fetchAllTags } from "../../profiles/api";


export function TagInput({ onChange, value }: { value: string; onChange: (val: string) => void }) {
  const { t } = useTranslation("profiles");
  const [inputValue, setInputValue] = useState("");
  const [allTags, setAllTags] = useState<string[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const tags = value
    ? value
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  // Fetch existing tags once on mount
  useEffect(() => {
    fetchAllTags()
      .then(setAllTags)
      .catch(() => {});
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const filteredSuggestions = allTags.filter((t) => !tags.includes(t) && (inputValue === "" || t.toLowerCase().includes(inputValue.toLowerCase())));

  const addTag = (newTag: string) => {
    const trimmed = newTag.trim();
    if (trimmed && !tags.includes(trimmed)) {
      onChange([...tags, trimmed].join(","));
    }
    setInputValue("");
    setShowDropdown(false);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (inputValue.trim()) addTag(inputValue);
    } else if (e.key === "Backspace" && !inputValue && tags.length > 0) {
      const newTags = [...tags];
      newTags.pop();
      onChange(newTags.join(","));
    } else if (e.key === "Escape") {
      setShowDropdown(false);
    }
  };

  const removeTag = (tagToRemove: string) => {
    onChange(tags.filter((t) => t !== tagToRemove).join(","));
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="shadow-border focus-within:shadow-border-focus flex min-h-[36px] w-full flex-wrap items-center gap-1.5 rounded-lg bg-white p-1.5 pr-16 text-sm transition-shadow dark:bg-slate-800">
        {tags.map((tag) => (
          <span key={tag} className="bg-primary/10 text-primary flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-medium">
            {tag}
            <Button variant="link" size="icon" type="button" onClick={() => removeTag(tag)} className="hover:text-primary/70 h-auto w-auto p-0 text-current focus:outline-none">
              <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </Button>
          </span>
        ))}
        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            setShowDropdown(true);
          }}
          onFocus={() => setShowDropdown(true)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            // Delay to allow click on dropdown item
            setTimeout(() => {
              if (inputValue.trim()) {
                addTag(inputValue);
              }
            }, 150);
          }}
          className="min-w-[120px] flex-1 border-none bg-transparent px-1 py-0.5 shadow-none outline-none placeholder:text-slate-400 focus:border-transparent focus:shadow-none focus:ring-0 focus:outline-none focus-visible:ring-0 focus-visible:outline-none"
          placeholder={tags.length === 0 ? t("editor.general.tagsPlaceholder", "Enter tags (press Enter to add)") : ""}
        />
        <div className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 bg-white pl-2 text-xs text-slate-400 dark:bg-slate-800">{tags.length} tag(s)</div>
      </div>

      {/* Dropdown suggestions */}
      {showDropdown && filteredSuggestions.length > 0 && (
        <div className="border-border/60 absolute top-full right-0 left-0 z-50 mt-1 max-h-48 overflow-y-auto rounded-lg border bg-white shadow-lg dark:bg-slate-800">
          {filteredSuggestions.map((tag) => (
            <button
              key={tag}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault(); // Prevent blur before click
                addTag(tag);
              }}
              className="hover:bg-primary/5 hover:text-primary flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm transition-colors"
            >
              <span className="bg-primary/40 h-1.5 w-1.5 shrink-0 rounded-full" />
              {tag}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
