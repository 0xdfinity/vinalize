"use client";

import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { config } from "@/lib/config";
import { groupThousands } from "@/lib/match-id";
import {
  filterRealms,
  realmCatalogQueryOptions,
  REALM_SEARCH_LIMIT,
} from "@/lib/realm-catalog";

export type RealmSearchProps = {
  /** Fills the dialog's realm path and starts its existing load. */
  onSelect: (path: string) => void;
  rpcUrl?: string;
};

/**
 * Typeahead over every public realm. It only fills a path: the dialog's own
 * load and validation stay the trust boundary, and the manual path field below
 * is always available, including when the catalog cannot be read.
 */
export function RealmSearch({ onSelect, rpcUrl = config.rpcUrl }: RealmSearchProps) {
  const [term, setTerm] = useState("");
  // The catalog costs one chain read, so it starts when the field is used, not
  // when the dialog mounts.
  const [engaged, setEngaged] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputId = useId();
  const listId = useId();
  const statusId = useId();

  const catalog = useQuery({ ...realmCatalogQueryOptions(rpcUrl), enabled: engaged });

  const matches = useMemo(
    () => (catalog.data ? filterRealms(catalog.data, term) : []),
    [catalog.data, term],
  );
  const visible = matches.slice(0, REALM_SEARCH_LIMIT);
  const total = catalog.data?.length ?? 0;
  const showList = open && term.trim().length > 0 && catalog.isSuccess && visible.length > 0;
  // The list can shrink under a refetch, so the highlighted row is clamped.
  const activeIndex = visible.length > 0 ? Math.min(active, visible.length - 1) : 0;

  useEffect(() => {
    setActive(0);
  }, [term]);

  function choose(path: string) {
    onSelect(path);
    setTerm("");
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      if (showList) {
        // Close the typeahead first; a second Escape can close the dialog.
        event.stopPropagation();
        setOpen(false);
      }
      return;
    }
    if (!showList) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (index + 1) % visible.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (index - 1 + visible.length) % visible.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const path = visible[activeIndex];
      if (path) {
        choose(path);
      }
    }
  }

  function statusLine() {
    if (!engaged && catalog.data === undefined) {
      return <>Search every public realm on Onyx</>;
    }
    if (catalog.isPending) {
      return <>Loading realms from Onyx</>;
    }
    if (catalog.isError) {
      return (
        <>
          Can&apos;t load the realm list.{" "}
          <button
            type="button"
            onClick={() => void catalog.refetch()}
            className="text-yes underline-offset-4 hover:underline"
          >
            Try again
          </button>{" "}
          or paste a path below.
        </>
      );
    }
    if (total === 0) {
      return <>No realms were returned. Paste a path below.</>;
    }
    if (term.trim().length > 0) {
      if (matches.length === 0) {
        return <>No realm matches &quot;{term.trim()}&quot;. Paste its path below.</>;
      }
      return (
        <>
          {groupThousands(BigInt(matches.length))} of {groupThousands(BigInt(total))} realms
          match
        </>
      );
    }
    return <>{groupThousands(BigInt(total))} realms on Onyx</>;
  }

  return (
    <div
      className="space-y-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <label htmlFor={inputId} className="text-sm text-muted">
        Search realms
      </label>
      <Input
        id={inputId}
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-expanded={showList}
        aria-controls={showList ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={showList ? `${listId}-${activeIndex}` : undefined}
        aria-describedby={statusId}
        placeholder="Name or path, like wugnot"
        value={term}
        onFocus={() => {
          setEngaged(true);
          if (term.trim().length > 0) {
            setOpen(true);
          }
        }}
        onChange={(event) => {
          setEngaged(true);
          setTerm(event.target.value);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        className="font-mono"
      />
      <div id={statusId} aria-live="polite" className="text-xs leading-5 text-muted">
        {statusLine()}
      </div>
      {showList ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching realms"
          className="max-h-64 overflow-y-auto rounded border border-line bg-page"
        >
          {visible.map((path, index) => (
            <li
              key={path}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(event) => {
                // Keep focus in the field so the list is not torn down before
                // the pick lands.
                event.preventDefault();
                choose(path);
              }}
              onMouseEnter={() => setActive(index)}
              className={`flex min-h-11 cursor-pointer items-center px-3 font-mono text-xs ${
                index === activeIndex ? "bg-surface text-ink" : "text-muted"
              }`}
            >
              {path}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
