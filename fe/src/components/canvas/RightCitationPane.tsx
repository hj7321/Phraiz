"use client";

import { useState } from "react";
import { saveWorkspaceHistory } from "@/lib/workspaceApi";

export interface CitationItem {
  source: string;
  doiVerified: boolean;
  type: string;
  title: string;
  authors: string[];
  containerTitle?: string;
  issuedYear?: number;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  url: string;
  apaPreview: string;
}

type CitationStyle = "APA" | "MLA" | "Chicago" | "IEEE" | "BibTeX";

const STYLES: CitationStyle[] = ["APA", "MLA", "Chicago", "IEEE", "BibTeX"];

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080";

function formatCitation(meta: CitationItem, style: CitationStyle): string {
  const authors = meta.authors ?? [];
  const link = meta.doi ? `https://doi.org/${meta.doi}` : meta.url;

  switch (style) {
    case "APA":
      return meta.apaPreview;

    case "MLA": {
      const authorPart =
        authors.length === 0
          ? ""
          : authors.length === 1
            ? `${authors[0]}. `
            : authors.length === 2
              ? `${authors[0]}, and ${authors[1]}. `
              : `${authors[0]}, et al. `;
      const container = meta.containerTitle ? `${meta.containerTitle}` : "";
      const vol = meta.volume ? `, vol. ${meta.volume}` : "";
      const num = meta.issue ? `, no. ${meta.issue}` : "";
      const yr = meta.issuedYear ? `, ${meta.issuedYear}` : "";
      const pp = meta.pages ? `, pp. ${meta.pages}` : "";
      return `${authorPart}"${meta.title}." ${container}${vol}${num}${yr}${pp}. ${link}`.trim();
    }

    case "Chicago": {
      const authorPart = authors.length > 0 ? `${authors.join(", ")}. ` : "";
      const yr = meta.issuedYear ? `${meta.issuedYear}. ` : "";
      const container = meta.containerTitle ? `${meta.containerTitle} ` : "";
      const vol = meta.volume ? `${meta.volume}` : "";
      const num = meta.issue ? `, no. ${meta.issue}` : "";
      const pp = meta.pages ? `: ${meta.pages}` : "";
      return `${authorPart}${yr}"${meta.title}." ${container}${vol}${num}${pp}. ${link}`.trim();
    }

    case "IEEE": {
      const authorPart =
        authors.length === 0
          ? ""
          : authors.length <= 3
            ? `${authors.join(", ")}, `
            : `${authors[0]} et al., `;
      const container = meta.containerTitle ? `${meta.containerTitle}, ` : "";
      const vol = meta.volume ? `vol. ${meta.volume}, ` : "";
      const num = meta.issue ? `no. ${meta.issue}, ` : "";
      const pp = meta.pages ? `pp. ${meta.pages}, ` : "";
      const yr = meta.issuedYear ? `${meta.issuedYear}. ` : "";
      return `${authorPart}"${meta.title}," ${container}${vol}${num}${pp}${yr}${link}`.trim();
    }

    case "BibTeX": {
      const firstLast = (authors[0]?.split(",")[0] ?? "ref")
        .replace(/[^a-zA-Z0-9]/g, "")
        .toLowerCase();
      const key = `${firstLast || "ref"}${meta.issuedYear ?? ""}`;
      return [
        `@article{${key},`,
        `  title={${meta.title}},`,
        authors.length > 0 ? `  author={${authors.join(" and ")}},` : null,
        meta.containerTitle ? `  journal={${meta.containerTitle}},` : null,
        meta.issuedYear ? `  year={${meta.issuedYear}},` : null,
        meta.volume ? `  volume={${meta.volume}},` : null,
        meta.issue ? `  number={${meta.issue}},` : null,
        meta.pages ? `  pages={${meta.pages}},` : null,
        meta.doi ? `  doi={${meta.doi}},` : null,
        `  url={${meta.url}}`,
        `}`,
      ]
        .filter(Boolean)
        .join("\n");
    }
  }
}

function buildInTextCitation(item: CitationItem): string {
  const year = item.issuedYear ?? "n.d.";
  if (!item.authors || item.authors.length === 0) {
    return `(${item.title.slice(0, 24)}, ${year})`;
  }
  const firstLastName = item.authors[0].split(",")[0].trim();
  if (item.authors.length === 1) return `(${firstLastName}, ${year})`;
  if (item.authors.length === 2) {
    const secondLastName = item.authors[1].split(",")[0].trim();
    return `(${firstLastName} & ${secondLastName}, ${year})`;
  }
  return `(${firstLastName} et al., ${year})`;
}

export function RightCitationPane({
  onInsertInText,
  onAppendReference,
}: {
  onInsertInText: (inText: string) => void;
  onAppendReference: (fullCitation: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [style, setStyle] = useState<CitationStyle>("APA");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [library, setLibrary] = useState<CitationItem[]>([]);

  const handleExtract = async () => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/v2/ai/citation/extract`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmedUrl }),
      });
      if (!res.ok) throw new Error(`인용 추출 실패 (HTTP ${res.status})`);
      const data = (await res.json()) as CitationItem;
      setLibrary((prev) => [data, ...prev]);
      setUrl("");

      void saveWorkspaceHistory({
        itemType: "CITATION",
        title: data.title,
        inputPayload: JSON.stringify({
          url: trimmedUrl,
          style,
          metadata: data,
        }),
        outputPayload: formatCitation(data, style),
        modelUsed: data.source,
      });
    } catch (err) {
      setError((err as Error).message || "오류가 발생했습니다.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <aside className="flex h-full flex-col rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">3. 인용 서랍</h2>
          <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
            Zotero + Crossref
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {STYLES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStyle(s)}
              className={`rounded px-2 py-1 text-xs font-medium transition ${
                style === s
                  ? "bg-amber-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex gap-1.5">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleExtract();
            }}
            placeholder="DOI, arXiv, 논문 URL 입력..."
            className="min-w-0 flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs focus:border-amber-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleExtract()}
            disabled={!url.trim() || loading}
            className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "..." : "추가"}
          </button>
        </div>
        {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {library.length === 0 ? (
          <p className="px-1 py-4 text-xs leading-relaxed text-slate-400">
            논문 URL을 추가하면 여기에 참고문헌이 쌓입니다. 클릭 한 번으로 본문
            내 인용 <code>(LeCun et al., 2015)</code>과 하단 참고문헌 목록을
            바로 삽입할 수 있습니다.
          </p>
        ) : (
          library.map((item, idx) => (
            <div
              key={`${item.url}-${idx}`}
              className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200/70">
                  {item.source}
                </span>
                {item.doiVerified && (
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                    DOI 검증됨
                  </span>
                )}
              </div>

              <div className="font-semibold text-slate-900 line-clamp-2">
                {item.title}
              </div>
              <div className="text-[11px] text-slate-500">
                {item.authors.slice(0, 2).join("; ")}
                {item.authors.length > 2 ? " et al." : ""} (
                {item.issuedYear ?? "n.d."})
              </div>

              <div className="flex gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onInsertInText(` ${buildInTextCitation(item)}`)
                  }
                  className="flex-1 rounded bg-amber-600 py-1 text-[11px] font-semibold text-white transition hover:bg-amber-700"
                >
                  본문 인용 삽입
                </button>
                <button
                  type="button"
                  onClick={() => onAppendReference(formatCitation(item, style))}
                  className="flex-1 rounded border border-amber-200 bg-amber-50/70 py-1 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100"
                >
                  참고문헌 추가 ({style})
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
